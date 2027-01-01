
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StagingSender, stagingHttp } from "./sender.mjs";

process.env.NODE_ENV="test";
const secret="synthetic-site-staging-key-not-real";
const endpoint="http://127.0.0.1:55521/api/integrations/site/webhook";
const catalog=[{id:"invotone-dva2000",name:"Pair Invotone",price:75,hidden:false},{id:"ngl-1200-haze-machine",name:"Haze",price:35},{id:"peavey-classic-112",name:"Peavey",price:30},{id:"hidden",name:"hidden",price:5,hidden:true}];
const raw=({days=7,perDay=215,total=Math.round(perDay*days*(days>=28?.75:days>=7?6/7:1)),cart=[{id:"invotone-dva2000",qty:2},{id:"ngl-1200-haze-machine",qty:1},{id:"peavey-classic-112",qty:1}],checkoutId=randomUUID()}={})=>{
 const start=new Date(Date.UTC(2030,0,1)),end=new Date(+start+days*86400000);
 return {checkoutId,lang:"en",cart,rental:{start:start.toISOString().slice(0,10),end:end.toISOString().slice(0,10),pickupTime:"10:00",returnTime:"10:00"},delivery:{type:"pickup",address:""},customer:{name:"Synthetic",telegram:"",phone:"",instagram:"",other:"synthetic.invalid",preferred:[]},display:{perDay,total,days}};
};
function setup(t,options={}){
 const dir=mkdtempSync(join(tmpdir(),"sever-site-staging-"));let now=Date.UTC(2030,0,1);
 const params={dbFile:join(dir,"outbox.sqlite"),catalog,endpoint,secret,now:()=>now,transport:async()=>({status:200}),...options};
 let sender=new StagingSender(params);t.after(()=>{try{sender.close()}catch{}rmSync(dir,{recursive:true,force:true})});
 return {get sender(){return sender},advance:ms=>now+=ms,restart:()=>{sender.close();sender=new StagingSender(params)},get time(){return now}};
}
test("server validates exact displayed arithmetic, rejects forged prices, handles pair qty and discount boundaries",t=>{
 const h=setup(t);
 for(const [days,total] of [[6,1290],[7,1290],[27,4976],[28,4515]]) {
  const r=h.sender.submit(raw({days,total}));assert.equal(r.total,total);assert.equal(r.accepted,true);
 }
 assert.throws(()=>h.sender.submit(raw({total:1289})),/quote_changed_review_checkout/);
 assert.throws(()=>h.sender.submit(raw({cart:[{id:"hidden",qty:1}],total:30,perDay:5})),/catalog_unavailable/);
 assert.throws(()=>h.sender.submit(raw({cart:[{id:"invotone-dva2000",qty:1},{id:"invotone-dva2000",qty:1}],perDay:150})),/duplicate_product/);
 assert.throws(()=>h.sender.submit(raw({cart:[{id:"invotone-dva2000",qty:1.5}]})),/invalid_cart/);
 const r=raw();r.rental.start="2030-03-31";r.rental.end="2030-04-01";r.rental.pickupTime="02:30";
 assert.throws(()=>h.sender.submit(r),/local_datetime_unresolved/);
});
test("durable accept, same checkout UUID is idempotent across restart; different intent conflicts",t=>{
 const h=setup(t),x=raw();const a=h.sender.submit(x);
 h.restart(); const b=h.sender.submit(x);
 assert.equal(a.orderId,b.orderId);assert.equal(b.duplicate,true);
 assert.throws(()=>h.sender.submit({...x,customer:{...x.customer,name:"Different synthetic"}}),/checkout_id_conflict/);
 assert.equal(h.sender.readStatus(a.orderId).status,"queued");
});
test("HMAC byte exact, retries retain external id/raw body and renew timestamp/delivery, restart safe",async t=>{
 let requests=[];
 const h=setup(t,{transport:async(url,req)=>{
  assert.equal(url,endpoint);
  const bytes=Buffer.from(req.body);
  const expected="sha256="+createHmac("sha256",secret).update(req.headers["x-sever-timestamp"]+".").update(bytes).digest("hex");
  assert.equal(req.headers["x-sever-signature"],expected);
  requests.push({bytes,headers:req.headers});
  return {status:requests.length===1?503:200};
 }});
 const x=h.sender.submit(raw());
 assert.equal(await h.sender.sendOne(),"queued");assert.equal(h.sender.readStatus(x.orderId).attempts,1);assert.equal(await h.sender.sendOne(),"idle");
 h.restart();h.advance(60000);
 assert.equal(await h.sender.sendOne(),"delivered");assert.equal(h.sender.readStatus(x.orderId).attempts,2);
 assert.deepEqual(requests[0].bytes,requests[1].bytes);
 assert.notEqual(requests[0].headers["x-sever-delivery"],requests[1].headers["x-sever-delivery"]);
 assert.notEqual(requests[0].headers["x-sever-timestamp"],requests[1].headers["x-sever-timestamp"]);
 const p=JSON.parse(requests[0].bytes);assert.equal(p.source,"test");assert.equal(p.quoteRule,"sever_checkout_v1");assert.equal(p.id,x.orderId);assert.equal(p.items[0].qty,2);assert.equal(p.items[0].pricePerDay,75);assert.deepEqual(p.totals,{perDay:215,total:1290,currency:"EUR"});
});
test("retry schedule exhausts without duplicate order; stale lease resumes",async t=>{
 const h=setup(t,{transport:async()=>({status:503})});
 const x=h.sender.submit(raw());const waits=[60000,300000,1800000,7200000,43200000];
 for(let i=0;i<6;i++){assert.equal(await h.sender.sendOne(),i<5?"queued":"failed");let s=h.sender.readStatus(x.orderId);assert.equal(s.attempts,i+1);if(i<5){assert.equal(s.due_at-h.time,waits[i]);h.advance(waits[i])}}
 assert.equal(await h.sender.sendOne(),"idle");
 const y=h.sender.submit(raw());const claim=h.sender.claim();assert.equal(claim.orderId,y.orderId);
 h.restart();h.advance(30001);assert.equal(await h.sender.sendOne(),"queued");assert.equal(h.sender.readStatus(y.orderId).attempts,2);
});
test("reject non-loopback/live sender configuration",()=>{
 assert.throws(()=>new StagingSender({dbFile:":memory:",catalog,endpoint:"https://severbeo.rs/api/integrations/site/webhook",secret}),/staging guard refused/);
});
