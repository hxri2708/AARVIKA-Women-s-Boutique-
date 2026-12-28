// Keep these prices in the same order as PRODUCTS in index.html
const PRODUCTS=[["Anarkali kurta",1299],["Cotton saree",1899],["Floral dress",1499],["Co-ord set",1699],["Palazzo suit",2199],["Silk dupatta",699]];
async function pay(request,env){
  if(!env.CF_ID||!env.CF_SECRET)return Response.json({error:"Setup: CF_ID or CF_SECRET is missing."},{status:500});
  const d=await request.json().catch(()=>({}));
  const phone=String(d.phone||"").replace(/\D/g,"").slice(-10),items=Array.isArray(d.items)?d.items:[];
  if(phone.length!==10||!d.name||!d.address||!items.length||items.length>20||!items.every(x=>x&&PRODUCTS[x.i]))
    return Response.json({error:"Check your bag, name, 10-digit mobile and address."},{status:400});
  const total=items.reduce((t,x)=>t+PRODUCTS[x.i][1],0),id="AAR"+Date.now()+Math.floor(Math.random()*1000);
  const live=env.CF_ENV==="production";
  const r=await fetch(`https://${live?"api":"sandbox"}.cashfree.com/pg/orders`,{method:"POST",
    headers:{"content-type":"application/json","x-api-version":"2025-01-01","x-client-id":env.CF_ID.trim(),"x-client-secret":env.CF_SECRET.trim()},
    body:JSON.stringify({order_id:id,order_amount:total,order_currency:"INR",
      customer_details:{customer_id:phone,customer_phone:phone,customer_name:String(d.name).slice(0,100)},
      order_meta:{return_url:new URL(request.url).origin+"/?order_id="+id}})});
  const o=await r.json().catch(()=>({}));
  if(!r.ok)return Response.json({error:"Cashfree ("+(live?"live":"test")+"): "+(o.message||r.status)},{status:502});
  if(env.SHEET_URL)await fetch(env.SHEET_URL,{method:"POST",body:JSON.stringify({name:d.name,phone,address:d.address,
    items:items.map(x=>PRODUCTS[x.i][0]+" ("+String(x.size).slice(0,30)+")").join(", "),total,method:"PENDING "+id})}).catch(()=>{});
  return Response.json({session:o.payment_session_id,mode:live?"production":"sandbox"});
}
async function status(request,env){
  const id=new URL(request.url).searchParams.get("order_id")||"";
  if(!/^AAR\d+$/.test(id))return Response.json({paid:false},{status:400});
  const host=env.CF_ENV==="production"?"api":"sandbox";
  const r=await fetch(`https://${host}.cashfree.com/pg/orders/${id}`,{headers:{"x-api-version":"2025-01-01","x-client-id":String(env.CF_ID).trim(),"x-client-secret":String(env.CF_SECRET).trim()}});
  const o=await r.json().catch(()=>({})),paid=o.order_status==="PAID";
  if(paid&&env.SHEET_URL)await fetch(env.SHEET_URL,{method:"POST",body:JSON.stringify({name:"",phone:"",address:"",items:"",total:o.order_amount,method:"PAID "+id})}).catch(()=>{});
  return Response.json({paid});
}
export default{async fetch(request,env){
  const p=new URL(request.url).pathname;
  if(p==="/api/pay"&&request.method==="POST")return pay(request,env);
  if(p==="/api/status"&&request.method==="GET")return status(request,env);
  return env.ASSETS.fetch(request);
}};
