export async function onRequestGet({request,env}){
  const id=new URL(request.url).searchParams.get("order_id")||"";
  if(!/^AAR\d+$/.test(id))return Response.json({paid:false},{status:400});
  const host=env.CF_ENV==="production"?"api":"sandbox";
  const r=await fetch(`https://${host}.cashfree.com/pg/orders/${id}`,{headers:{"x-api-version":"2025-01-01","x-client-id":env.CF_ID,"x-client-secret":env.CF_SECRET}});
  const o=await r.json().catch(()=>({})),paid=o.order_status==="PAID";
  if(paid&&env.SHEET_URL)await fetch(env.SHEET_URL,{method:"POST",body:JSON.stringify({name:"",phone:"",address:"",items:"",total:o.order_amount,method:"PAID "+id})}).catch(()=>{});
  return Response.json({paid});
}
