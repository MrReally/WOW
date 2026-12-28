import { useState, useRef } from "react";
import type { Finance } from "@sever/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useAccounts, useTransactions } from "../hooks.ts";
import { useSession } from "../../../app/session.ts";
import { Button, Field, Input, Select, Sheet } from "../../../ui-kit/index.ts";
import { api } from "../../../lib/api.ts";

const labels: Record<Finance.ManualCostDTO["status"],string> = {
  pending:"Не сверено", partial:"Частично", confirmed:"Подтверждено", no_cost:"Расхода не было",
  covered:"Учтено в других выплатах (план)", legacy:"Историческая строка — не сверялась",
};
const money=(n:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"EUR"}).format(n);
export function ManualCostControl({line, disabled=false}:{line:Finance.ProjectEstimateLineDTO;disabled?:boolean}) {
  const cost=line.manualCost;
  const {can}=useSession();
  const allowed=can("finance.manage")&&can("finance.manual_cost.reconcile");
  const qc=useQueryClient();
  const [open,setOpen]=useState(false);
  const accounts=useAccounts(open&&allowed);
  const transactions=useTransactions(line.projectId,false,open&&allowed);
  const [mode,setMode]=useState<"post"|"link"|"unlink"|"finish"|"no_cost"|"covered"|"reopen">("post");
  const [accountId,setAccountId]=useState("");
  const [transactionId,setTransactionId]=useState("");
  const [amount,setAmount]=useState("");
  const [note,setNote]=useState("");
  const [sources,setSources]=useState<string[]>([]);
  const [final,setFinal]=useState(true);
  const [busy,setBusy]=useState(false);
  const sending=useRef(false);
  const [error,setError]=useState("");
  const retry=useRef<{fingerprint:string;key:string}>();
  const key="sever.manual-cost.request."+line.id;
  const candidates=(transactions.data??[]).filter(t=>t.projectId===line.projectId&&t.kind==="expense"&&!t.voidedAt&&!t.estimateLineId&&!t.assignmentId&&!t.contractorId&&!t.unitId&&!t.transferId&&["other","purchase","repair"].includes(t.category));
  const linked=(transactions.data??[]).filter(t=>t.estimateLineId===line.id&&!t.voidedAt);
  const account=(accounts.data??[]).find(a=>a.id===accountId);
  if(!cost) return null;
  const locked=["confirmed","no_cost","covered"].includes(cost.status);
  const coverageTotal=(cost.coverageCandidates??[]).filter(c=>sources.includes(c.id)).reduce((sum,c)=>sum+c.costEUR,0);
  const confirmable=!disabled&&allowed;
  const start=()=>{
    setError("");setNote("");setSources([]);setAmount("");setAccountId("");setTransactionId("");setFinal(true);
    setMode(locked?"reopen":"post");setOpen(true);
  };
  const submit=async()=>{
    if(sending.current || !confirmable) return;
    let operation:Finance.ManualCostAction;
    if(mode==="post"){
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
    <div className="card__subtitle">Факт: {money(cost.actualEUR)} · {labels[cost.status]}</div>
    {confirmable && <button type="button" className="text-action" onClick={start} aria-label={`Сверить расход: ${line.name}`}>{locked?"Пересмотреть":"Сверить расход"}</button>}
    <Sheet open={open} title={`Расход: ${line.name}`} onClose={()=>{if(!busy)setOpen(false);}}>
      <div className="stack">
        <p>План: {money(line.costEUR)} · Фактически проведено: {money(cost.actualEUR)}</p>
        {locked || cost.status==="legacy" ? <p className="card__subtitle">{labels[cost.status]}</p> : null}
        {linked.map(t=><div key={t.id} className="card__subtitle">{t.amount} {t.currency} · {t.note??"Расход"}</div>)}
        <Field label="Действие"><Select disabled={busy} value={mode} onChange={e=>{setMode(e.target.value as typeof mode);setError("");}} options={locked?
          [{value:"reopen",label:"Открыть сверку повторно"}]:
          [{value:"post",label:"Провести расход"},{value:"link",label:"Связать уже проведённый расход"},
           ...(cost.actualCount?[{value:"finish",label:"Подтвердить все проведённые расходы"},{value:"unlink",label:"Снять связь с транзакцией"}]:[{value:"no_cost",label:"Расхода не было"}]),
           ...(cost.canCover&&!cost.actualCount?[{value:"covered",label:"Учтено в других выплатах"}]:[])]}/></Field>
        {mode==="post"&&<>
          <Field label="Счёт и валюта"><Select disabled={busy} value={accountId} onChange={e=>setAccountId(e.target.value)} options={[{value:"",label:"Выберите счёт"},...(accounts.data??[]).map(a=>({value:a.id,label:`${a.name} (${a.currency})`}))]}/></Field>
          <Field label="Фактически оплачено"><Input disabled={busy} type="number" step="0.01" min="0.01" value={amount} onChange={e=>setAmount(e.target.value)} /></Field>
          <p className="card__subtitle">Будет списано со счёта: {amount||"0"} {account?.currency??""}.</p>
        </>}
        {mode==="link"&&<Field label="Существующая транзакция"><Select disabled={busy} value={transactionId} onChange={e=>setTransactionId(e.target.value)} options={[{value:"",label:"Выберите расход"},...candidates.map(t=>({value:t.id,label:`${t.amount} ${t.currency} · ${t.note??"Без комментария"}`}))]}/></Field>}
        {mode==="unlink"&&<Field label="Связанная транзакция"><Select disabled={busy} value={transactionId} onChange={e=>setTransactionId(e.target.value)} options={[{value:"",label:"Выберите расход"},...linked.map(t=>({value:t.id,label:`${t.amount} ${t.currency} · ${t.note??"Расход"}`}))]}/></Field>}
        {(mode==="post"||mode==="link")&&<label className="row"><input type="checkbox" checked={final} onChange={e=>setFinal(e.target.checked)} disabled={busy}/> Это окончательная сумма</label>}
        {mode==="covered"&&<><p className="card__subtitle">Выберите скрытые исходные позиции, которые действительно объединены в эту строку. Их сумма должна равняться плану. Новая транзакция не создаётся.</p>
          {(cost.coverageCandidates??[]).map(c=><label key={c.id} className="row"><input type="checkbox" checked={sources.includes(c.id)} disabled={busy} onChange={e=>setSources(previous=>e.target.checked?[...previous,c.id]:previous.filter(id=>id!==c.id))}/>{c.name} · {money(c.costEUR)}</label>)}
          <p className="card__subtitle">Выбрано: {money(coverageTotal)} из {money(line.costEUR)}</p></>}
        {mode!=="link"&&<Field label={mode==="covered"?"Какие выплаты входят в строку (обязательно)":"Комментарий"}><Input value={note} onChange={e=>setNote(e.target.value)} disabled={busy}/></Field>}
        {mode==="no_cost"&&<p className="card__subtitle">Фактическая себестоимость станет 0 €. С кассы ничего не спишется.</p>}
        {mode==="link"&&<p className="card__subtitle">Деньги уже проведены. Связь не меняет остаток кассы.</p>}
        {error&&<p role="alert">{error}</p>}
        <Button block disabled={busy||!confirmable||(mode==="post"&&(!account||!(Number(amount)>0)))||(mode==="link"&&!transactionId)||((mode==="covered"||mode==="unlink")&&!note.trim())||(mode==="covered"&&(!sources.length||Math.abs(coverageTotal-line.costEUR)>0.005))||(mode==="unlink"&&!transactionId)} onClick={()=>void submit()}>{busy?"Сохраняем…":mode==="post"?"Провести и подтвердить":mode==="link"?"Связать и подтвердить":"Подтвердить"}</Button>
      </div>
    </Sheet>
  </div>;
}
