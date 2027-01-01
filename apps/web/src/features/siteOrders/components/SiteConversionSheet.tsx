import { useEffect, useState } from "react";
import type { SiteConversionBlocker } from "@sever/contracts/site-integration";
import { Button, Field, Input, Sheet, Loading, ErrorState } from "../../../ui-kit/index.ts";
import { eur } from "../../../lib/labels.ts";
import { ApiError } from "../../../lib/api.ts";
import { useSiteOrderConversion } from "../hooks.ts";
const labels: Record<SiteConversionBlocker, string> = {
  project_changed: "Проект или даты изменены", client_binding_changed: "Исходная привязка клиента неизвестна или изменена", existing_work: "В проекте уже есть брони, подрядчики или рабочие позиции", request_changed: "Состав заявки изменён", target_unavailable: "Нет действующей модели или позиции подрядчика", invalid_quantity: "Некорректное количество", stock_shortage: "Не хватает свободного оборудования", supplier_limit: "Количество превышает остаток в каталоге подрядчика", finance_exists: "В проекте уже есть финансовые записи", already_converted: "Заявка уже перенесена",
};

/** No automatic conversion and no supplier cost inferred from a catalogue reference. */
export function SiteConversionSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { preview, confirm, allowed } = useSiteOrderConversion(id);
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [acknowledged, setAcknowledged] = useState(false);
  const [conflict, setConflict] = useState(false);
  const plan = preview.data;
  useEffect(() => { setCosts({}); setAcknowledged(false); }, [plan?.fingerprint]);
  if (!allowed) return null;
  const supplier = plan?.lines.filter(line => line.targetKind === "contractor_catalog") ?? [];
  const validCost = (value: string | undefined) => value !== undefined && /^\d+(?:[.,]\d{1,2})?$/.test(value.trim()) && Number(value.replace(",", ".")) <= 99999999.99;
  const canSubmit = !!plan?.canConvert && !preview.isFetching && !confirm.isPending && !conflict && supplier.every(line => validCost(costs[line.requestId])) && (!supplier.length || acknowledged);
  const close = () => { if (!confirm.isPending) onClose(); };
  return <Sheet open title="Перенос заявки в брони" onClose={close}>
    {preview.isLoading ? <Loading /> : !plan ? <ErrorState error={preview.error} onRetry={() => void preview.refetch()} /> : <div className="stack">
      <p>Проверяем состав и доступность на даты заявки. После подтверждения создадим брони своего оборудования и планы заказов подрядчиков. Проект останется черновиком. Доставку, график и подтверждение проекта нужно согласовать отдельно.</p>
      <p><strong>Сумма с сайта: {eur(plan.quoteTotalEUR)}</strong>. Она сохранится в смете ровно один раз, с учётом исходной скидки. Оплаты и уведомления не отправляются.</p>
      {plan.blockers.map(blocker => <p key={blocker} role="alert" className="site-order__problem">{labels[blocker]}</p>)}
      <ul className="site-order__lines">{plan.lines.map(line => <li className="card stack" key={line.requestId}>
        <div className="row row--between"><strong>{line.name ?? "Недоступная позиция"}</strong><span>{line.quantity} шт.</span></div>
        <div className="row row--between"><span>{line.targetKind === "own_model" ? "Свободно на даты" : "Остаток каталога (не бронь)"}</span><span>{line.freeQuantity ?? "Неизвестно"}</span></div>
        <span>Цена клиенту до общей скидки: {eur(line.priceEUR)}</span>
        {line.blockers.map(blocker => <p key={blocker} className="site-order__problem">{labels[blocker]}</p>)}
        {line.targetKind === "contractor_catalog" && <Field label={`Фактическая стоимость подрядчика за весь заказ, € (${line.name ?? "позиция"})`}>
          <Input inputMode="decimal" value={costs[line.requestId] ?? ""} placeholder="Введите сумму" onChange={event => setCosts(all => ({ ...all, [line.requestId]: event.target.value }))} />
          {line.supplierReferenceEUR !== null && <small>Справочная цена каталога: {eur(line.supplierReferenceEUR)}. Не подставляется автоматически.</small>}
        </Field>}
      </li>)}</ul>
      {supplier.length > 0 && <label className="row"><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} /> Подрядчики остаются в плане, бронирование у них не подтверждено.</label>}
      {(conflict || confirm.error) && <p role="alert" className="site-order__problem">{conflict ? "План изменился. Закройте окно и проверьте заявку заново." : "Не удалось перенести заявку. Ничего не повторяем автоматически."}</p>}
      <div className="row"><Button disabled={!canSubmit} onClick={() => confirm.mutate({ version: plan.version, fingerprint: plan.fingerprint, supplierCostsEUR: Object.fromEntries(supplier.map(line => [line.requestId, Number(costs[line.requestId]!.replace(",", "."))])), acknowledgeSupplierPlanning: acknowledged }, { onSuccess: onClose, onError: error => { if (error instanceof ApiError && error.status === 409) setConflict(true); } })}>Подтвердить перенос</Button><Button variant="secondary" disabled={confirm.isPending} onClick={close}>Отмена</Button></div>
    </div>}
  </Sheet>;
}
