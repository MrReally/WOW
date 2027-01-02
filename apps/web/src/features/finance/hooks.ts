import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Finance, type Projects, type People, type Equipment } from "@sever/contracts";
import { api } from "../../lib/api.ts";
import { useSessionScope, retryUnlessDenied } from "../../app/privateQuery.ts";
import { useSession } from "../../app/session.ts";
import { useMemo, useRef, useState } from "react";

export function useFinanceJournal(rows: Finance.TransactionDTO[]) {
  const [search, setSearch] = useState("");
  const [accountId, setAccountId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [includeVoided, setIncludeVoided] = useState(false);
  const [limit, setLimit] = useState(30);
  const filtered = useMemo(() => rows.filter(row => {
    const localDay = Finance.transactionEffectiveDate(row);
    return (includeVoided || !row.voidedAt) && (!accountId || row.accountId === accountId)
      && (!from || localDay >= from) && (!to || localDay <= to)
      && (!search || `${row.note ?? ""} ${row.amount} ${row.currency} ${row.category}`.toLowerCase().includes(search.toLowerCase()));
  }), [rows, search, accountId, from, to, includeVoided]);
  const totals = filtered.reduce((sum, row) => {
    if (!row.voidedAt && !row.transferId && row.category !== "rental_revenue") sum[row.kind] += row.amountEUR;
    return sum;
  }, { income: 0, expense: 0 });
  return { rows: filtered.slice(0, limit), count: filtered.length, totals, search, setSearch, accountId, setAccountId, from, setFrom, to, setTo, includeVoided, setIncludeVoided, showMore: () => setLimit(value => value + 30) };
}

export function useContractorDebts() {
  return useQuery({ queryKey: ["projects", "contractor-debts"], queryFn: () => api.get<Projects.ContractorDebtDTO[]>("/api/contractor-debts") });
}
export function useTransportDebts(enabled=true) {
  const scope = useSessionScope();
  const { user, can } = useSession();
  const allowed = enabled && !!user && can("finance.view","finance.manage");
  const debt = useQuery({enabled:allowed,queryKey:["finance","transport-debts",...scope],queryFn:()=>api.get<Finance.TransportDebtDTO[]>("/api/finance/transport-debts"),retry:retryUnlessDenied,gcTime:0});
  return {...debt,data:allowed&&!debt.isError?debt.data:undefined};
}
export function useContractorsList() {
  return useQuery({ queryKey: ["equipment", "contractors"], queryFn: () => api.get<Equipment.ContractorDTO[]>("/api/equipment/contractors") });
}

export function useAccounts(enabled = true) {
  return useQuery({ enabled, queryKey: ["finance", "accounts"], queryFn: () => api.get<Finance.AccountDTO[]>("/api/finance/accounts") });
}

// People directory for resolving transaction authors — only when allowed.
export function usePeopleNames(enabled: boolean) {
  return useQuery({ enabled, queryKey: ["people"], queryFn: () => api.get<People.UserDTO[]>("/api/people") });
}

export function useFxRates() {
  return useQuery({ queryKey: ["finance", "fx"], queryFn: () => api.get<Finance.FxRateDTO[]>("/api/finance/fx") });
}

export function useTransactionCategories(enabled = true) {
  return useQuery({ enabled, queryKey: ["finance", "categories"], queryFn: () => api.get<Finance.TransactionCategoryDTO[]>("/api/finance/transaction-categories") });
}
export function useSaveTransactionCategory() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (input: { id?: string; name: string; kind: Finance.TxKind; active: boolean }) => input.id
    ? api.patch<Finance.TransactionCategoryDTO>(`/api/finance/transaction-categories/${input.id}`, { name: input.name, active: input.active })
    : api.post<Finance.TransactionCategoryDTO>("/api/finance/transaction-categories", { name: input.name, kind: input.kind }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["finance"] }); } });
}
export function useCreateTransfer() {
  const qc = useQueryClient();
  const attempt = useRef<{ fingerprint: string; requestKey: string } | null>(null);
  return useMutation({ mutationFn: (input: Omit<Finance.CreateTransferInput, "requestKey">) => {
    const fingerprint = JSON.stringify(input);
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, requestKey: crypto.randomUUID() };
    return api.post<Finance.TransactionDTO[]>("/api/finance/transfers", { ...input, requestKey: attempt.current.requestKey });
  }, onSuccess: () => { attempt.current = null; invalidate(qc); } });
}

export function useInvoiceCompanySettings() {
  return useQuery({
    queryKey: ["finance", "invoice-company"],
    queryFn: () => api.get<Finance.InvoiceCompanySettingsDTO>("/api/finance/invoice-company"),
  });
}

export function useSetInvoiceCompanySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Finance.InvoiceCompanySettingsDTO) => api.put<Finance.InvoiceCompanySettingsDTO>("/api/finance/invoice-company", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["finance", "invoice-company"] }),
  });
}

export function useInvoiceVersions(projectId: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!projectId,
    queryKey: ["projects", "invoice-versions", projectId],
    queryFn: () => api.get<Finance.InvoiceVersionDTO[]>(`/api/projects/${projectId}/invoice/versions`),
  });
}

export function useProjectEstimateLines(projectId: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!projectId,
    queryKey: ["projects", "estimate-lines", projectId],
    queryFn: () => api.get<Finance.ProjectEstimateLineDTO[]>(`/api/projects/${projectId}/estimate-lines`),
  });
}

export function useProjectEstimateSettings(projectId: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!projectId,
    queryKey: ["projects", "estimate-settings", projectId],
    queryFn: () => api.get<Finance.ProjectEstimateSettingsDTO>(`/api/projects/${projectId}/estimate-settings`),
  });
}

export function useSetProjectEstimateSettings(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Finance.SaveProjectEstimateSettingsInput) =>
      api.put<Finance.ProjectEstimateSettingsDTO>(`/api/projects/${projectId}/estimate-settings`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects", "estimate-settings", projectId] });
      qc.invalidateQueries({ queryKey: ["projects", "invoice", projectId] });
      qc.invalidateQueries({ queryKey: ["finance"] });
      qc.invalidateQueries({ queryKey: ["apex"] });
    },
  });
}

export function useReplaceProjectEstimateLines(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Finance.SaveProjectEstimateLineInput[] | { lines: Finance.SaveProjectEstimateLineInput[]; settings?: Finance.SaveProjectEstimateSettingsInput; expectedLines?: Finance.ExpectedEstimateLine[] }) =>
      api.put<Finance.ProjectEstimateLineDTO[]>(`/api/projects/${projectId}/estimate-lines`, Array.isArray(input) ? { lines: input } : input),
    meta: { successMessage: "Экономика проекта сохранена" },
    onSuccess: async (saved) => {
      qc.setQueryData(["projects", "estimate-lines", projectId], saved);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["projects", "estimate-settings", projectId] }),
        qc.invalidateQueries({ queryKey: ["projects", "estimate-lines", projectId] }),
        qc.invalidateQueries({ queryKey: ["projects", "invoice", projectId] }),
        qc.invalidateQueries({ queryKey: ["finance"] }),
        qc.invalidateQueries({ queryKey: ["apex"] }),
      ]);
    },
  });
}

export function useUpdateEstimateLineSchedule(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ lineId, ...input }: { lineId: string; zone?: string | null; dayKeys?: string[] | null; isShared?: boolean }) =>
      api.patch<Finance.ProjectEstimateLineDTO>(`/api/projects/${projectId}/estimate-lines/${lineId}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "estimate-lines", projectId] }),
  });
}

export function useCreateInvoiceVersion(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<Finance.CreateInvoiceVersionInput, "projectId">) =>
      api.post<Finance.InvoiceVersionDTO>(`/api/projects/${projectId}/invoice/versions`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "invoice-versions", projectId] }),
  });
}

export function useTransactions(projectId?: string, includeVoided = false, enabled = true) {
  const params = new URLSearchParams();
  if (projectId) params.set("projectId", projectId);
  if (includeVoided) params.set("includeVoided", "true");
  const suffix = params.size ? `?${params}` : "";
  return useQuery({ enabled, queryKey: ["finance", "transactions", projectId ?? null, includeVoided], queryFn: () => api.get<Finance.TransactionDTO[]>(`/api/finance/transactions${suffix}`) });
}

export function useDebts() {
  return useQuery({ queryKey: ["finance", "debts"], queryFn: () => api.get<Finance.ProjectFinanceDTO[]>("/api/billing/client-debts") });
}

export function useProjectsForFinance() {
  return useQuery({ queryKey: ["projects", "list"], queryFn: () => api.get<Projects.ProjectDTO[]>("/api/projects") });
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["bo"] });
  qc.invalidateQueries({ queryKey: ["bo2"] });
  qc.invalidateQueries({ queryKey: ["finance"] });
  qc.invalidateQueries({ queryKey: ["apex"] });
  qc.invalidateQueries({ queryKey: ["projects", "assignments"] });
  qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] });
  qc.invalidateQueries({ queryKey: ["projects", "contractor-debts"] });
  qc.invalidateQueries({ queryKey: ["projects", "invoice"] });
  qc.invalidateQueries({ queryKey: ["projects", "estimate-lines"] });
  qc.invalidateQueries({ queryKey: ["projects"] });
}

export function useCreateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; currency: Finance.AccountDTO["currency"] }) =>
      api.post("/api/finance/accounts", input),
    onSuccess: () => invalidate(qc),
  });
}

export function useUpdateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.patch<Finance.AccountDTO>(`/api/finance/accounts/${id}`, { name }),
    onSuccess: () => invalidate(qc),
  });
}

export function useAdjustAccountBalance() {
  const qc = useQueryClient();
  const attempt = useRef<{ fingerprint: string; requestKey: string } | null>(null);
  return useMutation({
    mutationFn: ({ accountId, ...input }: Finance.AdjustAccountBalanceInput) => {
      const fingerprint = JSON.stringify({ accountId, ...input });
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, requestKey: crypto.randomUUID() };
      return api.post<Finance.TransactionDTO>(`/api/finance/accounts/${accountId}/adjust`, { ...input, requestKey: input.requestKey ?? attempt.current.requestKey });
    },
    onSuccess: () => { attempt.current = null; invalidate(qc); },
  });
}

export function useSetFxRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { currency: Finance.FxRateDTO["currency"]; rateToEUR: number }) =>
      api.put("/api/finance/fx", input),
    onSuccess: () => invalidate(qc),
  });
}

export function useCreateTransaction() {
  const qc = useQueryClient();
  const attempt = useRef<{ fingerprint: string; requestKey: string } | null>(null);
  return useMutation({
    mutationFn: (input: Finance.CreateTransactionInput) => {
      const fingerprint = JSON.stringify(input);
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, requestKey: crypto.randomUUID() };
      return api.post("/api/finance/transactions", { ...input, requestKey: input.requestKey ?? attempt.current.requestKey });
    },
    onSuccess: () => { attempt.current = null; invalidate(qc); },
  });
}

export function useCreateBackdatedTransaction(){
  const qc=useQueryClient();
  const attempt=useRef<{fingerprint:string;requestKey:string}|null>(null);
  return useMutation({mutationFn:(input:Omit<Finance.BackdatedTransactionInput,"requestKey"|"createdByUserId">)=>{const fingerprint=JSON.stringify(input);if(attempt.current?.fingerprint!==fingerprint)attempt.current={fingerprint,requestKey:crypto.randomUUID()};return api.post<Finance.TransactionDTO>("/api/backoffice/finance/transactions/backdated",{...input,requestKey:attempt.current.requestKey});},onSuccess:()=>{attempt.current=null;invalidate(qc);}});
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Finance.UpdateTransactionInput | Finance.ProjectLinkInput }) => api.patch<Finance.TransactionDTO>(`/api/finance/transactions/${id}`, input),
    onSuccess: () => invalidate(qc),
  });
}

export function useVoidTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<Finance.TransactionDTO>(`/api/finance/transactions/${id}/void`, {}),
    onSuccess: () => invalidate(qc),
  });
}
