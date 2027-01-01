const API='2026-10', CF_VER='2025-01-01';
const json=(d,s=200)=>Response.json(d,{status:s});
const cfBase=e=>e.CASHFREE_ENV==='production'?'https://api.cashfree.com/pg':'https://sandbox.cashfree.com/pg';

const shop=e=>String(e.SHOPIFY_DOMAIN||'').trim().replace(/^https?:\/\//,'').replace(/\/.*$/,'');
// Sandbox-only connection check. Never returns secret values.
async function health(e){
  const run=async f=>{try{await f();return 'OK';}catch(x){return x.message;}};
  return{mode:e.CASHFREE_ENV||'missing (using sandbox)',shopDomain:shop(e)||'missing',
    shopify:await run(()=>store(e,'{shop{name}}')),
    database:await run(()=>e.DB.prepare('SELECT id,channel,amount,customer,items,status,shopify,created FROM orders LIMIT 1').all()),
    cashfree:await run(async()=>{const r=await fetch(cfBase(e)+'/orders/health_check_none',{headers:{'x-api-version':CF_VER,'x-client-id':String(e.CASHFREE_APP_ID||'').trim(),'x-client-secret':String(e.CASHFREE_SECRET_KEY||'').trim()}});if(r.status!==404)throw new Error(r.status+' '+(await r.text()).slice(0,150));})};
}
async function gql(url,headers,query,variables){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({query,variables})});
  const d=await r.json(); if(!r.ok||d.errors) throw new Error('Shopify: '+JSON.stringify(d.errors||r.status)); return d.data;
}
const store=(e,q,v)=>gql(`https://${shop(e)}/api/${API}/graphql.json`,{'X-Shopify-Storefront-Access-Token':e.SHOPIFY_STOREFRONT_TOKEN},q,v);
async function admin(e,q,v){
  let t=e.SHOPIFY_ADMIN_TOKEN;
  if(!t){const r=await fetch(`https://${shop(e)}/admin/oauth/access_token`,{method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:e.SHOPIFY_CLIENT_ID,client_secret:e.SHOPIFY_CLIENT_SECRET})});t=(await r.json()).access_token;}
  return gql(`https://${shop(e)}/admin/api/${API}/graphql.json`,{'X-Shopify-Access-Token':t},q,v);
}
async function cashfree(e,path,body){
  const r=await fetch(cfBase(e)+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-api-version':CF_VER,'x-client-id':String(e.CASHFREE_APP_ID||'').trim(),'x-client-secret':String(e.CASHFREE_SECRET_KEY||'').trim()},body:body&&JSON.stringify(body)});
  const d=await r.json(); if(!r.ok) throw new Error('Cashfree: '+d.message); return d;
}
async function products(e){
  let after=null,out=[];
  do{const {products:p}=await store(e,`query($after:String){products(first:100,after:$after,sortKey:CREATED_AT,reverse:true){pageInfo{hasNextPage endCursor} nodes{handle title descriptionHtml productType
    collections(first:10){nodes{handle}} images(first:8){nodes{url}}
    variants(first:50){nodes{id sku availableForSale price{amount} compareAtPrice{amount} selectedOptions{name value}}}}}}`,{after});
    out.push(...p.nodes); after=p.pageInfo.hasNextPage?p.pageInfo.endCursor:null;}while(after);
  return out;
}
// Prices always come from Shopify, never from the browser.
async function createOrder(e,channel,items,c){
  const phone=String(c?.phone||'').replace(/\D/g,'').slice(-10);
  if(phone.length!==10||!c.name||!c.address||!c.city||!/^\d{6}$/.test(c.pin)) throw new Error('Check name, phone, address and PIN code');
  if(!Array.isArray(items)||!items.length||items.length>20||items.some(i=>!Number.isInteger(i.qty)||i.qty<1||i.qty>10)) throw new Error('Invalid cart');
  const {nodes}=await store(e,`query($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{id title availableForSale price{amount} product{title}}}}`,{ids:items.map(i=>i.id)});
  const lines=items.map((i,n)=>{const v=nodes[n];if(!v)throw new Error('An item is no longer available');return{id:v.id,qty:i.qty,name:`${v.product.title} (${v.title})`,price:+v.price.amount};});
  const amount=+lines.reduce((s,l)=>s+l.price*l.qty,0).toFixed(2);
  const id='AAR_'+crypto.randomUUID().replaceAll('-','').slice(0,20);
  await e.DB.prepare('INSERT INTO orders(id,channel,amount,customer,items) VALUES(?,?,?,?,?)').bind(id,channel,amount,JSON.stringify({...c,phone}),JSON.stringify(lines)).run();
  return{id,amount,phone};
}
async function confirm(e,id){
  const o=await e.DB.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
  if(!o) return 'UNKNOWN';
  if(!['PENDING','FAILED'].includes(o.status)) return o.status;
  const link=o.channel==='whatsapp';
  const p=await cashfree(e,(link?'/links/':'/orders/')+id);
  if((link?p.link_status:p.order_status)!=='PAID'||+(link?p.link_amount:p.order_amount)!==o.amount) return o.status;
  const claim=await e.DB.prepare("UPDATE orders SET status='SYNCING' WHERE id=? AND status IN ('PENDING','FAILED')").bind(id).run();
  if(!claim.meta.changes) return 'SYNCING';
  try{
    const c=JSON.parse(o.customer), money={shopMoney:{amount:o.amount,currencyCode:'INR'}};
    const d=await admin(e,`mutation($order:OrderCreateOrderInput!,$options:OrderCreateOptionsInput){orderCreate(order:$order,options:$options){order{name} userErrors{message}}}`,{
      order:{currency:'INR',financialStatus:'PAID',tags:['AARVIKA',o.channel],note:`Cashfree ${id}`,phone:'+91'+c.phone,email:c.email||undefined,
        lineItems:JSON.parse(o.items).map(l=>({variantId:l.id,quantity:l.qty})),
        shippingAddress:{firstName:c.name,address1:c.address,city:c.city,zip:c.pin,countryCode:'IN',phone:'+91'+c.phone},
        transactions:[{kind:'SALE',status:'SUCCESS',gateway:'Cashfree',amountSet:money}]},
      options:{inventoryBehaviour:'DECREMENT_IGNORING_POLICY'}});
    if(d.orderCreate.userErrors.length) throw new Error(d.orderCreate.userErrors[0].message);
    await e.DB.prepare("UPDATE orders SET status='PAID',shopify=? WHERE id=?").bind(d.orderCreate.order.name,id).run();
    return 'PAID';
  }catch(err){
    console.error(id,err.message);
    await e.DB.prepare("UPDATE orders SET status='SYNC_FAILED' WHERE id=?").bind(id).run();
    return 'SYNC_FAILED';
  }
}
async function webhook(req,e){
  const raw=await req.text(), ts=req.headers.get('x-webhook-timestamp')||'';
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(e.CASHFREE_SECRET_KEY),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  let ok=false;try{ok=await crypto.subtle.verify('HMAC',key,Uint8Array.from(atob(req.headers.get('x-webhook-signature')),c=>c.charCodeAt(0)),new TextEncoder().encode(ts+raw));}catch{}
  if(!ok) return json({error:'bad signature'},401);
  const {type,data={}}=JSON.parse(raw);
  const id=data.link_id||data.order?.order_tags?.link_id||data.order?.order_id||data.refund?.order_id;
  if(data.refund?.refund_status==='SUCCESS') await e.DB.prepare("UPDATE orders SET status='REFUNDED' WHERE id=?").bind(id).run();
  else if(type==='PAYMENT_FAILED_WEBHOOK') await e.DB.prepare("UPDATE orders SET status='FAILED' WHERE id=? AND status='PENDING'").bind(id).run();
  else if(id) await confirm(e,id);
  return json({ok:true});
}
// Suggestions only: nothing is written back to Shopify.
async function analyse(e,handle){
  const p=(await products(e)).find(p=>p.handle===handle), src=p?.images.nodes[0]?.url;
  if(!src) return 'This product has no photo.';
  const r=await fetch(src+(src.includes('?')?'&':'?')+'width=768');
  const bytes=new Uint8Array(await r.arrayBuffer());
  let bin='';for(let i=0;i<bytes.length;i+=32768)bin+=String.fromCharCode(...bytes.subarray(i,i+32768));
  const out=await e.AI.run('@cf/qwen/qwen3.8-27b',{messages:[{role:'user',content:[
    {type:'text',text:'This is a women\'s clothing product photo. Reply briefly with: garment type; main colour; other colours; size, ONLY if a size label or size chart is readable in the image, otherwise "not visible". Never guess size from how the garment looks.'},
    {type:'image_url',image_url:{url:`data:${r.headers.get('content-type')};base64,${btoa(bin)}`}}]}]});
  const listed=[...new Set(p.variants.nodes.flatMap(v=>v.selectedOptions.map(o=>o.name+': '+o.value)))].join(', ');
  return (out.choices?.[0]?.message?.content||out.response||'No result')+'\n\nListed in Shopify: '+listed;
}
// Google login is handled by Cloudflare Access; the Worker verifies its signed token.
async function isAdmin(req,e){
  try{
    const [h,p,s]=req.headers.get('cf-access-jwt-assertion').split('.');
    const dec=x=>Uint8Array.from(atob(x.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    const obj=x=>JSON.parse(new TextDecoder().decode(dec(x)));
    const {keys}=await (await fetch(`https://${e.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`)).json();
    const key=await crypto.subtle.importKey('jwk',keys.find(k=>k.kid===obj(h).kid),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    const c=obj(p);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,dec(s),new TextEncoder().encode(h+'.'+p))&&c.exp>Date.now()/1000&&[c.aud].flat().includes(e.ACCESS_AUD)&&c.email===e.ADMIN_EMAIL;
  }catch{return false;}
}
const ADMIN=`<!doctype html><meta name=viewport content="width=device-width"><title>AARVIKA admin</title>
<style>body{font:15px sans-serif;background:#FBF7EF;padding:16px}input,select,button{width:100%;padding:10px;margin:4px 0;box-sizing:border-box}article{border-bottom:1px solid #ccb;padding:10px 0}</style>
<h2>WhatsApp payment link</h2><form id=f><select id=v></select><input id=q type=number value=1 min=1 max=10><input name=name placeholder=Name required><input name=phone placeholder=Phone required><input name=address placeholder=Address required><input name=city placeholder=City required><input name=pin placeholder="PIN code" required><button>Create link</button></form><p id=out></p><h2>AI colour and size check</h2><select id=ap></select><button id=ab>Analyse photo</button><pre id=ar style="white-space:pre-wrap"></pre><h2>Orders</h2><div id=list></div>
<script>
const el=(t,x)=>Object.assign(document.createElement(t),{textContent:x});
const post=(u,b)=>fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
fetch('/api/products').then(r=>r.json()).then(ps=>ps.forEach(p=>ap.add(new Option(p.title,p.handle))||p.variants.nodes.forEach(x=>v.add(new Option(p.title+' / '+x.selectedOptions.map(o=>o.value).join(' / ')+' ₹'+x.price.amount+(x.availableForSale?'':' (out of stock)'),x.id)))));
ab.onclick=async()=>{ar.textContent='Analysing…';const r=await post('/admin/api/analyse',{handle:ap.value});ar.textContent=r.error||r.text};
f.onsubmit=async ev=>{ev.preventDefault();const c=Object.fromEntries(new FormData(f));const r=await post('/admin/api/link',{items:[{id:v.value,qty:+q.value}],customer:c});out.textContent=r.error||r.url;
if(r.url){const a=el('a','Send on WhatsApp');a.href='https://wa.me/91'+r.phone+'?text='+encodeURIComponent('Your AARVIKA order is available. Pay ₹'+r.amount+' securely: '+r.url);out.append(document.createElement('br'),a)}load()};
async function load(){const rows=await(await fetch('/admin/api/orders')).json();list.replaceChildren(...rows.map(o=>{const c=JSON.parse(o.customer),a=el('article',[o.id,o.channel,'₹'+o.amount,o.status,o.shopify||'',c.name,c.phone,c.email||'',c.address,c.city,c.pin,JSON.parse(o.items).map(i=>i.qty+'× '+i.name).join(', ')].join(' | '));
if(o.status!=='PAID'&&o.status!=='REFUNDED'){const b=el('button',o.status==='SYNC_FAILED'?'Retry (first check Shopify for a duplicate)':'Check payment');b.onclick=async()=>{await post('/admin/api/check',{id:o.id});load()};a.append(b)}return a}))}
load();
</script>`;

export default{async fetch(req,env){
  const url=new URL(req.url), path=url.pathname, post=req.method==='POST';
  try{
    if(path==='/api/health'&&env.CASHFREE_ENV!=='production') return json(await health(env));
    if(path==='/api/reviews'){
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, handle TEXT, name TEXT, rating INTEGER, text TEXT, approved INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP)').run();
      if(!post) return json((await env.DB.prepare('SELECT handle,name,rating,text FROM reviews WHERE approved=1 ORDER BY id DESC LIMIT 500').all()).results);
      const r=await req.json(), name=String(r.name||'').trim().slice(0,60), text=String(r.text||'').trim().slice(0,600), rating=+r.rating;
      if(!name||!text||!Number.isInteger(rating)||rating<1||rating>5) throw new Error('Check name, rating and review');
      await env.DB.prepare('INSERT INTO reviews(handle,name,rating,text) VALUES(?,?,?,?)').bind(String(r.handle||'').slice(0,200),name,rating,text).run();
      return json({ok:true});
    }
    if(path==='/api/products') return json(await products(env));
    if(path==='/api/checkout'&&post){
      const {items,customer}=await req.json(), o=await createOrder(env,'website',items,customer);
      const s=await cashfree(env,'/orders',{order_id:o.id,order_amount:o.amount,order_currency:'INR',customer_details:{customer_id:o.phone,customer_phone:o.phone,customer_name:customer.name,customer_email:customer.email},order_meta:{return_url:`${url.origin}/#order/${o.id}`,notify_url:`${url.origin}/api/webhook`}});
      return json({session:s.payment_session_id,mode:env.CASHFREE_ENV==='production'?'production':'sandbox'});
    }
    if(path==='/api/status') return json({status:await confirm(env,url.searchParams.get('id'))});
    if(path==='/api/webhook'&&post) return await webhook(req,env);
    if(path.startsWith('/admin')){
      if(!await isAdmin(req,env)) return new Response('Not authorised',{status:403});
      if(path==='/admin') return new Response(ADMIN,{headers:{'content-type':'text/html;charset=utf-8'}});
      if(path==='/admin/api/orders') return json((await env.DB.prepare('SELECT * FROM orders ORDER BY created DESC LIMIT 100').all()).results);
      if(!post||req.headers.get('origin')!==url.origin) return json({error:'Forbidden'},403);
      const b=await req.json();
      if(path==='/admin/api/analyse') return json({text:await analyse(env,b.handle)});
      if(path==='/admin/api/check'){
        await env.DB.prepare("UPDATE orders SET status='PENDING' WHERE id=? AND status='SYNC_FAILED'").bind(b.id).run();
        return json({status:await confirm(env,b.id)});
      }
      if(path==='/admin/api/link'){
        const o=await createOrder(env,'whatsapp',b.items,b.customer);
        const l=await cashfree(env,'/links',{link_id:o.id,link_amount:o.amount,link_currency:'INR',link_purpose:'AARVIKA order',customer_details:{customer_phone:o.phone,customer_name:b.customer.name},link_meta:{notify_url:`${url.origin}/api/webhook`}});
        return json({url:l.link_url,amount:o.amount,phone:o.phone});
      }
    }
    return new Response('Not found',{status:404});
  }catch(err){console.error(err.message);return json({error:/^(Check|Invalid|An item|Cashfree:)/.test(err.message)||env.CASHFREE_ENV!=='production'?err.message:'Something went wrong. Please try again.'},400);}
}};
