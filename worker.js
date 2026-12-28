import {onRequestPost} from "../functions/api/pay.js";
import {onRequestGet} from "../functions/api/status.js";
export default{async fetch(request,env){
  const p=new URL(request.url).pathname;
  if(p==="/api/pay"&&request.method==="POST")return onRequestPost({request,env});
  if(p==="/api/status"&&request.method==="GET")return onRequestGet({request,env});
  return env.ASSETS.fetch(request);
}};
