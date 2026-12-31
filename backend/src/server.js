require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Stripe = require('stripe');
const { pool, migrate } = require('./db');

const app = express();
const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);

app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin(origin, cb) {
  if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return cb(null, true);
  return cb(new Error('Origin not allowed'));
}}));
app.use('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }));
app.use('/api/payments/fedapay/webhook', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));

const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const clean = (v, max=500) => String(v ?? '').trim().slice(0,max);
const slugify = s => clean(s,80).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const tokenFor = u => jwt.sign({ sub:u.id, role:u.role }, JWT_SECRET, { expiresIn:'7d', issuer:'vendora' });

async function auth(req,res,next) {
  try {
    const raw = (req.headers.authorization || '').replace(/^Bearer\s+/i,'');
    const payload = jwt.verify(raw, JWT_SECRET, { issuer:'vendora' });
    const { rows } = await pool.query('SELECT id,email,full_name,role,status FROM users WHERE id=$1',[payload.sub]);
    if (!rows[0] || rows[0].status !== 'active') return res.status(401).json({error:'Session invalide ou compte suspendu'});
    req.user = rows[0]; next();
  } catch { return res.status(401).json({error:'Authentification requise'}); }
}
const role = (...roles) => (req,res,next) => roles.includes(req.user.role) ? next() : res.status(403).json({error:'Accès refusé'});
const vendorStore = asyncRoute(async(req,res,next) => {
  const { rows } = await pool.query('SELECT * FROM stores WHERE owner_id=$1',[req.user.id]);
  if (!rows[0]) return res.status(404).json({error:'Boutique vendeur introuvable'});
  req.store = rows[0]; next();
});
const stripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error('Paiement par carte non configuré');
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};

app.get('/healthz', asyncRoute(async(req,res) => {
  await pool.query('SELECT 1');
  res.json({ status:'ok', service:'vendora-api', database:'connected' });
}));
app.post('/api/auth/register', asyncRoute(async(req,res) => {
  const email=clean(req.body.email,160).toLowerCase(), password=String(req.body.password||''), fullName=clean(req.body.fullName,100), storeName=clean(req.body.storeName,100);
  if (!/^\S+@\S+\.\S+$/.test(email) || password.length<10 || !fullName) return res.status(400).json({error:'Nom, email valide et mot de passe de 10 caractères minimum requis'});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const hash=await bcrypt.hash(password,12);
    const { rows }=await client.query("INSERT INTO users(email,password_hash,full_name,role) VALUES($1,$2,$3,'customer') RETURNING id,email,full_name,role",[email,hash,fullName]);
    let user=rows[0];
    if (storeName) {
      const slug=slugify(storeName)+'-'+user.id.slice(0,6);
      await client.query('UPDATE users SET role=$1 WHERE id=$2',['vendor',user.id]); user.role='vendor';
      const store=await client.query('INSERT INTO stores(owner_id,name,slug) VALUES($1,$2,$3) RETURNING id,name,slug',[user.id,storeName,slug]);
      await client.query('INSERT INTO ai_settings(store_id) VALUES($1)',[store.rows[0].id]);
    }
    await client.query('COMMIT');
    res.status(201).json({token:tokenFor(user),user});
  } catch(e) { await client.query('ROLLBACK'); if(e.code==='23505') return res.status(409).json({error:'Cette adresse email est déjà utilisée'}); throw e; }
  finally { client.release(); }
}));
app.post('/api/auth/login', asyncRoute(async(req,res) => {
  const email=clean(req.body.email,160).toLowerCase(), password=String(req.body.password||'');
  const { rows }=await pool.query('SELECT id,email,password_hash,full_name,role,status FROM users WHERE email=$1',[email]);
  const u=rows[0];
  if(!u || u.status!=='active' || !(await bcrypt.compare(password,u.password_hash))) return res.status(401).json({error:'Identifiants incorrects'});
  res.json({token:tokenFor(u),user:{id:u.id,email:u.email,full_name:u.full_name,role:u.role}});
}));
app.get('/api/me',auth,(req,res)=>res.json({user:req.user}));

// Public catalogue et boutique
app.get('/api/stores', asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT id,name,slug,description FROM stores ORDER BY created_at DESC LIMIT 100');
  res.json({stores:rows});
}));
app.get('/api/stores/:slug/products', asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT p.id,p.name,p.description,p.price_xof,p.stock,p.image_url,s.name AS store_name,s.slug AS store_slug FROM products p JOIN stores s ON s.id=p.store_id WHERE s.slug=$1 AND p.active=true ORDER BY p.created_at DESC',[req.params.slug]);
  res.json({products:rows});
}));

// Espace vendeur : toutes les requêtes sont scoppées à la boutique liée au JWT.
app.get('/api/vendor/dashboard',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const [p,o,s]=await Promise.all([
    pool.query('SELECT COUNT(*)::int AS products,COALESCE(SUM(stock),0)::int AS stock FROM products WHERE store_id=$1',[req.store.id]),
    pool.query("SELECT COUNT(*)::int AS orders,COALESCE(SUM(total_xof) FILTER(WHERE payment_status='paid'),0)::bigint AS revenue FROM orders WHERE store_id=$1",[req.store.id]),
    pool.query("SELECT COUNT(*)::int AS pending FROM orders WHERE store_id=$1 AND status='pending'",[req.store.id])
  ]);
  res.json({store:req.store,products:p.rows[0],sales:o.rows[0],pendingOrders:s.rows[0]});
}));
app.get('/api/vendor/products',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT * FROM products WHERE store_id=$1 ORDER BY created_at DESC',[req.store.id]); res.json({products:rows});
}));
app.post('/api/vendor/products',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const name=clean(req.body.name,120), price=Number(req.body.priceXof), stock=Number(req.body.stock);
  if(!name || !Number.isSafeInteger(price) || price<0 || !Number.isInteger(stock) || stock<0) return res.status(400).json({error:'Nom, prix XOF et stock invalides'});
  const {rows}=await pool.query('INSERT INTO products(store_id,name,description,price_xof,stock,image_url) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[req.store.id,name,clean(req.body.description,2000),price,stock,clean(req.body.imageUrl,1000)||null]);
  res.status(201).json({product:rows[0]});
}));
app.patch('/api/vendor/products/:id',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('UPDATE products SET name=COALESCE($1,name),description=COALESCE($2,description),price_xof=COALESCE($3,price_xof),stock=COALESCE($4,stock),active=COALESCE($5,active),updated_at=NOW() WHERE id=$6 AND store_id=$7 RETURNING *',[
    req.body.name===undefined?null:clean(req.body.name,120),req.body.description===undefined?null:clean(req.body.description,2000),
    req.body.priceXof===undefined?null:Number(req.body.priceXof),req.body.stock===undefined?null:Number(req.body.stock),
    req.body.active===undefined?null:Boolean(req.body.active),req.params.id,req.store.id]);
  if(!rows[0]) return res.status(404).json({error:'Produit introuvable'}); res.json({product:rows[0]});
}));
app.delete('/api/vendor/products/:id',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const r=await pool.query('DELETE FROM products WHERE id=$1 AND store_id=$2',[req.params.id,req.store.id]);
  res.status(r.rowCount?200:404).json({deleted:!!r.rowCount});
}));
app.get('/api/vendor/orders',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT * FROM orders WHERE store_id=$1 ORDER BY created_at DESC LIMIT 200',[req.store.id]); res.json({orders:rows});
}));
app.patch('/api/vendor/orders/:id/status',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const allowed=['processing','shipped','completed','cancelled'];
  if(!allowed.includes(req.body.status)) return res.status(400).json({error:'Statut invalide'});
  const {rows}=await pool.query('UPDATE orders SET status=$1 WHERE id=$2 AND store_id=$3 RETURNING *',[req.body.status,req.params.id,req.store.id]);
  if(!rows[0]) return res.status(404).json({error:'Commande introuvable'}); res.json({order:rows[0]});
}));

// Espace client : création de commande avec relecture des prix/stock en base et décrément atomique.
app.post('/api/orders',auth,role('customer'),asyncRoute(async(req,res)=>{
  const storeId=clean(req.body.storeId,60), items=Array.isArray(req.body.items)?req.body.items.slice(0,30):[];
  if(!storeId || !items.length) return res.status(400).json({error:'Boutique et articles requis'});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    let subtotal=0, verified=[];
    for(const item of items) {
      const qty=Number(item.quantity);
      if(!Number.isInteger(qty)||qty<1||qty>50) throw Object.assign(new Error('Quantité invalide'),{status:400});
      const q=await client.query('SELECT id,name,price_xof,stock FROM products WHERE id=$1 AND store_id=$2 AND active=true FOR UPDATE',[item.productId,storeId]);
      if(!q.rows[0] || q.rows[0].stock<qty) throw Object.assign(new Error('Produit indisponible ou stock insuffisant'),{status:409});
      const p=q.rows[0]; subtotal+=Number(p.price_xof)*qty; verified.push({...p,quantity:qty});
    }
    const commission=Math.round(subtotal*(Math.max(0,Math.min(30,Number(process.env.PLATFORM_COMMISSION_PERCENT||5)))/100));
    const order=(await client.query('INSERT INTO orders(customer_id,store_id,subtotal_xof,commission_xof,total_xof,customer_name,customer_phone,shipping_address) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[
      req.user.id,storeId,subtotal,commission,subtotal,clean(req.body.customerName,100),clean(req.body.phone,40),clean(req.body.shippingAddress,500)])).rows[0];
    for(const p of verified) {
      await client.query('UPDATE products SET stock=stock-$1 WHERE id=$2',[p.quantity,p.id]);
      await client.query('INSERT INTO order_items(order_id,product_id,product_name,unit_price_xof,quantity,line_total_xof) VALUES($1,$2,$3,$4,$5,$6)',[order.id,p.id,p.name,p.price_xof,p.quantity,Number(p.price_xof)*p.quantity]);
    }
    await client.query('COMMIT'); res.status(201).json({order});
  } catch(e) { await client.query('ROLLBACK'); res.status(e.status||500).json({error:e.status?e.message:'Impossible de créer la commande'}); }
  finally { client.release(); }
}));
app.get('/api/customer/orders',auth,role('customer'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT o.*,s.name AS store_name FROM orders o JOIN stores s ON s.id=o.store_id WHERE customer_id=$1 ORDER BY created_at DESC',[req.user.id]); res.json({orders:rows});
}));

// Assistant IA vendeur : base de connaissance issue du catalogue réel; validation humaine par défaut.
app.get('/api/vendor/ai/settings',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT enabled,auto_send,tone,language,instructions FROM ai_settings WHERE store_id=$1',[req.store.id]); res.json({settings:rows[0]||{}});
}));
app.put('/api/vendor/ai/settings',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('INSERT INTO ai_settings(store_id,enabled,auto_send,tone,language,instructions) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(store_id) DO UPDATE SET enabled=EXCLUDED.enabled,auto_send=EXCLUDED.auto_send,tone=EXCLUDED.tone,language=EXCLUDED.language,instructions=EXCLUDED.instructions,updated_at=NOW() RETURNING *',[
    req.store.id,!!req.body.enabled,!!req.body.autoSend,clean(req.body.tone,40)||'professionnel',clean(req.body.language,12)||'fr',clean(req.body.instructions,3000)]);
  res.json({settings:rows[0]});
}));
app.post('/api/vendor/ai/reply',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  if(!process.env.OPENAI_API_KEY) return res.status(503).json({error:'Clé IA non configurée sur le serveur'});
  const question=clean(req.body.message,2000); if(!question) return res.status(400).json({error:'Message client requis'});
  const settings=(await pool.query('SELECT * FROM ai_settings WHERE store_id=$1',[req.store.id])).rows[0];
  if(!settings?.enabled) return res.status(403).json({error:'Assistant désactivé pour cette boutique'});
  const products=(await pool.query('SELECT name,description,price_xof,stock FROM products WHERE store_id=$1 AND active=true LIMIT 100',[req.store.id])).rows;
  const system='Tu es le conseiller de la boutique '+req.store.name+'. Réponds en '+settings.language+', ton '+settings.tone+'. Utilise uniquement les données ci-dessous. Si une information manque, dis que le vendeur doit confirmer. Ne fabrique jamais un prix, une taille, un stock, une livraison ou une promesse. '+settings.instructions+'\nCatalogue réel: '+JSON.stringify(products);
  const response=await fetch((process.env.OPENAI_BASE_URL||'https://api.openai.com/v1')+'/chat/completions',{
    method:'POST',headers:{'Authorization':'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4o-mini',temperature:0.2,messages:[{role:'system',content:system},{role:'user',content:question}]})
  });
  if(!response.ok) throw Object.assign(new Error('Le fournisseur IA a refusé la requête'),{status:502});
  const data=await response.json(); const draft=clean(data.choices?.[0]?.message?.content,4000);
  if(!draft) throw Object.assign(new Error('Réponse IA vide'),{status:502});
  res.json({draft,requiresApproval:!settings.auto_send,autoSendConfigured:settings.auto_send});
}));

// Paiement FedaPay : page de paiement sécurisée (XOF, cartes et opérateurs activés sur le compte marchand).
app.post('/api/orders/:id/checkout/fedapay',auth,role('customer'),asyncRoute(async(req,res)=>{
  if(!process.env.FEDAPAY_SECRET_KEY) return res.status(503).json({error:'FedaPay non configuré'});
  const { FedaPay, Transaction } = require('fedapay');
  FedaPay.setApiKey(process.env.FEDAPAY_SECRET_KEY);
  FedaPay.setEnvironment(process.env.FEDAPAY_ENV==='live'?'live':'sandbox');
  const {rows}=await pool.query('SELECT o.*,u.email FROM orders o JOIN users u ON u.id=o.customer_id WHERE o.id=$1 AND o.customer_id=$2',[req.params.id,req.user.id]);
  const order=rows[0];
  if(!order) return res.status(404).json({error:'Commande introuvable'});
  if(order.payment_status==='paid') return res.status(409).json({error:'Commande déjà payée'});
  const appUrl=(process.env.APP_PUBLIC_URL||'').replace(/\/$/,'');
  if(!/^https:\/\//.test(appUrl)) return res.status(503).json({error:'APP_PUBLIC_URL HTTPS non configurée'});
  const transaction=await Transaction.create({
    description:'Commande VENDORA '+order.id,
    amount:Number(order.total_xof),
    currency:{iso:'XOF'},
    callback_url:appUrl+'/espace.html?payment=fedapay&order='+encodeURIComponent(order.id),
    customer:{email:order.email},
    merchant_reference:order.id,
    custom_metadata:{order_id:order.id,platform:'VENDORA'}
  });
  const paymentToken=await transaction.generateToken();
  await pool.query("UPDATE orders SET payment_provider='fedapay',provider_reference=$1 WHERE id=$2",[String(transaction.id),order.id]);
  res.json({checkoutUrl:paymentToken.url,transactionId:String(transaction.id)});
}));

// Webhook FedaPay : signature officielle + relecture serveur-à-serveur du statut avant confirmation.
app.post('/api/payments/fedapay/webhook',asyncRoute(async(req,res)=>{
  if(!process.env.FEDAPAY_WEBHOOK_SECRET || !process.env.FEDAPAY_SECRET_KEY) return res.status(503).send('Webhook not configured');
  const { FedaPay, Transaction, Webhook } = require('fedapay');
  FedaPay.setApiKey(process.env.FEDAPAY_SECRET_KEY);
  FedaPay.setEnvironment(process.env.FEDAPAY_ENV==='live'?'live':'sandbox');
  let event;
  try { event=Webhook.constructEvent(req.body,req.headers['x-fedapay-signature'],process.env.FEDAPAY_WEBHOOK_SECRET); }
  catch { return res.status(400).send('Invalid FedaPay signature'); }
  if(event.name==='transaction.approved') {
    const eventObject=event.object||event.data?.object||event.data||{};
    const orderId=eventObject.merchant_reference||eventObject.custom_metadata?.order_id;
    if(orderId) {
      const {rows}=await pool.query("SELECT * FROM orders WHERE id=$1 AND payment_provider='fedapay'",[orderId]);
      const order=rows[0];
      if(order) {
        const verified=await Transaction.retrieveByMerchantReference(order.id);
        if(String(verified.status).toLowerCase()==='approved' && Number(verified.amount)===Number(order.total_xof)) {
          const eventId=String(event.id||('fedapay:'+verified.id+':'+event.name));
          const client=await pool.connect();
          try {
            await client.query('BEGIN');
            const inserted=await client.query('INSERT INTO payment_events(order_id,provider,provider_event_id,event_type,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(provider_event_id) DO NOTHING RETURNING id',[order.id,'fedapay',eventId,event.name,JSON.stringify({transactionId:String(verified.id),status:verified.status})]);
            if(inserted.rowCount) await client.query("UPDATE orders SET payment_status='paid',status='paid' WHERE id=$1 AND payment_status<>'paid'",[order.id]);
            await client.query('COMMIT');
          } catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
        }
      }
    }
  }
  res.json({received:true});
}));

// Paiement Stripe Checkout. La commande reste non payée tant que le webhook signé n'est pas reçu.
app.post('/api/orders/:id/checkout/stripe',auth,role('customer'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT * FROM orders WHERE id=$1 AND customer_id=$2',[req.params.id,req.user.id]);
  const order=rows[0]; if(!order) return res.status(404).json({error:'Commande introuvable'});
  if(order.payment_status==='paid') return res.status(409).json({error:'Commande déjà payée'});
  const checkout=await stripe().checkout.sessions.create({
    mode:'payment',currency:'eur',
    line_items:[{price_data:{currency:'eur',unit_amount:Math.max(50,Math.round(Number(order.total_xof)/655.957*100)),product_data:{name:'Commande VENDORA '+order.id}},quantity:1}],
    metadata:{orderId:order.id},success_url:clean(req.body.successUrl,500),cancel_url:clean(req.body.cancelUrl,500)
  });
  await pool.query("UPDATE orders SET payment_provider='stripe',provider_reference=$1 WHERE id=$2",[checkout.id,order.id]);
  res.json({checkoutUrl:checkout.url});
}));
app.post('/api/payments/stripe/webhook',asyncRoute(async(req,res)=>{
  if(!process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).send('Webhook not configured');
  let event;
  try { event=stripe().webhooks.constructEvent(req.body,req.headers['stripe-signature'],process.env.STRIPE_WEBHOOK_SECRET); }
  catch { return res.status(400).send('Invalid signature'); }
  if(event.type==='checkout.session.completed') {
    const session=event.data.object, orderId=session.metadata?.orderId;
    if(orderId) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const exists=await client.query('SELECT id FROM payment_events WHERE provider_event_id=$1',[event.id]);
        if(!exists.rowCount) {
          await client.query("UPDATE orders SET payment_status='paid',status='paid' WHERE id=$1 AND provider_reference=$2",[orderId,session.id]);
          await client.query('INSERT INTO payment_events(order_id,provider,provider_event_id,event_type,payload) VALUES($1,$2,$3,$4,$5)',[orderId,'stripe',event.id,event.type,JSON.stringify({sessionId:session.id})]);
        }
        await client.query('COMMIT');
      } catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    }
  }
  res.json({received:true});
}));

// Espace administrateur
app.get('/api/admin/overview',auth,role('admin'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query(`SELECT (SELECT COUNT(*) FROM users WHERE role='vendor')::int AS vendors,(SELECT COUNT(*) FROM users WHERE role='customer')::int AS customers,(SELECT COUNT(*) FROM orders)::int AS orders,(SELECT COALESCE(SUM(total_xof),0) FROM orders WHERE payment_status='paid')::bigint AS revenue_xof`);
  res.json({overview:rows[0]});
}));
app.get('/api/admin/vendors',auth,role('admin'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT u.id,u.email,u.full_name,u.status,s.name AS store_name,s.slug FROM users u LEFT JOIN stores s ON s.owner_id=u.id WHERE u.role=$1 ORDER BY u.created_at DESC LIMIT 500',['vendor']); res.json({vendors:rows});
}));
app.patch('/api/admin/users/:id/status',auth,role('admin'),asyncRoute(async(req,res)=>{
  if(!['active','suspended'].includes(req.body.status)) return res.status(400).json({error:'Statut invalide'});
  const {rows}=await pool.query('UPDATE users SET status=$1 WHERE id=$2 AND role<>$3 RETURNING id,status',[req.body.status,req.params.id,'admin']);
  if(!rows[0]) return res.status(404).json({error:'Compte introuvable'}); res.json({user:rows[0]});
}));

app.use((req,res)=>res.status(404).json({error:'Route introuvable'}));
app.use((err,req,res,next)=>{
  console.error(err.message);
  res.status(err.status||500).json({error:process.env.NODE_ENV==='production'?'Erreur serveur':err.message});
});
async function start(){ await migrate(); app.listen(PORT,()=>console.log('VENDORA API listening on '+PORT)); }
if(require.main===module) start().catch(e=>{console.error('Startup failed:',e);process.exit(1);});
module.exports={app,start};
