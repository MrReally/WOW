
import fs from "node:fs";
import { createHash } from "node:crypto";

export const replacement = [
 "  // Order intake is server-side; no Telegram or signing credentials in the browser.",
 "  onSend = async () => {",
 "    if (!this.isFormValid() || this.state.sending) return;",
 "    this.setState({ sending: true, sendError: '' });",
 "    try {",
 "      const s = this.state, S = window.SEVER;",
 "      const cart = s.cart.map(x => ({id:x.id, qty:x.qty}));",
 "      const perDayCents = cart.reduce((v,x) => { const p = S.store.products().find(y => y.id===x.id && !y.hidden); if(!p)throw Error('catalog changed'); return v+Math.round(p.price*100)*x.qty; },0);",
 "      const days = this.billableDays(s.startISO,s.pickupTime,s.endISO,s.returnTime);",
 "      const factor = days>=28 ? 0.75 : days>=7 ? 6/7 : 1;",
 "      const perDay=perDayCents/100, total=Math.round(perDay*days*factor);",
 "      const preferred=s.cPhone&&s.cPhoneVal.trim()?[['call',s.pCall],['whatsapp',s.pWhatsApp],['viber',s.pViber],['other',s.pOther]].filter(x=>x[1]).map(x=>x[0]):[];",
 "      const customer={name:s.name.trim(), telegram:s.cTelegram?s.cTelegramVal.trim():'', phone:s.cPhone&&s.cPhoneVal.trim()?(s.phoneCc||'')+' '+s.cPhoneVal.trim():'', instagram:s.cInsta?s.cInstaVal.trim():'', other:s.cOther?s.cOtherVal.trim():'', preferred};",
 "      const intent={lang:s.lang,cart,rental:{start:s.startISO,end:s.endISO,pickupTime:s.pickupTime,returnTime:s.returnTime},delivery:{type:s.delivery,address:s.delivery==='delivery'?(s.address||'').trim():''},customer,display:{perDay,total,days}};",
 "      // Retry the same checkout even after refresh or ambiguous server acknowledgement.",
 "      // The existing checkout form already stores contact data. Only a one-way digest",
 "      // and random UUID are added here, not a second copy of contacts.",
 "      const bytes=new TextEncoder().encode(JSON.stringify(intent));",
 "      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');",
 "      const storeKey='sever-checkout-intake-v1';",
 "      let pending;try{pending=JSON.parse(localStorage.getItem(storeKey)||'null');}catch(_){}",
 "      const same=pending&&pending.digest===digest&&typeof pending.id==='string';",
 "      const checkoutId=same?pending.id:crypto.randomUUID();",
 "      // Refuse submission if idempotency cannot survive reload; never silently fallback.",
 "      localStorage.setItem(storeKey,JSON.stringify({digest,id:checkoutId}));",
 "      const r=await fetch('/api/order-intake',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({checkoutId,...intent})});",
 "      const result=await r.json();",
 "      if(!r.ok||result.accepted!==true||typeof result.orderId!=='string'||result.total!==total)throw Error('order not accepted');",
 "      localStorage.removeItem(storeKey);",
 "      this.onSent();",
 "    } catch (_) {",
 "      this.setState({sending:false,sendError:window.SEVER.I18N[this.state.lang].coSendError});",
 "    }",
 "  };",
 "",
].join("\n");
const startMarker="  // ── owner-facing order message";
const endMarker="  onSent = () => {";
export function patchCheckout(source) {
 const normalized=source.replace(/\r\n/g,"\n");
 const start=normalized.indexOf(startMarker),end=normalized.indexOf(endMarker,start);
 if(start===-1||end===-1||normalized.indexOf(startMarker,start+1)!==-1||normalized.indexOf(endMarker,end+1)!==-1)throw Error("unknown checkout source; manual port required");
 const old=normalized.slice(start,end);
 if(!old.includes("const TG_API = 'https://api.telegram.org/bot'")||!old.includes("Math.round(total * n * factor)")||!old.includes("const TG = window.SEVER.TG;"))throw Error("checkout sender drift; manual port required");
 const patched=normalized.slice(0,start)+replacement+normalized.slice(end);
 return {patched,oldBlockSHA256:createHash("sha256").update(old).digest("hex")};
}
// Local-only operator utility: no fetch, no upload, no deployment. Caller supplies trusted local checkout file.
if(process.argv[1]?.endsWith("patch-checkout.mjs")&&process.argv.length===4){
 const [input,output]=process.argv.slice(2);
 if(input===output||fs.existsSync(output))throw Error("refuse in-place edit or overwrite");
 const {patched,oldBlockSHA256}=patchCheckout(fs.readFileSync(input,"utf8"));
 // Fail closed if the remaining file contains a literal bot token or direct API reference. Never display it.
 if(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/.test(patched)||/api\.telegram\.org\/bot/.test(patched))throw Error("remaining client credential or Telegram API reference; remove in authorized source first");
 fs.writeFileSync(output,patched,"utf8");console.log(JSON.stringify({oldBlockSHA256,output}));
}
