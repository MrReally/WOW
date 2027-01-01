import { useState, useRef } from "react";
import { CURRENCIES, Finance, belgradeDate, type Currency } from "@sever/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useAccounts, useProjectEstimateLines, useTransactions } from "../hooks.ts";
import { useSession } from "../../../app/session.ts";
import { Button, Field, Input, Select, Sheet } from "../../../ui-kit/index.ts";
import { api } from "../../../lib/api.ts";

const labels: Record<Finance.ManualCostDTO["status"],string> = {
  planned:"По смете, без учёта факта", pending:"Не сверено", partial:"Частично", confirmed:"Подтверждено", no_cost:"Расхода не было",
  covered:"Учтено в других выплатах (план)", legacy:"Историческая строка — не сверялась",
};
const money=(n:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"EUR"}).format(n);
const kinds:Record<Finance.TransportCostKind,string>={taxi:"Такси",external_carrier:"Внешний перевозчик",manual_courier:"Курьер (вручную, вне роли)",team_courier:"Курьер из команды (уже в смете)",own_car:"Своё авто · амортизация"};
const directions:Record<Finance.TransportCostDirection,string>={outbound:"На площадку",return:"Обратно",round_trip:"Туда и обратно",other:"Другой маршрут"};
const settlementLabels:Record<Finance.TransportCostFactDTO["settlement"],string>={owed:"К оплате",internal:"Внутренняя себестоимость",paid:"Оплачено",covered:"Учтено в роли"};
export function ManualCostControl({line, disabled=false}:{line:Finance.ProjectEstimateLineDTO;disabled?:boolean}) {
  const cost=line.manualCost;
  const {can}=useSession();
  const allowed=can("finance.manage")&&can("finance.manual_cost.reconcile");
  const qc=useQueryClient();
  const [open,setOpen]=useState(false);
  const accounts=useAccounts(open&&allowed);
  const transactions=useTransactions(line.projectId,false,open&&allowed);
  const delivery=Finance.isTransportEstimateLine(line);
  const estimate=useProjectEstimateLines(line.projectId,open&&allowed&&delivery);
  const [mode,setMode]=useState<Finance.ManualCostAction["action"]>("post");
  const [transportKind,setTransportKind]=useState<Finance.TransportCostKind>("taxi");
  const [date,setDate]=useState(()=>belgradeDate(Date.now()));
  const [direction,setDirection]=useState<Finance.TransportCostDirection>("outbound");
  const [payee,setPayee]=useState("");
  const [factCurrency,setFactCurrency]=useState<Currency>("RSD");
  const [settlement,setSettlement]=useState<"owed"|"paid">("owed");
  const [factId,setFactId]=useState("");
  const [sourceLineId,setSourceLineId]=useState("");
  const [paymentKind,setPaymentKind]=useState<"link"|"cash">("link");
  const [separateConfirmed,setSeparateConfirmed]=useState(false);
  const [accountId,setAccountId]=useState("");
  const [transactionId,setTransactionId]=useState("");
  const [amount,setAmount]=useState("");
  const [note,setNote]=useState("");
  const [sources,setSources]=useState<string[]>([]);
  const [final,setFinal]=useState(false);
  const [busy,setBusy]=useState(false);
  const sending=useRef(false);
  const [error,setError]=useState("");
  const retry=useRef<{fingerprint:string;key:string}>();
  const key="sever.manual-cost.request."+line.id;
  const candidates=(transactions.data??[]).filter(t=>t.projectId===line.projectId&&t.kind==="expense"&&!t.voidedAt&&!t.estimateLineId&&!t.assignmentId&&!t.contractorId&&!t.unitId&&!t.transferId&&["other","purchase","repair"].includes(t.category));
  const linked=(transactions.data??[]).filter(t=>t.estimateLineId===line.id&&!t.voidedAt);
  const account=(accounts.data??[]).find(a=>a.id===accountId);
  const facts=cost?.transportFacts??[];
  const selectedFact=facts.find(f=>f.id===factId);
  const transportCandidates=(transactions.data??[]).filter(t=>t.projectId===line.projectId&&t.kind==="expense"&&!t.voidedAt&&(!t.estimateLineId||t.estimateLineId===line.id)&&!t.assignmentId&&!t.contractorId&&!t.unitId&&!t.transferId&&["other","purchase","repair"].includes(t.category)&&!facts.some(f=>f.transactionId===t.id));
  const duplicateCandidates=transportCandidates.filter(t=>t.currency===(mode==="transport_pay"?selectedFact?.currency:factCurrency)&&t.amount===(mode==="transport_pay"?selectedFact?.amount:Number(amount)));
  const possibleDuplicates=(transactions.data??[]).filter(t=>t.projectId===line.projectId&&t.kind==="expense"&&!t.voidedAt&&!t.transferId&&!facts.some(f=>f.transactionId===t.id)&&t.currency===(mode==="transport_pay"?selectedFact?.currency:factCurrency)&&t.amount===(mode==="transport_pay"?selectedFact?.amount:Number(amount)));
  const roleCandidates=(estimate.data??[]).filter(l=>l.source==="labor"&&!!l.sourceRefId&&!l.hidden&&l.costEUR>0&&!facts.some(f=>f.sourceLineId===l.id));
  if(!cost) return null;
  const locked=["confirmed","no_cost","covered"].includes(cost.status)||!!cost.transportRequiresReopen;
  const coverageTotal=(cost.coverageCandidates??[]).filter(c=>sources.includes(c.id)).reduce((sum,c)=>sum+c.costEUR,0);
  const confirmable=!disabled&&allowed;
  const start=()=>{
    setError("");setNote("");setSources([]);setAmount("");setAccountId("");setTransactionId("");setFinal(false);
    setTransportKind("taxi");setDate(belgradeDate(Date.now()));setDirection("outbound");setPayee("");setFactCurrency("RSD");setSettlement("owed");setFactId("");setSourceLineId("");setPaymentKind("link");setSeparateConfirmed(false);
    setMode(locked?"reopen":delivery?"transport_add":"post");setOpen(true);
    // An expense may have just been registered in another tab; the cached
    // journal must not encourage a duplicate payment during its stale window.
    if(delivery&&confirmable){void transactions.refetch();void accounts.refetch();void estimate.refetch();}
  };
  const submit=async()=>{
    if(sending.current || !confirmable) return;
    let operation:Finance.ManualCostAction;
    if(mode==="transport_add") {
      const base={kind:transportKind,date,direction,payee:payee.trim(),note:note.trim()};
      const fact:Finance.TransportCostFactInput=transportKind==="team_courier"?{...base,settlement:"covered",sourceLineId}:transportKind!=="own_car"&&settlement==="paid"?{...base,settlement:"paid",transactionId}:{...base,settlement:transportKind==="own_car"?"internal":"owed",amount:Number(amount),currency:factCurrency,separateConfirmed};
      operation={action:"transport_add",fact};
    }else if(mode==="transport_pay"){
      if(!selectedFact)return;
      operation={action:"transport_pay",factId,payment:paymentKind==="link"?{transactionId}:{accountId,separateConfirmed}};
    }else if(mode==="transport_remove") {
      operation={action:"transport_remove",factId,note:note.trim()};
    }else if(mode==="post"){
      if(!account || !(Number(amount)>0)) return;
      operation={action:"post",accountId:account.id,currency:account.currency,amount:Number(amount),final,note:note.trim()};
    }else if(mode==="link"){
      if(!transactionId)return;
      operation={action:"link",transactionId,final};
    }else if(mode==="unlink"){
      if(!transactionId||!note.trim())return;
      operation={action:"unlink",transactionId,note:note.trim()};
    }else if(mode==="covered"){
      if(!note.trim())return;
      operation={action:"covered",sourceLineIds:sources,note:note.trim()};
    }else operation={action:mode,note:note.trim()};
    const body={operation,expectedUpdatedAt:line.updatedAt,expectedVersion:cost.version};
    const fingerprint=JSON.stringify(body);
    if(retry.current?.fingerprint!==fingerprint){
      try {const old=JSON.parse(sessionStorage.getItem(key)??"null");if(old?.fingerprint===fingerprint)retry.current=old;}catch{ /* use in-memory key */ }
      if(retry.current?.fingerprint!==fingerprint)retry.current={fingerprint,key:crypto.randomUUID()};
      try{sessionStorage.setItem(key,JSON.stringify(retry.current));}catch{ /* in-memory retry remains */ }
    }
    sending.current=true;setBusy(true);setError("");
    try{
      await api.post<Finance.ManualCostDTO>(`/api/projects/${line.projectId}/estimate-lines/${line.id}/cost-reconciliation`,{...body,requestKey:retry.current.key});
      try{sessionStorage.removeItem(key);}catch{/* noop */}
      retry.current=undefined;
      await Promise.all(["projects","finance","apex","bo","bo2"].map(first=>qc.invalidateQueries({queryKey:[first]})));
      setOpen(false);
    }catch(e){setError(e instanceof Error?e.message:"Не удалось подтвердить. Проверьте данные перед повтором.");}
    finally{sending.current=false;setBusy(false);}
  };
  return <div className="stack" style={{gap:4,marginTop:6,textAlign:"left"}}>
    <div className="card__subtitle">{cost.status==="planned"?`По смете: ${money(cost.effectiveEUR)} · Факт не ведётся`:`Факт: ${money(cost.actualEUR)} · ${labels[cost.status]}`}</div>
    {delivery&&facts.length>0&&<div className="card__subtitle">Поездок: {facts.length} · Себестоимость без движения кассы: {money(cost.transportNonCashEUR??0)} · К оплате: {money(cost.transportOwedEUR??0)}</div>}
    {confirmable && <button type="button" className="text-action" onClick={start} aria-label={`${cost.status==="planned"?"Добавить фактический расход":"Сверить расход"}: ${line.name}`}>{locked?"Пересмотреть":cost.status==="planned"?"Добавить фактический расход":"Сверить расход"}</button>}
    <Sheet open={open} title={`Расход: ${line.name}`} onClose={()=>{if(!busy)setOpen(false);}}>
      <div className="stack">
        <p>План: {money(line.costEUR)} · Фактически проведено: {money(cost.actualEUR)}</p>{cost.status==="planned"&&<p className="card__subtitle">Пока фактические расходы не записаны, используется сумма сметы. Это не проводка в кассе. Добавьте расходы только если хотите вести факт отдельно.</p>}
        {delivery&&<Button variant="ghost" disabled={busy||transactions.isFetching} onClick={()=>{void transactions.refetch();void accounts.refetch();void estimate.refetch();}}>Обновить журнал расходов</Button>}
        {delivery&&transactions.error&&<p role="alert">Не удалось загрузить журнал расходов. Обновите его перед сверкой оплаты.</p>}
        {locked || cost.status==="legacy" ? <p className="card__subtitle">{labels[cost.status]}</p> : null}
        {cost.transportRequiresReopen&&<p role="alert">Ранее закрытая сверка не соответствует фактическим поездкам. Откройте её повторно и проверьте записи.</p>}
        {facts.map(f=><div key={f.id} className="stack" style={{gap:3}}><strong>{kinds[f.kind]} · {f.amount} {f.currency}</strong><span className="card__subtitle">{f.date} · {directions[f.direction]}{f.payee?` · ${f.payee}`:""} · {f.linkedValid===false?"Связь изменилась — проверить":settlementLabels[f.settlement]}{f.note?` · ${f.note}`:""}</span></div>)}
        {linked.filter(t=>!facts.some(f=>f.transactionId===t.id)).map(t=><div key={t.id} className="card__subtitle">{t.amount} {t.currency} · {t.note??"Расход"}</div>)}
        <Field label="Действие"><Select disabled={busy} value={mode} onChange={e=>{setMode(e.target.value as typeof mode);setError("");}} options={locked?
          [{value:"reopen",label:"Открыть сверку повторно"}]:
          [...(delivery?[{value:"transport_add",label:"Добавить фактическую поездку"},...(facts.some(f=>f.settlement==="owed")?[{value:"transport_pay",label:"Отметить оплату поездки"}]:[]),...(facts.length?[{value:"transport_remove",label:"Убрать запись / классификацию"}]:[])]:[]),
           ...(!facts.length?[{value:"post",label:"Провести расход"},{value:"link",label:"Связать уже проведённый расход"}]:[]),
           ...((cost.actualCount||facts.length)?[...(facts.some(f=>f.settlement==="owed"||f.linkedValid===false)?[]:[{value:"finish",label:"Подтвердить итог фактических расходов"}]),...(linked.some(t=>!facts.some(f=>f.transactionId===t.id))?[{value:"unlink",label:"Снять связь с транзакцией"}]:[])]:[{value:"no_cost",label:"Расхода не было"}]),
           ...(cost.canCover&&!cost.actualCount&&!facts.length?[{value:"covered",label:"Учтено в других выплатах"}]:[])]}/></Field>
        {mode==="transport_add"&&<>
          <Field label="Вид доставки"><Select value={transportKind} disabled={busy} onChange={e=>{setTransportKind(e.target.value as typeof transportKind);setSeparateConfirmed(false);}} options={Object.entries(kinds).map(([value,label])=>({value,label}))}/></Field>
          <Field label="Дата поездки"><Input type="date" value={date} onChange={e=>setDate(e.target.value)} disabled={busy}/></Field>
          <Field label="Направление"><Select value={direction} disabled={busy} onChange={e=>setDirection(e.target.value as typeof direction)} options={Object.entries(directions).map(([value,label])=>({value,label}))}/></Field>
          {transportKind!=="own_car"&&<Field label="Исполнитель (если известен)"><Input value={payee} onChange={e=>setPayee(e.target.value)} disabled={busy}/></Field>}
          {transportKind==="team_courier"?<><p className="card__subtitle">Выплаты команде остаются в роли. Не создаётся второй долг или новый расход.</p><Field label="Строка роли в смете"><Select value={sourceLineId} onChange={e=>setSourceLineId(e.target.value)} disabled={busy} options={[{value:"",label:"Выберите роль"},...roleCandidates.map(l=>({value:l.id,label:`${l.name} · ${money(l.costEUR)}`}))]}/></Field></>:<>
            {transportKind!=="own_car"&&<Field label="Статус оплаты"><Select value={settlement} onChange={e=>setSettlement(e.target.value as typeof settlement)} disabled={busy} options={[{value:"owed",label:"Ещё к оплате"},{value:"paid",label:"Уже проведено в журнале"}]}/></Field>}
            {transportKind!=="own_car"&&settlement==="paid"?<Field label="Уже проведённый расход"><Select value={transactionId} disabled={busy} onChange={e=>setTransactionId(e.target.value)} options={[{value:"",label:"Выберите расход"},...transportCandidates.map(t=>({value:t.id,label:`${t.amount} ${t.currency} · ${t.note??"Расход"}`}))]}/></Field>:<><Field label="Валюта"><Select value={factCurrency} onChange={e=>{setFactCurrency(e.target.value as Currency);setSeparateConfirmed(false);}} disabled={busy} options={CURRENCIES.map(value=>({value,label:value}))}/></Field><Field label="Фактическая сумма"><Input type="number" min="0.01" step="0.01" value={amount} onChange={e=>{setAmount(e.target.value);setSeparateConfirmed(false);}} disabled={busy}/></Field>{transportKind==="own_car"&&<p className="card__subtitle">Себестоимость своего автомобиля. С кассы ничего не списывается, человеку ничего не начисляется.</p>}</>}
          </>}
        </>}
        {mode==="transport_pay"&&<><Field label="Неоплаченная поездка"><Select value={factId} disabled={busy} onChange={e=>{setFactId(e.target.value);setTransactionId("");setAccountId("");setSeparateConfirmed(false);}} options={[{value:"",label:"Выберите поездку"},...facts.filter(f=>f.settlement==="owed").map(f=>({value:f.id,label:`${kinds[f.kind]} · ${f.amount} ${f.currency} · ${f.payee||f.date}`}))]}/></Field>
          <Field label="Оплата"><Select value={paymentKind} disabled={busy} onChange={e=>setPaymentKind(e.target.value as typeof paymentKind)} options={[{value:"link",label:"Связать уже проведённую"},{value:"cash",label:"Записать новую оплату"}]}/></Field>
          {paymentKind==="link"?<Field label="Расход с той же суммой"><Select value={transactionId} disabled={busy} onChange={e=>setTransactionId(e.target.value)} options={[{value:"",label:"Выберите расход"},...duplicateCandidates.map(t=>({value:t.id,label:`${t.amount} ${t.currency} · ${t.note??"Расход"}`}))]}/></Field>:<><Field label="Счёт оплаты"><Select value={accountId} disabled={busy} onChange={e=>setAccountId(e.target.value)} options={[{value:"",label:"Выберите счёт"},...(accounts.data??[]).filter(a=>a.currency===selectedFact?.currency).map(a=>({value:a.id,label:`${a.name} (${a.currency})`}))]}/></Field><p className="card__subtitle">Будет списано {selectedFact?.amount} {selectedFact?.currency}. Указывайте только уже совершённую оплату.</p></>}
        </>}
        {mode==="transport_remove"&&<><Field label="Запись"><Select value={factId} disabled={busy} onChange={e=>setFactId(e.target.value)} options={[{value:"",label:"Выберите поездку"},...facts.map(f=>({value:f.id,label:`${kinds[f.kind]} · ${f.amount} ${f.currency} · ${f.date}`}))]}/></Field><p className="card__subtitle">У оплаченной поездки уберётся только классификация; деньги останутся в журнале.</p></>}
        {possibleDuplicates.length>0&&((mode==="transport_add"&&transportKind!=="own_car"&&transportKind!=="team_courier"&&settlement==="owed")||(mode==="transport_pay"&&paymentKind==="cash"))&&<><p className="card__subtitle">Совпадения в журнале: {possibleDuplicates.map(t=>`${t.amount} ${t.currency} · ${t.note??(t.assignmentId?"выплата команде":t.contractorId?"подрядчик":"другой расход")}`).join("; ")}</p><label className="row"><input type="checkbox" disabled={busy} checked={separateConfirmed} onChange={e=>setSeparateConfirmed(e.target.checked)}/> Я проверил, это другая поездка.</label></>}
        {mode==="post"&&<>
          <Field label="Счёт и валюта"><Select disabled={busy} value={accountId} onChange={e=>setAccountId(e.target.value)} options={[{value:"",label:"Выберите счёт"},...(accounts.data??[]).map(a=>({value:a.id,label:`${a.name} (${a.currency})`}))]}/></Field>
          <Field label="Фактически оплачено"><Input disabled={busy} type="number" step="0.01" min="0.01" value={amount} onChange={e=>setAmount(e.target.value)} /></Field>
          <p className="card__subtitle">Будет списано со счёта: {amount||"0"} {account?.currency??""}.</p>
        </>}
        {mode==="link"&&<Field label="Существующая транзакция"><Select disabled={busy} value={transactionId} onChange={e=>setTransactionId(e.target.value)} options={[{value:"",label:"Выберите расход"},...candidates.map(t=>({value:t.id,label:`${t.amount} ${t.currency} · ${t.note??"Без комментария"}`}))]}/></Field>}
        {mode==="unlink"&&<Field label="Связанная транзакция"><Select disabled={busy} value={transactionId} onChange={e=>setTransactionId(e.target.value)} options={[{value:"",label:"Выберите расход"},...linked.filter(t=>!facts.some(f=>f.transactionId===t.id)).map(t=>({value:t.id,label:`${t.amount} ${t.currency} · ${t.note??"Расход"}`}))]}/></Field>}
        {(mode==="post"||mode==="link")&&<label className="row"><input type="checkbox" checked={final} onChange={e=>setFinal(e.target.checked)} disabled={busy}/> Это окончательная сумма</label>}
        {mode==="covered"&&<><p className="card__subtitle">Выберите скрытые исходные позиции, которые действительно объединены в эту строку. Их сумма должна равняться плану. Новая транзакция не создаётся.</p>
          {(cost.coverageCandidates??[]).map(c=><label key={c.id} className="row"><input type="checkbox" checked={sources.includes(c.id)} disabled={busy} onChange={e=>setSources(previous=>e.target.checked?[...previous,c.id]:previous.filter(id=>id!==c.id))}/>{c.name} · {money(c.costEUR)}</label>)}
          <p className="card__subtitle">Выбрано: {money(coverageTotal)} из {money(line.costEUR)}</p></>}
        {mode!=="link"&&mode!=="transport_pay"&&<Field label={mode==="covered"?"Какие выплаты входят в строку (обязательно)":mode==="transport_remove"?"Причина (обязательно)":"Комментарий"}><Input value={note} onChange={e=>setNote(e.target.value)} disabled={busy}/></Field>}
        {mode==="no_cost"&&<p className="card__subtitle">Фактическая себестоимость станет 0 €. С кассы ничего не спишется.</p>}
        {mode==="link"&&<p className="card__subtitle">Деньги уже проведены. Связь не меняет остаток кассы.</p>}
        {error&&<p role="alert">{error}</p>}
        <Button block disabled={busy||!confirmable||(mode==="post"&&(!account||!(Number(amount)>0)))||(mode==="link"&&!transactionId)||((mode==="covered"||mode==="unlink")&&!note.trim())||(mode==="covered"&&(!sources.length||Math.abs(coverageTotal-line.costEUR)>0.005))||(mode==="unlink"&&!transactionId)||(mode==="transport_add"&&(!date||(transportKind==="team_courier"?!sourceLineId:transportKind!=="own_car"&&settlement==="paid"?!transactionId:!(Number(amount)>0))||(transportKind!=="own_car"&&transportKind!=="team_courier"&&(transactions.isFetching||!!transactions.error||settlement==="owed"&&possibleDuplicates.length>0&&!separateConfirmed))))||(mode==="transport_pay"&&(transactions.isFetching||!!transactions.error||!selectedFact||(paymentKind==="link"?!transactionId:!account||possibleDuplicates.length>0&&!separateConfirmed)))||(mode==="transport_remove"&&(!factId||!note.trim()))} onClick={()=>void submit()}>{busy?"Сохраняем…":mode==="post"?"Провести и подтвердить":mode==="link"?"Связать и подтвердить":mode==="transport_add"?"Добавить поездку":"Подтвердить"}</Button>
      </div>
    </Sheet>
  </div>;
}
