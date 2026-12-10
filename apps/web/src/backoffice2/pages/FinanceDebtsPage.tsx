import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import type { Finance, Projects } from "@sever/contracts";
import { useDebts, useContractorDebts, useContractorsList, useProjectsForFinance } from "../../features/finance/hooks.ts";
import { useI18n } from "../../app/i18n.tsx";
import { useClients } from "../../features/projects/hooks.ts";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import demo from "../fixtures/52-finance-debts.json";
import "./finance-debts.css";

type ClientDemo = typeof demo.clientDebts[number];
type ContractorDemo = typeof demo.contractorDebts[number];
const euro = (n: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(n) + " €";

export function FinanceDebtsPage() {
  const { t } = useI18n();
  const debts = useDebts(); const contractors = useContractorDebts(); const names = useContractorsList(); const projects = useProjectsForFinance(); const clients = useClients();
  const clientRows = FIXTURE_MODE ? demo.clientDebts : (debts.data ?? []).map((row: Finance.ProjectFinanceDTO) => ({ ...row, projectName: (projects.data ?? []).find(p => p.id === row.projectId)?.name ?? "—", clientName: ((clients.data ?? []) as Projects.ClientDTO[]).find(c => c.id === (projects.data ?? []).find(p => p.id === row.projectId)?.clientId)?.name ?? "—", due: "—" }));
  const contractorRows = FIXTURE_MODE ? demo.contractorDebts : (contractors.data ?? []).map((row: Projects.ContractorDebtDTO) => ({ ...row, name: (names.data ?? []).find(c => c.id === row.contractorId)?.name ?? "—", detail: "—", kind: "подрядчик", due: "—" }));
  const clientTotal = clientRows.reduce((sum, row) => sum + row.debtEUR, 0); const contractorTotal = contractorRows.reduce((sum, row) => sum + row.debtEUR, 0);
  const loading = debts.isLoading || contractors.isLoading;
  return <section className="bo2-debts" aria-label={t("bo2.fin.debts")}>
    <div className="bo2-debts-actions"><Link to="/backoffice-v2/finance?tab=operations">Экспорт CSV</Link><Link className="is-primary" to="/backoffice-v2/finance?tab=operations">+ Операция</Link></div>
    {loading ? <p>{t("bo2.loading")}…</p> : <>
      <DebtGroup title={t("bo2.fin.clientDebts")} total={clientTotal} columns={<><span>Проект</span><span>Выставлено</span><span>Оплачено</span><span>Долг</span><span>Срок</span><span /></>}>
        {clientRows.map((row: ClientDemo | (Finance.ProjectFinanceDTO & { projectName: string; clientName: string; due: string })) => <div className="bo2-debt-row" key={row.projectId}><div><strong>{row.projectName}</strong><small>{row.clientName}</small></div><span>{euro(row.revenueEUR)}</span><span className="is-ok">{euro(row.prepaidEUR)}</span><strong className={row.debtEUR ? "is-risk" : "is-ok"}>{euro(row.debtEUR)}</strong><span className={row.debtEUR ? "is-risk" : "is-ok"}>{row.due}</span>{row.debtEUR ? <Link to="/backoffice-v2/finance?tab=operations">Записать оплату</Link> : <span />}</div>)}
      </DebtGroup>
      <DebtGroup title={t("bo2.fin.payablesDetailed")} total={contractorTotal} columns={<><span>Получатель</span><span /><span /><span /><span>Срок</span><span /></>}>
        {contractorRows.map((row: ContractorDemo | (Projects.ContractorDebtDTO & { name: string; detail: string; kind: string; due: string })) => <div className="bo2-debt-row bo2-debt-row--payable" key={row.contractorId}><div><strong>{row.name}</strong><small>{row.detail}</small></div><span /><span /><span className="debt-kind">{row.kind}</span><span>{row.due}</span><strong>{euro(row.debtEUR)}</strong><Link to="/backoffice-v2/finance?tab=operations">Оплатить</Link></div>)}
      </DebtGroup>
    </>}
  </section>;
}
function DebtGroup({ title, total, columns, children }: { title: string; total: number; columns: ReactNode; children: ReactNode }) { return <div className="bo2-debt-group"><div className="bo2-debt-heading"><strong>{title}</strong><b>{euro(total)}</b></div><div className="bo2-debt-columns">{columns}</div>{children}</div>; }
