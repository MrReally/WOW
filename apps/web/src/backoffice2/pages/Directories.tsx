import { useState } from "react";
import { useI18n } from "../../app/i18n.tsx";
import { useProjectVenues, usePeople } from "../../features/projects/hooks.ts";
import { useContractors } from "../../features/contractors/hooks.ts";
import "./documents.css";

type Row = { id: string; name: string; detail: string | null };
type Key = Parameters<ReturnType<typeof useI18n>["t"]>[0];
function DirectoryList({ title, detailLabel, rows, loading, error, retry }: { title: Key; detailLabel: Key; rows: Row[]; loading: boolean; error: boolean; retry: () => void }) {
  const { t } = useI18n();
  const [id, setId] = useState<string | null>(null);
  const current = rows.find(row => row.id === id);
  if (loading) return <p>{t("bo2.loading")}…</p>;
  if (error) return <p>{t("bo2.requestFailed")} <button type="button" onClick={retry}>{t("bo2.retry")}</button></p>;
  return <section className="bo2-documents"><h1>{t(title)}</h1><table><thead><tr><th>{t("bo2.name")}</th><th>{t(detailLabel)}</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><button type="button" onClick={() => setId(row.id)}>{row.name}</button></td><td>{row.detail ?? "—"}</td></tr>)}</tbody></table>{!rows.length && <p>{t("bo2.nothingFound")}</p>}{current && <aside><h2>{current.name}</h2><p>{current.detail ?? "—"}</p></aside>}</section>;
}
export function VenuesDirectory() {
  const q = useProjectVenues();
  return <DirectoryList title="bo2.venues" detailLabel="bo2.address" rows={(q.data ?? []).filter(row => row.isVenue).map(row => ({ id: row.id, name: row.name, detail: row.address }))} loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} />;
}
export function ContractorsDirectory() {
  const q = useContractors();
  return <DirectoryList title="bo2.contractors" detailLabel="bo2.contacts" rows={(q.data ?? []).map(row => ({ id: row.id, name: row.name, detail: row.contacts }))} loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} />;
}
export function PeopleDirectory() {
  const q = usePeople();
  return <DirectoryList title="bo2.people" detailLabel="bo2.role" rows={(q.data ?? []).filter(row => !row.isSystem).map(row => ({ id: row.id, name: row.displayName, detail: row.roleName }))} loading={q.isLoading} error={q.isError} retry={() => void q.refetch()} />;
}
