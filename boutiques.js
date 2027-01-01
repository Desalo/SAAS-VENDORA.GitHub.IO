(() => {
 const API=(window.VENDORA_API_URL||'').replace(/\/$/,'');
 const $=s=>document.querySelector(s);
 const token=localStorage.getItem('vendora_token')||'';
 let stores=[],activeStore=null,cart=[];
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=n=>Number(n||0).toLocaleString('fr-FR')+' FCFA';
 let activePixelId='',pendingPixelId='';
 let pixelConsent=localStorage.getItem('vendora_meta_consent')||'';
 const initializedPixels=new Set();
 const consentBanner=document.getElementById('meta-consent');
 function trackMeta(event,params={}) {
   const id=activePixelId;
   if(!id || typeof window.fbq!=='function') return;
   window.fbq('trackSingle',id,event,params);
 }
 function setupMetaPixel(id) {
   id=String(id||'').trim();
   if(!/^\d{5,20}$/.test(id)) { activePixelId='';pendingPixelId='';if(consentBanner)consentBanner.hidden=true;return; }
   pendingPixelId=id;
   if(pixelConsent!=='accepted'){activePixelId='';if(consentBanner)consentBanner.hidden=pixelConsent==='rejected';return;}
   activePixelId=id;
   if(!window.fbq) {
     (function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=true;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=true;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s);})(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
   }
   if(!initializedPixels.has(id)){window.fbq('init',id);initializedPixels.add(id);}
   trackMeta('PageView');
 }
 if(consentBanner){
   document.getElementById('meta-consent-accept').addEventListener('click',()=>{pixelConsent='accepted';localStorage.setItem('vendora_meta_consent','accepted');consentBanner.hidden=true;if(pendingPixelId)setupMetaPixel(pendingPixelId);});
   document.getElementById('meta-consent-reject').addEventListener('click',()=>{pixelConsent='rejected';activePixelId='';localStorage.setItem('vendora_meta_consent','rejected');consentBanner.hidden=true;});
 }

 async function api(path,options={}){if(!API)throw new Error('API VENDORA non configurée.');const r=await fetch(API+path,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(options.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Erreur API');return d;}
 async function init(){try{stores=(await api('/api/stores')).stores;$('#store-select').innerHTML=stores.map(s=>'<option value="'+esc(s.slug)+'">'+esc(s.name)+'</option>').join('')||'<option value="">Aucune boutique publiée</option>';if(stores.length)await selectStore(stores[0].slug);}catch(e){$('#products').textContent=e.message;}}
 async function selectStore(slug){activeStore=stores.find(s=>s.slug===slug);cart=[];$('#checkout-panel').hidden=true;if(!activeStore)return;const [info,items]=await Promise.all([api('/api/stores/'+encodeURIComponent(slug)),api('/api/stores/'+encodeURIComponent(slug)+'/products')]);setupMetaPixel(info.store.meta_pixel_id);$('#store-info').innerHTML='<h3>'+esc(info.store.name)+'</h3><p>'+esc(info.store.description)+'</p><p><b>Livraison :</b> '+esc(info.store.shipping_info||'À confirmer avec le vendeur')+'</p>';$('#products').innerHTML=items.products.map(p=>'<article class="market-product"><div class="product-art art-one">'+(p.image_url?'<img src="'+esc(p.image_url)+'" alt="'+esc(p.name)+'">':'<span>V</span>')+'</div><h3>'+esc(p.name)+'</h3><p>'+esc(p.description)+'</p><p>Tailles : '+esc(p.sizes||'À confirmer')+'</p><p class="market-price">'+money(p.price_xof)+'</p><p>Stock disponible : '+p.stock+'</p><button class="button" data-product="'+p.id+'" '+(p.stock<1?'disabled':'')+'>Ajouter au panier</button></article>').join('')||'<p>Aucun produit disponible.</p>';$('#products').querySelectorAll('[data-product]').forEach(b=>b.addEventListener('click',()=>addProduct(items.products.find(p=>p.id===b.dataset.product))));}
 function addProduct(p){trackMeta('ViewContent',{content_ids:[p.id],content_name:p.name,content_type:'product',value:Number(p.price_xof),currency:'XOF'});trackMeta('AddToCart',{content_ids:[p.id],content_name:p.name,content_type:'product',value:Number(p.price_xof),currency:'XOF'});const item=cart.find(x=>x.productId===p.id);if(item)item.quantity=Math.min(item.quantity+1,p.stock);else cart.push({productId:p.id,quantity:1,name:p.name,price:Number(p.price_xof)});renderCart();}
 function renderCart(){const total=cart.reduce((s,x)=>s+x.price*x.quantity,0);$('#checkout-panel').hidden=!cart.length;$('#cart-summary').innerHTML=cart.map(x=>'<div class="cart-line"><span>'+esc(x.name)+' × '+x.quantity+'</span><b>'+money(x.price*x.quantity)+'</b></div>').join('')+'<hr><b>Total estimé : '+money(total)+'</b>';}
 $('#store-select').addEventListener('change',e=>selectStore(e.target.value).catch(err=>$('#products').textContent=err.message));
 $('#checkout-form').addEventListener('submit',async e=>{e.preventDefault();const msg=$('#checkout-message');if(!token){msg.innerHTML='Connectez-vous comme client avant de commander : <a href="espace.html">ouvrir mon espace</a>.';return;}if(!cart.length||!activeStore)return;msg.textContent='Création de la commande…';trackMeta('InitiateCheckout',{content_ids:cart.map(x=>x.productId),num_items:cart.reduce((n,x)=>n+x.quantity,0),value:cart.reduce((n,x)=>n+x.price*x.quantity,0),currency:'XOF'});try{const form=Object.fromEntries(new FormData(e.target));const created=await api('/api/orders',{method:'POST',body:JSON.stringify({storeId:activeStore.id,items:cart.map(x=>({productId:x.productId,quantity:x.quantity})),customerName:form.customerName,phone:form.phone,shippingAddress:form.shippingAddress})});const checkout=await api('/api/orders/'+created.order.id+'/checkout/fedapay',{method:'POST',body:JSON.stringify({})});location.href=checkout.checkoutUrl;}catch(err){msg.textContent=err.message;}});
 init();
})();