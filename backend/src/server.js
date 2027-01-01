require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Stripe = require('stripe');
const { PLANS, TRIAL_DAYS } = require('./commercial-policy');
const { pool, migrate } = require('./db');

const app = express();
const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || '';
if (JWT_SECRET.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');
const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);

app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin(origin, cb) {
  if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
  return cb(new Error('Origin not allowed'));
}}));
app.use('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }));
app.use('/api/payments/fedapay/webhook', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
const aiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Limite IA atteinte. Réessayez plus tard.' } });

const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const clean = (v, max=500) => String(v ?? '').trim().slice(0,max);
const slugify = s => clean(s,80).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const tokenFor = u => jwt.sign({ sub:u.id, role:u.role }, JWT_SECRET, { expiresIn:'7d', issuer:'vendora' });

async function auth(req,res,next) {
  try {
    const raw = (req.headers.authorization || '').replace(/^Bearer\s+/i,'');
    const payload = jwt.verify(raw, JWT_SECRET, { issuer:'vendora' });
    const { rows } = await pool.query('SELECT id,email,full_name,role,status,trial_started_at,trial_ends_at,subscription_status,subscription_plan_id,subscription_period,subscription_ends_at FROM users WHERE id=$1',[payload.sub]);
    if (!rows[0] || rows[0].status !== 'active') return res.status(401).json({error:'Session invalide ou compte suspendu'});
    req.user = rows[0]; next();
  } catch { return res.status(401).json({error:'Authentification requise'}); }
}
const role = (...roles) => (req,res,next) => roles.includes(req.user.role) ? next() : res.status(403).json({error:'Accès refusé'});
const vendorEntitlement = asyncRoute(async(req,res,next) => {
 const r=await pool.query("SELECT trial_ends_at,subscription_status,subscription_plan_id,subscription_ends_at FROM users WHERE id=$1 AND role='vendor'",[req.user.id]);
 const u=r.rows[0], now=Date.now();
 const trial=u && u.subscription_status==='trial' && u.trial_ends_at && new Date(u.trial_ends_at).getTime()>now;
 const paid=u && u.subscription_status==='active' && u.subscription_ends_at && new Date(u.subscription_ends_at).getTime()>now;
 if(!trial && !paid) {
  if(u && u.subscription_status==='trial') await pool.query("UPDATE users SET subscription_status='expired' WHERE id=$1 AND subscription_status='trial' AND trial_ends_at<=NOW()",[req.user.id]);
  return res.status(402).json({error:'Essai gratuit de 15 jours terminé. Choisissez un abonnement Pro ou Business.',code:'SUBSCRIPTION_REQUIRED'});
 }
 req.vendorEntitlement={mode:paid?'subscription':'trial',trialEndsAt:u.trial_ends_at,planId:u.subscription_plan_id};
 next();
});
app.use('/api/vendor',auth,role('vendor'),vendorEntitlement);

const vendorStore = asyncRoute(async(req,res,next) => {
  const { rows } = await pool.query('SELECT * FROM stores WHERE owner_id=$1',[req.user.id]);
  if (!rows[0]) return res.status(404).json({error:'Boutique vendeur introuvable'});
  req.store = rows[0]; next();
});
const stripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error('Paiement par carte non configuré');
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};

app.get('/api/plans', (req,res) => res.json({currency:'XOF',billingPeriods:['monthly','annual'],trialDays:TRIAL_DAYS,freePlan:false,commissionPercent:0,plans:PLANS}));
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
      await client.query("UPDATE users SET trial_started_at=NOW(),trial_ends_at=NOW()+($1 * INTERVAL '1 day'),subscription_status='trial' WHERE id=$2",[TRIAL_DAYS,user.id]);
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
  const {rows}=await pool.query("SELECT s.id,s.name,s.slug,s.description FROM stores s JOIN users u ON u.id=s.owner_id WHERE (u.subscription_status='trial' AND u.trial_ends_at>NOW()) OR (u.subscription_status='active' AND u.subscription_ends_at>NOW()) ORDER BY s.created_at DESC LIMIT 100");
  res.json({stores:rows});
}));
app.get('/api/stores/:slug', asyncRoute(async(req,res)=>{
  const {rows}=await pool.query("SELECT s.id,s.name,s.slug,s.description,s.phone,s.shipping_info,s.faq_json,s.meta_pixel_id FROM stores s JOIN users u ON u.id=s.owner_id WHERE s.slug=$1 AND ((u.subscription_status='trial' AND u.trial_ends_at>NOW()) OR (u.subscription_status='active' AND u.subscription_ends_at>NOW()))",[req.params.slug]);
  if(!rows[0]) return res.status(404).json({error:'Boutique introuvable'}); res.json({store:rows[0]});
}));
app.get('/api/stores/:slug/products', asyncRoute(async(req,res)=>{
  const {rows}=await pool.query("SELECT p.id,p.name,p.description,p.sizes,p.price_xof,p.stock,p.image_url,s.name AS store_name,s.slug AS store_slug FROM products p JOIN stores s ON s.id=p.store_id JOIN users u ON u.id=s.owner_id WHERE s.slug=$1 AND p.active=true AND ((u.subscription_status='trial' AND u.trial_ends_at>NOW()) OR (u.subscription_status='active' AND u.subscription_ends_at>NOW())) ORDER BY p.created_at DESC",[req.params.slug]);
  res.json({products:rows});
}));

// Espace vendeur : toutes les requêtes sont scoppées à la boutique liée au JWT.
app.get('/api/vendor/subscription',auth,role('vendor'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query("SELECT trial_started_at,trial_ends_at,subscription_status,subscription_plan_id,subscription_period,subscription_ends_at FROM users WHERE id=$1",[req.user.id]);
  res.json({subscription:rows[0],trialDays:TRIAL_DAYS,plans:PLANS});
}));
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
  const activePlan=PLANS.find(p=>p.id===req.vendorEntitlement?.planId);
  if(activePlan?.productLimit!==null && activePlan?.productLimit!==undefined){
    const count=await pool.query('SELECT COUNT(*)::int AS total FROM products WHERE store_id=$1',[req.store.id]);
    if(count.rows[0].total>=activePlan.productLimit) return res.status(403).json({error:`La formule ${activePlan.name} est limitée à ${activePlan.productLimit} produits. Passez à Business pour publier sans limite.`,code:'PRODUCT_LIMIT_REACHED',limit:activePlan.productLimit});
  }
  const name=clean(req.body.name,120), price=Number(req.body.priceXof), stock=Number(req.body.stock);
  if(!name || !Number.isSafeInteger(price) || price<0 || !Number.isInteger(stock) || stock<0) return res.status(400).json({error:'Nom, prix XOF et stock invalides'});
  const {rows}=await pool.query('INSERT INTO products(store_id,name,description,sizes,price_xof,stock,image_url) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[req.store.id,name,clean(req.body.description,2000),clean(req.body.sizes,200),price,stock,clean(req.body.imageUrl,1000)||null]);
  res.status(201).json({product:rows[0]});
}));
app.patch('/api/vendor/products/:id',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  if(req.body.priceXof!==undefined && (!Number.isSafeInteger(Number(req.body.priceXof)) || Number(req.body.priceXof)<0)) return res.status(400).json({error:'Prix invalide'});
  if(req.body.stock!==undefined && (!Number.isInteger(Number(req.body.stock)) || Number(req.body.stock)<0)) return res.status(400).json({error:'Stock invalide'});
  const {rows}=await pool.query('UPDATE products SET name=COALESCE($1,name),description=COALESCE($2,description),sizes=COALESCE($3,sizes),price_xof=COALESCE($4,price_xof),stock=COALESCE($5,stock),active=COALESCE($6,active),updated_at=NOW() WHERE id=$7 AND store_id=$8 RETURNING *',[
    req.body.name===undefined?null:clean(req.body.name,120),req.body.description===undefined?null:clean(req.body.description,2000),req.body.sizes===undefined?null:clean(req.body.sizes,200),
    req.body.priceXof===undefined?null:Number(req.body.priceXof),req.body.stock===undefined?null:Number(req.body.stock),
    req.body.active===undefined?null:Boolean(req.body.active),req.params.id,req.store.id]);
  if(!rows[0]) return res.status(404).json({error:'Produit introuvable'}); res.json({product:rows[0]});
}));
app.delete('/api/vendor/products/:id',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const r=await pool.query('UPDATE products SET active=false,updated_at=NOW() WHERE id=$1 AND store_id=$2',[req.params.id,req.store.id]);
  res.status(r.rowCount?200:404).json({deleted:!!r.rowCount});
}));
app.get('/api/vendor/orders',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT * FROM orders WHERE store_id=$1 ORDER BY created_at DESC LIMIT 200',[req.store.id]); res.json({orders:rows});
}));
app.patch('/api/vendor/orders/:id/status',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const allowed=['processing','shipped','completed'];
  if(!allowed.includes(req.body.status)) return res.status(400).json({error:'Statut invalide'});
  const {rows}=await pool.query('UPDATE orders SET status=$1 WHERE id=$2 AND store_id=$3 RETURNING *',[req.body.status,req.params.id,req.store.id]);
  if(!rows[0]) return res.status(404).json({error:'Commande introuvable'}); res.json({order:rows[0]});
}));
async function createOrGetInvoice(orderId, storeId) {
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const order=(await client.query('SELECT o.*,u.email AS customer_email,s.name AS store_name,s.slug,s.phone,s.business_address,s.business_email,s.business_registration,s.invoice_note FROM orders o JOIN users u ON u.id=o.customer_id JOIN stores s ON s.id=o.store_id WHERE o.id=$1 AND o.store_id=$2 FOR UPDATE OF o',[orderId,storeId])).rows[0];
    if(!order) { await client.query('ROLLBACK'); return null; }
    let invoice=(await client.query('SELECT * FROM invoices WHERE order_id=$1',[orderId])).rows[0];
    if(!invoice) {
      const seq=(await client.query('UPDATE stores SET invoice_next_number=invoice_next_number+1 WHERE id=$1 RETURNING invoice_next_number-1 AS number,slug,name,phone,business_address,business_email,business_registration,invoice_note',[storeId])).rows[0];
      const number='VND-'+String(seq.slug).toUpperCase()+'-'+String(seq.number).padStart(7,'0');
      const items=(await client.query('SELECT product_name,unit_price_xof,quantity,line_total_xof FROM order_items WHERE order_id=$1 ORDER BY id',[orderId])).rows;
      const seller={name:seq.name,phone:seq.phone,address:seq.business_address,email:seq.business_email,registration:seq.business_registration,note:seq.invoice_note};
      const customer={name:order.customer_name,phone:order.customer_phone,email:order.customer_email,address:order.shipping_address};
      invoice=(await client.query('INSERT INTO invoices(store_id,order_id,invoice_number,seller_snapshot,customer_snapshot,items_snapshot,subtotal_xof,total_xof) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[storeId,orderId,number,JSON.stringify(seller),JSON.stringify(customer),JSON.stringify(items),order.subtotal_xof,order.total_xof])).rows[0];
    }
    const items=invoice.items_snapshot;
    await client.query('COMMIT');
    return {invoice:{id:invoice.id,number:invoice.invoice_number,issuedAt:invoice.issued_at,seller:invoice.seller_snapshot,customer:invoice.customer_snapshot,items,subtotalXof:invoice.subtotal_xof,totalXof:invoice.total_xof,currency:'XOF',paymentStatus:order.payment_status,orderId:order.id}};
  } catch(e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
app.get('/api/vendor/orders/:id/invoice',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const result=await createOrGetInvoice(req.params.id,req.store.id);
  if(!result) return res.status(404).json({error:'Commande introuvable'});
  res.json(result);
}));
app.get('/api/customer/orders/:id/invoice',auth,role('customer'),asyncRoute(async(req,res)=>{
  const owned=await pool.query('SELECT store_id FROM orders WHERE id=$1 AND customer_id=$2',[req.params.id,req.user.id]);
  if(!owned.rows[0]) return res.status(404).json({error:'Commande introuvable'});
  const result=await createOrGetInvoice(req.params.id,owned.rows[0].store_id);
  if(!result) return res.status(404).json({error:'Facture introuvable'});
  res.json(result);
}));
app.get('/api/customer/orders/:id/pixel-confirmation',auth,role('customer'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT o.payment_status,o.total_xof,s.meta_pixel_id FROM orders o JOIN stores s ON s.id=o.store_id WHERE o.id=$1 AND o.customer_id=$2',[req.params.id,req.user.id]);
  if(!rows[0]) return res.status(404).json({error:'Commande introuvable'});
  res.json({paid:rows[0].payment_status==='paid',pixelId:rows[0].meta_pixel_id,totalXof:rows[0].total_xof,currency:'XOF'});
}));


// Espace client : création de commande avec relecture des prix/stock en base et décrément atomique.
app.post('/api/orders',auth,role('customer'),asyncRoute(async(req,res)=>{
  const storeId=clean(req.body.storeId,60), items=Array.isArray(req.body.items)?req.body.items.slice(0,30):[];
  if(!storeId || !items.length || !clean(req.body.customerName,100) || !clean(req.body.phone,40) || !clean(req.body.shippingAddress,500)) return res.status(400).json({error:'Boutique, articles, nom, téléphone et adresse requis'});
  if(new Set(items.map(x=>String(x.productId))).size!==items.length) return res.status(400).json({error:'Ne dupliquez pas un produit dans le panier'});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    // Empêche toute nouvelle commande si la boutique a dépassé l'essai de 15 jours
    // et ne possède pas d'abonnement payant actif.
    const entitlement = await client.query(
      "SELECT u.id FROM stores st JOIN users u ON u.id=st.owner_id WHERE st.id=$1 AND ((u.subscription_status='trial' AND u.trial_ends_at>NOW()) OR (u.subscription_status='active' AND u.subscription_ends_at>NOW()))",
      [storeId]
    );
    if (!entitlement.rowCount) throw Object.assign(new Error('Cette boutique est temporairement indisponible. Le vendeur doit activer un abonnement.'),{status:409});
    let subtotal=0, verified=[];
    for(const item of items) {
      const qty=Number(item.quantity);
      if(!Number.isInteger(qty)||qty<1||qty>50) throw Object.assign(new Error('Quantité invalide'),{status:400});
      const q=await client.query('SELECT id,name,price_xof,stock FROM products WHERE id=$1 AND store_id=$2 AND active=true FOR UPDATE',[item.productId,storeId]);
      if(!q.rows[0] || q.rows[0].stock<qty) throw Object.assign(new Error('Produit indisponible ou stock insuffisant'),{status:409});
      const p=q.rows[0]; subtotal+=Number(p.price_xof)*qty; verified.push({...p,quantity:qty});
    }
    // Politique VENDORA : aucune commission sur les ventes des vendeurs.
    const commission=0;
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
async function generateAssistantDraft(storeId, question, conversationId=null) {
  if(!process.env.OPENAI_API_KEY) throw Object.assign(new Error('Clé IA non configurée sur le serveur'),{status:503});
  const settings=(await pool.query('SELECT * FROM ai_settings WHERE store_id=$1',[storeId])).rows[0];
  if(!settings?.enabled) return null;
  const store=(await pool.query('SELECT name,description,shipping_info,faq_json FROM stores WHERE id=$1',[storeId])).rows[0];
  const products=(await pool.query('SELECT name,description,sizes,price_xof,stock FROM products WHERE store_id=$1 AND active=true LIMIT 100',[storeId])).rows;
  const system='Tu es le conseiller de la boutique '+store.name+'. Réponds en '+settings.language+', ton '+settings.tone+'. Base-toi exclusivement sur ces informations vérifiées. Si une information manque, demande au vendeur de confirmer. Ne fabrique jamais un prix, une taille, un stock, une livraison ou une promesse. '+settings.instructions+'\nPrésentation: '+store.description+'\nLivraison: '+store.shipping_info+'\nFAQ: '+JSON.stringify(store.faq_json)+'\nCatalogue réel: '+JSON.stringify(products);
  const response=await fetch((process.env.OPENAI_BASE_URL||'https://api.openai.com/v1')+'/chat/completions',{
    method:'POST',headers:{'Authorization':'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4o-mini',temperature:0.2,max_tokens:500,messages:[{role:'system',content:system},{role:'user',content:question}]})
  });
  if(!response.ok) throw Object.assign(new Error('Le fournisseur IA a refusé la requête'),{status:502});
  const data=await response.json(), draft=clean(data.choices?.[0]?.message?.content,4000);
  if(!draft) throw Object.assign(new Error('Réponse IA vide'),{status:502});
  await pool.query('INSERT INTO ai_usage_logs(store_id,conversation_id,model,prompt_tokens,completion_tokens) VALUES($1,$2,$3,$4,$5)',[storeId,conversationId,process.env.OPENAI_MODEL||'gpt-4o-mini',Number(data.usage?.prompt_tokens||0),Number(data.usage?.completion_tokens||0)]);
  return {draft,autoSend:!!settings.auto_send};
}
app.post('/api/vendor/ai/reply',auth,role('vendor'),vendorStore,aiLimiter,asyncRoute(async(req,res)=>{
  const question=clean(req.body.message,2000); if(!question) return res.status(400).json({error:'Message client requis'});
  const result=await generateAssistantDraft(req.store.id,question);
  if(!result) return res.status(403).json({error:'Assistant désactivé pour cette boutique'});
  res.json({draft:result.draft,requiresApproval:true,autoSendConfigured:result.autoSend,notice:'Réponse générée en brouillon. Aucun message externe n’est envoyé par cette route.'});
}));

// Informations commerciales qui alimentent la base de connaissance de l’assistant.
app.get('/api/vendor/store-profile',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT name,description,phone,shipping_info,faq_json,meta_pixel_id,business_address,business_email,business_registration,invoice_note FROM stores WHERE id=$1',[req.store.id]); res.json({profile:rows[0]});
}));
app.put('/api/vendor/store-profile',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const faq=Array.isArray(req.body.faq)?req.body.faq.slice(0,50).map(x=>({question:clean(x.question,300),answer:clean(x.answer,1000)})).filter(x=>x.question&&x.answer):[];
  const pixelId=clean(req.body.metaPixelId,30);
  if(pixelId && !/^\d{5,20}$/.test(pixelId)) return res.status(400).json({error:'Identifiant Pixel Meta invalide : utilisez uniquement les chiffres.'});
  const {rows}=await pool.query('UPDATE stores SET name=$1,description=$2,phone=$3,shipping_info=$4,faq_json=$5,meta_pixel_id=$6,business_address=$7,business_email=$8,business_registration=$9,invoice_note=$10 WHERE id=$11 RETURNING name,description,phone,shipping_info,faq_json,meta_pixel_id,business_address,business_email,business_registration,invoice_note',[
    clean(req.body.name,100)||req.store.name,clean(req.body.description,2000),clean(req.body.phone,40),clean(req.body.shippingInfo,1500),JSON.stringify(faq),pixelId,clean(req.body.businessAddress,300),clean(req.body.businessEmail,160),clean(req.body.businessRegistration,100),clean(req.body.invoiceNote,500),req.store.id]);
  res.json({profile:rows[0]});
}));

// Messagerie intégrée client-vendeur avec assistant IA. L’envoi automatique ne concerne que ce chat interne.
app.post('/api/customer/conversations',auth,role('customer'),aiLimiter,asyncRoute(async(req,res)=>{
  const storeId=clean(req.body.storeId,60), message=clean(req.body.message,2000);
  if(!storeId||!message) return res.status(400).json({error:'Boutique et message requis'});
  const exists=await pool.query('SELECT id FROM stores WHERE id=$1',[storeId]);
  if(!exists.rowCount) return res.status(404).json({error:'Boutique introuvable'});
  const conversation=(await pool.query('INSERT INTO conversations(store_id,customer_id,customer_name) VALUES($1,$2,$3) RETURNING *',[storeId,req.user.id,req.user.full_name])).rows[0];
  await pool.query("INSERT INTO messages(conversation_id,sender_role,content,approved) VALUES($1,'customer',$2,true)",[conversation.id,message]);
  let assistantPending=false;
  try {
    const generated=await generateAssistantDraft(storeId,message,conversation.id);
    if(generated) {
      await pool.query("INSERT INTO messages(conversation_id,sender_role,content,approved) VALUES($1,'assistant',$2,$3)",[conversation.id,generated.draft,generated.autoSend]);
      assistantPending=!generated.autoSend;
      if(assistantPending) await pool.query("UPDATE conversations SET status='waiting_vendor' WHERE id=$1",[conversation.id]);
    }
  } catch(e) { console.error('Assistant conversation error:',e.message); }
  res.status(201).json({conversation,assistantPending});
}));
app.get('/api/customer/conversations',auth,role('customer'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT c.*,s.name AS store_name FROM conversations c JOIN stores s ON s.id=c.store_id WHERE c.customer_id=$1 ORDER BY c.created_at DESC',[req.user.id]); res.json({conversations:rows});
}));
app.post('/api/customer/conversations/:id/messages',auth,role('customer'),aiLimiter,asyncRoute(async(req,res)=>{
  const message=clean(req.body.message,2000); if(!message) return res.status(400).json({error:'Message requis'});
  const {rows}=await pool.query('SELECT * FROM conversations WHERE id=$1 AND customer_id=$2',[req.params.id,req.user.id]);
  const conversation=rows[0]; if(!conversation) return res.status(404).json({error:'Conversation introuvable'});
  await pool.query("INSERT INTO messages(conversation_id,sender_role,content,approved) VALUES($1,'customer',$2,true)",[conversation.id,message]);
  let assistantPending=false;
  try {
    const generated=await generateAssistantDraft(conversation.store_id,message,conversation.id);
    if(generated) {
      await pool.query("INSERT INTO messages(conversation_id,sender_role,content,approved) VALUES($1,'assistant',$2,$3)",[conversation.id,generated.draft,generated.autoSend]);
      assistantPending=!generated.autoSend;
      if(assistantPending) await pool.query("UPDATE conversations SET status='waiting_vendor' WHERE id=$1",[conversation.id]);
    }
  } catch(e) { console.error('Assistant conversation error:',e.message); }
  res.status(201).json({sent:true,assistantPending});
}));
app.get('/api/customer/conversations/:id/messages',auth,role('customer'),asyncRoute(async(req,res)=>{
  const owns=await pool.query('SELECT id FROM conversations WHERE id=$1 AND customer_id=$2',[req.params.id,req.user.id]);
  if(!owns.rowCount) return res.status(404).json({error:'Conversation introuvable'});
  const {rows}=await pool.query('SELECT id,sender_role,content,created_at FROM messages WHERE conversation_id=$1 AND approved=true ORDER BY created_at',[req.params.id]); res.json({messages:rows});
}));
app.get('/api/vendor/conversations',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT c.*, (SELECT content FROM messages m WHERE m.conversation_id=c.id ORDER BY created_at DESC LIMIT 1) AS last_message FROM conversations c WHERE c.store_id=$1 ORDER BY c.created_at DESC LIMIT 200',[req.store.id]); res.json({conversations:rows});
}));
app.get('/api/vendor/conversations/:id/messages',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const owns=await pool.query('SELECT id FROM conversations WHERE id=$1 AND store_id=$2',[req.params.id,req.store.id]);
  if(!owns.rowCount) return res.status(404).json({error:'Conversation introuvable'});
  const {rows}=await pool.query('SELECT * FROM messages WHERE conversation_id=$1 ORDER BY created_at',[req.params.id]); res.json({messages:rows});
}));
app.post('/api/vendor/conversations/:id/messages',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const content=clean(req.body.content,2000); if(!content) return res.status(400).json({error:'Message requis'});
  const owns=await pool.query('SELECT id FROM conversations WHERE id=$1 AND store_id=$2',[req.params.id,req.store.id]);
  if(!owns.rowCount) return res.status(404).json({error:'Conversation introuvable'});
  const {rows}=await pool.query("INSERT INTO messages(conversation_id,sender_role,content,approved) VALUES($1,'vendor',$2,true) RETURNING *",[req.params.id,content]);
  await pool.query("UPDATE conversations SET status='open' WHERE id=$1",[req.params.id]); res.status(201).json({message:rows[0]});
}));
app.post('/api/vendor/conversations/:id/approve/:messageId',auth,role('vendor'),vendorStore,asyncRoute(async(req,res)=>{
  const owns=await pool.query('SELECT id FROM conversations WHERE id=$1 AND store_id=$2',[req.params.id,req.store.id]);
  if(!owns.rowCount) return res.status(404).json({error:'Conversation introuvable'});
  const {rows}=await pool.query("UPDATE messages SET approved=true WHERE id=$1 AND conversation_id=$2 AND sender_role='assistant' RETURNING *",[req.params.messageId,req.params.id]);
  if(!rows[0]) return res.status(404).json({error:'Brouillon IA introuvable'}); res.json({message:rows[0]});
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
  if(['transaction.approved','transaction.declined','transaction.canceled'].includes(event.name)) {
    const eventObject=event.object||event.data?.object||event.data||{};
    const transactionId=eventObject.id||eventObject.transaction_id;
    if(!transactionId) return res.status(400).send('Missing transaction ID');
    const verified=await Transaction.retrieve(transactionId);
    const orderId=verified.merchant_reference||verified.custom_metadata?.order_id;
    if(orderId) {
      const {rows}=await pool.query("SELECT * FROM orders WHERE id=$1 AND payment_provider='fedapay'",[orderId]);
      const order=rows[0];
      if(order) {
        const status=String(verified.status||'').toLowerCase();
        const approved=status==='approved' && String(verified.merchant_reference||'')===order.id && Number(verified.amount)===Number(order.total_xof);
        const failed=['declined','canceled','cancelled','expired'].includes(status);
        if(approved||failed) {
          const eventId=String(event.id||('fedapay:'+verified.id+':'+event.name));
          const client=await pool.connect();
          try {
            await client.query('BEGIN');
            const inserted=await client.query('INSERT INTO payment_events(order_id,provider,provider_event_id,event_type,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(provider_event_id) DO NOTHING RETURNING id',[order.id,'fedapay',eventId,event.name,JSON.stringify({transactionId:String(verified.id),status})]);
            if(inserted.rowCount && approved) await client.query("UPDATE orders SET payment_status='paid',status='paid' WHERE id=$1 AND payment_status<>'paid'",[order.id]);
            if(inserted.rowCount && failed) {
              const released=await client.query("UPDATE orders SET payment_status='failed',status='payment_failed',stock_released=true WHERE id=$1 AND payment_status<>'paid' AND stock_released=false RETURNING id",[order.id]);
              if(released.rowCount) await client.query('UPDATE products p SET stock=p.stock+oi.quantity FROM order_items oi WHERE oi.order_id=$1 AND oi.product_id=p.id',[order.id]);
            }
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
    metadata:{orderId:order.id},success_url:(process.env.APP_PUBLIC_URL||'https://desalo.github.io/SAAS-VENDORA.GitHub.IO')+'/espace.html?payment=stripe&order='+encodeURIComponent(order.id),cancel_url:(process.env.APP_PUBLIC_URL||'https://desalo.github.io/SAAS-VENDORA.GitHub.IO')+'/boutiques.html?payment=cancelled'
  });
  await pool.query("UPDATE orders SET payment_provider='stripe',provider_reference=$1 WHERE id=$2",[checkout.id,order.id]);
  res.json({checkoutUrl:checkout.url});
}));
app.post('/api/payments/stripe/webhook',asyncRoute(async(req,res)=>{
  if(!process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).send('Webhook not configured');
  let event;
  try { event=stripe().webhooks.constructEvent(req.body,req.headers['stripe-signature'],process.env.STRIPE_WEBHOOK_SECRET); }
  catch { return res.status(400).send('Invalid signature'); }
  if(['checkout.session.completed','checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)) {
    const session=event.data.object, orderId=session.metadata?.orderId;
    if(orderId) {
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const order=(await client.query('SELECT * FROM orders WHERE id=$1 AND payment_provider=$2 AND provider_reference=$3 FOR UPDATE',[orderId,'stripe',session.id])).rows[0];
        if(order) {
          const inserted=await client.query('INSERT INTO payment_events(order_id,provider,provider_event_id,event_type,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT(provider_event_id) DO NOTHING RETURNING id',[orderId,'stripe',event.id,event.type,JSON.stringify({sessionId:session.id})]);
          if(inserted.rowCount && event.type==='checkout.session.completed') await client.query("UPDATE orders SET payment_status='paid',status='paid' WHERE id=$1 AND payment_status<>'paid'",[orderId]);
          if(inserted.rowCount && event.type!=='checkout.session.completed' && order.payment_status!=='paid' && !order.stock_released) {
            await client.query("UPDATE orders SET payment_status='failed',status='payment_failed',stock_released=true WHERE id=$1",[orderId]);
            await client.query('UPDATE products p SET stock=p.stock+oi.quantity FROM order_items oi WHERE oi.order_id=$1 AND oi.product_id=p.id',[orderId]);
          }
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
app.get('/api/admin/users',auth,role('admin'),asyncRoute(async(req,res)=>{const {rows}=await pool.query("SELECT id,email,full_name,role,status,trial_started_at,trial_ends_at,subscription_status,subscription_plan_id,subscription_period,subscription_ends_at,created_at FROM users WHERE role<>'admin' ORDER BY created_at DESC LIMIT 500");res.json({users:rows});}));
app.get('/api/admin/vendors',auth,role('admin'),asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT u.id,u.email,u.full_name,u.status,u.trial_started_at,u.trial_ends_at,u.subscription_status,u.subscription_plan_id,u.subscription_period,u.subscription_ends_at,s.name AS store_name,s.slug FROM users u LEFT JOIN stores s ON s.owner_id=u.id WHERE u.role=$1 ORDER BY u.created_at DESC LIMIT 500',['vendor']); res.json({vendors:rows});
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
