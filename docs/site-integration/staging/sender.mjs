
import { createRequire } from "node:module";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const retryMinutes = [1,5,30,120,720];
const maxBody = 256*1024;
const fail=(status,code)=>{throw Object.assign(new Error(code),{status,code});};
const hash=s=>createHash("sha256").update(s).digest("hex");
const clean=(x,max=500)=>{
 if(typeof x!=="string"||x.length>max)fail(422,"invalid_text");
 return x.trim();
};
const int=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const cents=x=>{
 if(typeof x!=="number"||!/^\d{1,8}(?:\.\d{1,2})?$/.test(String(x)))fail(422,"invalid_money");
 return Math.round(x*100);
};
const stable=x=>Array.isArray(x)?"["+x.map(stable).join(",")+"]":x&&typeof x==="object"?"{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+stable(x[k])).join(",")+"}":JSON.stringify(x);
const fmt=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Belgrade",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function epoch(date,time){
 if(typeof date!=="string"||typeof time!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))fail(422,"date_invalid");
 const naive=Date.parse(date+"T"+time+":00Z");
 if(!Number.isFinite(naive))fail(422,"date_invalid");
 const matches=[];
 for(let offset=-180;offset<=180;offset+=30){
  const t=naive+offset*60000;
  const p=Object.fromEntries(fmt.formatToParts(new Date(t)).map(v=>[v.type,v.value]));
  if([p.year,p.month,p.day].join("-")===date&&[p.hour,p.minute].join(":")===time)matches.push(t);
 }
 if(matches.length!==1)fail(422,"local_datetime_unresolved");
 return matches[0];
}
function normalizeIntent(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))fail(422,"invalid_order");
 if(typeof raw.checkoutId!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(raw.checkoutId))fail(422,"checkout_id_required");
 if(!["ru","sr","en"].includes(raw.lang)||!Array.isArray(raw.cart)||raw.cart.length<1||raw.cart.length>100||!raw.rental||!raw.delivery||!raw.customer||!raw.display)fail(422,"invalid_order");
 const cart=raw.cart.map(x=>{if(!x||typeof x.id!=="string"||x.id.length>180||!int(x.qty,1,99))fail(422,"invalid_cart");return {id:x.id,qty:x.qty}});
 if(new Set(cart.map(x=>x.id)).size!==cart.length)fail(422,"duplicate_product");
 const rental={start:clean(raw.rental.start,10),end:clean(raw.rental.end,10),pickupTime:clean(raw.rental.pickupTime,5),returnTime:clean(raw.rental.returnTime,5)};
 const delivery={type:raw.delivery.type,address:clean(raw.delivery.address,1000)};
 if(!["delivery","pickup"].includes(delivery.type)||(delivery.type==="delivery"&&!delivery.address))fail(422,"address_required");
 if(delivery.type==="pickup")delivery.address="";
 const customer=Object.fromEntries(["name","telegram","phone","instagram","other"].map(k=>[k,clean(raw.customer[k],k==="name"?200:500)]));
 if(!customer.name||!["telegram","phone","instagram","other"].some(k=>customer[k]))fail(422,"contact_required");
 if(!Array.isArray(raw.customer.preferred)||raw.customer.preferred.some(x=>!["call","whatsapp","viber","other"].includes(x)))fail(422,"preferred_invalid");
 customer.preferred=[...new Set(raw.customer.preferred)];
 const display={perDay:cents(raw.display.perDay),total:cents(raw.display.total),days:raw.display.days};
 if(!int(display.days,1,3650))fail(422,"days_invalid");
 return {checkoutId:raw.checkoutId,lang:raw.lang,cart,rental,delivery,customer,display};
}
export function quoteIntent(intent, catalog, now){
 const start=epoch(intent.rental.start,intent.rental.pickupTime),end=epoch(intent.rental.end,intent.rental.returnTime);
 if(end<=start)fail(422,"date_order_invalid");
 const days=Math.ceil((end-start)/86400000);
 if(!int(days,1,3650))fail(422,"days_invalid");
 let perDay=0;
 const items=intent.cart.map(({id,qty})=>{
  const p=catalog.get(id);
  if(!p||p.hidden===true)fail(409,"catalog_unavailable");
  const price=cents(p.price);
  perDay+=price*qty;
  const name=typeof p.name==="string"?{sr:p.name,ru:p.name,en:p.name}:p.name;
  if(!name||["sr","ru","en"].some(k=>typeof name[k]!=="string"||!name[k].trim()))fail(409,"catalog_unavailable");
  return {id,name,qty,pricePerDay:price/100};
 });
 const subtotal=BigInt(perDay)*BigInt(days);
 const pct=days>=28?25:days>=7?14:0;
 const [num,den]=days>=28?[3n,4n]:days>=7?[6n,7n]:[1n,1n];
 const total=((subtotal*num+den*50n)/(den*100n))*100n;
 if(total>subtotal||subtotal>99999999999999n)fail(409,"quote_requires_review");
 if(intent.display.days!==days||intent.display.perDay!==perDay||BigInt(intent.display.total)!==total)fail(409,"quote_changed_review_checkout");
 return {
  id:"ord_test_"+randomUUID(), event:"order.created", createdAt:new Date(now).toISOString(), source:"test", lang:intent.lang, quoteRule:"sever_checkout_v1",items,
  rental:{...intent.rental,days,discountPercent:pct}, totals:{perDay:perDay/100,total:Number(total)/100,currency:"EUR"},
  delivery:intent.delivery,customer:intent.customer
 };
}

/** Independent, TEST-ONLY adapter; no production site/backend access or secret. */
export class StagingSender {
 constructor({dbFile,catalog,endpoint,secret,now=Date.now,transport=fetch}){
  const url=new URL(endpoint);
  if(process.env.NODE_ENV!=="test"||url.protocol!=="http:"||url.hostname!=="127.0.0.1"||url.pathname!=="/api/integrations/site/webhook"||url.username||url.password||url.search||url.hash||!secret.startsWith("synthetic-")||secret.length<24)throw new Error("staging guard refused");
  this.db=new DatabaseSync(dbFile);
  this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS orders(checkout_id TEXT PRIMARY KEY, intent_digest TEXT NOT NULL, external_id TEXT NOT NULL UNIQUE, raw_body BLOB NOT NULL, status TEXT NOT NULL CHECK(status IN ('queued','sending','delivered','failed')), attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL, lease_until INTEGER, lease_token TEXT, last_status INTEGER)");
  this.endpoint=url.href; this.secret=secret;this.catalog=new Map(catalog.map(p=>[p.id,p]));if(this.catalog.size!==catalog.length)throw new Error("duplicate catalog IDs");
  this.now=now;this.transport=transport;
 }
 tx(fn){this.db.exec("BEGIN IMMEDIATE");try{const v=fn();this.db.exec("COMMIT");return v}catch(e){this.db.exec("ROLLBACK");throw e}}
 submit(raw){
  const intent=normalizeIntent(raw),digest=hash(stable(intent)); const now=this.now();
  return this.tx(()=>{
   const old=this.db.prepare("SELECT intent_digest,external_id,raw_body FROM orders WHERE checkout_id=?").get(intent.checkoutId);
   if(old){if(old.intent_digest!==digest)fail(409,"checkout_id_conflict");return {accepted:true,duplicate:true,orderId:old.external_id,total:JSON.parse(Buffer.from(old.raw_body).toString()).totals.total}}
   const order=quoteIntent(intent,this.catalog,now);
   const body=Buffer.from(JSON.stringify(order),"utf8");
   this.db.prepare("INSERT INTO orders(checkout_id,intent_digest,external_id,raw_body,status,due_at) VALUES (?,?,?,?,'queued',?)").run(intent.checkoutId,digest,order.id,body,now);
   return {accepted:true,duplicate:false,orderId:order.id,total:order.totals.total};
  });
 }
 claim(){
  const now=this.now();
  return this.tx(()=>{
   this.db.prepare("UPDATE orders SET status='failed',lease_until=NULL,lease_token=NULL WHERE status='sending' AND lease_until<=? AND attempts>=6").run(now);
   const x=this.db.prepare("SELECT external_id,raw_body,attempts FROM orders WHERE attempts<6 AND ((status='queued' AND due_at<=?) OR (status='sending' AND lease_until<=?)) ORDER BY due_at,external_id LIMIT 1").get(now,now);
   if(!x)return null;
   const token=randomUUID();this.db.prepare("UPDATE orders SET status='sending',attempts=attempts+1,lease_until=?,lease_token=? WHERE external_id=?").run(now+30000,token,x.external_id);
   return {orderId:x.external_id,body:Buffer.from(x.raw_body),attempt:x.attempts+1,lease:token};
  });
 }
 async sendOne(){
  const x=this.claim();if(!x)return "idle";
  const timestamp=String(Math.floor(this.now()/1000));
  const signature="sha256="+createHmac("sha256",this.secret).update(timestamp+".").update(x.body).digest("hex");
  let status=0;
  try{const response=await this.transport(this.endpoint,{method:"POST",body:x.body,redirect:"error",signal:AbortSignal.timeout(10000),headers:{"content-type":"application/json; charset=utf-8","user-agent":"SEVER-Webhook/1","x-sever-event":"order.created","x-sever-delivery":randomUUID(),"x-sever-timestamp":timestamp,"x-sever-signature":signature}});status=response.status}catch(_){/* generic error; never log credentials/client */}
  const success=status>=200&&status<300;
  const state=success?"delivered":x.attempt>=6?"failed":"queued";
  const now=this.now(), due=state==="queued"?now+retryMinutes[x.attempt-1]*60000:now;
  const changed=this.db.prepare("UPDATE orders SET status=?,due_at=?,lease_until=NULL,lease_token=NULL,last_status=? WHERE external_id=? AND status='sending' AND lease_token=? AND lease_until>?").run(state,due,status,x.orderId,x.lease,now).changes;
  return changed===1?state:"stale_lease";
 }
 readStatus(id){return this.db.prepare("SELECT external_id,status,attempts,due_at,last_status FROM orders WHERE external_id=?").get(id)}
 close(){this.db.close()}
}

/** Allows actual local HTTP checkout adapter smoke testing, without exposing a public listener. */
export function stagingHttp(sender,origin){
 const accept=new URL(origin);if(process.env.NODE_ENV!=="test"||accept.hostname!=="127.0.0.1"||accept.protocol!=="http:")throw Error("staging origin guard");
 return createServer(async(req,res)=>{
  const respond=(status,obj)=>{res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(obj))};
  if(req.method!=="POST"||req.url!=="/api/order-intake")return respond(404,{error:"not_found"});
  if(req.headers.origin!==origin)return respond(403,{error:"origin_forbidden"});
  if(!/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""))return respond(415,{error:"content_type"});
  try {
   const chunks=[];let size=0;
   for await(const chunk of req){size+=chunk.length;if(size>maxBody)return respond(413,{error:"body_too_large"});chunks.push(chunk)}
   let raw;try{raw=JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch(_){return respond(400,{error:"invalid_json"})}
   const result=sender.submit(raw);return respond(result.duplicate?200:202,result);
  }catch(e){return respond(e.status??500,{error:e.code??"intake_failed"})}
 });
}
