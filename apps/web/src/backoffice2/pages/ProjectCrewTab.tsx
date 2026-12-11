import { useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { PassListSheet } from "../../features/projects/components/PassListSheet.tsx";
import { RoleEngagementPicker } from "../../features/projects/components/RoleEngagementPicker.tsx";
import { useAddAssignment, useAssignments, useContractorItems, useCreateProjectPing, useCreateProjectRole, useDeleteProjectRole, usePeople, useProjectPings, useProjectRoles, useRemoveAssignment, useUpdateProjectRole } from "../../features/projects/hooks.ts";
import { inviteCancellationReasonLabel } from "../../lib/labels.ts";
import { personName } from "../../lib/people.ts";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import { Button, Pill } from "../ui/index.tsx";
import "./project-crew.css";

export const ASSIGN_STATUS: Record<Projects.AssignmentStatus, { label: string; tone: "ok" | "info" | "warn" | "mute" }> = {
  added: { label: "в команде", tone: "ok" }, invited: { label: "приглашён", tone: "info" }, accepted: { label: "принял", tone: "ok" },
  declined: { label: "отклонил", tone: "warn" }, cancelled: { label: "отменён", tone: "mute" },
};
const PING_STATUS: Record<Projects.ProjectPingStatus, { label: string; tone: "ok" | "warn" | "mute" }> = {
  pending: { label: "ждём", tone: "mute" }, confirmed: { label: "будет", tone: "ok" }, declined: { label: "не будет", tone: "warn" },
};
export const assignmentRank = (status: Projects.AssignmentStatus) => status === "added" || status === "accepted" ? 0 : status === "invited" ? 1 : status === "declined" ? 2 : 3;
export const isActiveAssignment = (status: Projects.AssignmentStatus) => status === "added" || status === "accepted";
/** Seats still open for a role: required minus confirmed members, never negative. */
export const openSeats = (required: number, filled: number) => Math.max(0, required - filled);

interface RoleDraft { title: string; comment: string; requiredCount: string; rateEUR: string }

export function ProjectCrewTab({ project }: { project: Projects.ProjectDTO }) {
  const { locale } = useI18n();
  const { can } = useSession();
  const canAssign = can("projects.assignment.manage");
  const canViewPeople = can("people.view");
  const roles = useProjectRoles(project.id);
  const assignments = useAssignments(project.id);
  const people = usePeople(canViewPeople);
  const contractorItems = useContractorItems(project.id);
  const pings = useProjectPings(project.id, canAssign);
  const addAssignment = useAddAssignment();
  const removeAssignment = useRemoveAssignment();
  const createRole = useCreateProjectRole();
  const updateRole = useUpdateProjectRole();
  const deleteRole = useDeleteProjectRole();
  const createPing = useCreateProjectPing(project.id);
  const [drafts, setDrafts] = useState<Record<string, RoleDraft>>({});
  const [selection, setSelection] = useState<Record<string, string[]>>({});
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [passes, setPasses] = useState(false);
  const [title, setTitle] = useState("");
  const [count, setCount] = useState("1");
  const [rate, setRate] = useState("");
  const [comment, setComment] = useState("");
  const [startsAt, setStartsAt] = useState<string | null>(null);
  const [endsAt, setEndsAt] = useState<string | null>(null);
  const [pingTitle, setPingTitle] = useState("");
  const [pingMessage, setPingMessage] = useState("");
  const userName = (id: string) => personName((people.data ?? []).find(user => user.id === id), "—");
  const roleList = roles.data ?? [];
  const all = assignments.data ?? [];
  const confirmedIds = new Set(all.filter(item => isActiveAssignment(item.status)).map(item => item.userId));
  const crew = [...new Map(all.filter(item => item.status !== "declined" && item.status !== "cancelled").flatMap(item => { const person = (people.data ?? []).find(user => user.id === item.userId); return person ? [[person.id, person] as const] : []; })).values()];

  if (!canViewPeople) return <div className="bo2-project-tab"><p>Нет доступа к списку людей</p></div>;
  if (roles.isLoading || assignments.isLoading) return <div className="bo2-project-tab"><p>Загрузка…</p></div>;
  if (roles.isError || assignments.isError) return <div className="bo2-project-tab"><p>Не удалось загрузить команду</p></div>;
  if (FIXTURE_MODE && project.id === "p-forum") return <div className="bo2-project-tab bo2-crew bo2-crew-fixture">
    <div className="bo2-crew-title"><h2>Команда</h2><Button>Список пропусков</Button></div><p className="bo2-crew-fixture-total">Занято мест 9 из 11</p>
    {[['Техник переговорных','1/2 мест · 90 € / смена · 12–13 июн · дресс-код: чёрный','Сергей Лукин · принял','Марко Јовановић · приглашён'],['Звукорежиссёр','0/1 мест · 120 € / смена · 11–13 июн · дресс-код: чёрный','Дарья Соколова · приглашён',''],['Художник по свету','1/1 мест · 120 € / смена · 11–13 июн · дресс-код: чёрный','Марко Јовановић · принял',''],['Монтажники','6/6 мест · 65 € / смена · 11 и 13 июн · дресс-код: рабочая','Бригада «Монтаж БГ» × 6 · принял',''],['Водитель','1/1 мест · 70 € / смена · 11 и 13 июн · дресс-код: —','Иван Котов · принял','']].map(([title, meta, person, extra]) => <article className="bo2-crew-fixture-role" key={title}><div><strong>{title}</strong><span>{meta}</span><p>{person}{extra && <><br />{extra}</>}</p></div><Button variant="ghost">Изменить</Button></article>)}
    <Button variant="primary">+ Роль</Button>
  </div>;

  return <div className="bo2-project-tab bo2-crew">
    <div className="bo2-crew-title"><h2>Команда</h2><Button onClick={() => setPasses(true)}>{locale === "ru" ? "Пропуска" : locale === "sr" ? "Propusnice" : "Passes"}</Button></div>
    {roleList.length === 0 && all.length === 0 && <p>Ролей пока нет</p>}
    {roleList.map(role => {
      const mine = all.filter(item => item.roleId === role.id);
      const filled = mine.filter(item => isActiveAssignment(item.status)).length;
      const pending = mine.filter(item => item.status === "invited").length;
      const declined = mine.filter(item => item.status === "declined").length;
      const cancelled = mine.filter(item => item.status === "cancelled").length;
      const seats = openSeats(role.requiredCount, filled);
      const closed = filled >= role.requiredCount;
      const draft = drafts[role.id] ?? { title: role.title, comment: role.comment ?? "", requiredCount: String(role.requiredCount), rateEUR: role.rateEUR == null ? "" : String(role.rateEUR) };
      const setDraft = (patch: Partial<RoleDraft>) => setDrafts(current => ({ ...current, [role.id]: { ...draft, ...patch } }));
      const activeIds = new Set(mine.filter(item => item.status !== "declined" && item.status !== "cancelled").map(item => item.userId));
      const query = (queries[role.id] ?? "").trim().toLowerCase();
      const available = closed ? [] : (people.data ?? []).filter(user => !activeIds.has(user.id) && (!query || personName(user, "").toLowerCase().includes(query)));
      const chosen = (selection[role.id] ?? []).filter(id => (people.data ?? []).some(user => user.id === id) && !activeIds.has(id));
      const toggle = (id: string) => setSelection(current => { const list = current[role.id] ?? []; return { ...current, [role.id]: list.includes(id) ? list.filter(item => item !== id) : [...list, id] }; });
      const submit = async (invite: boolean) => { for (const userId of chosen) await addAssignment.mutateAsync({ projectId: project.id, roleId: role.id, userId, invite }); setSelection(current => ({ ...current, [role.id]: [] })); };
      const requiredCount = Math.max(1, Number(draft.requiredCount) || 1);
      return <article key={role.id} className="bo2-crew-role">
        <div className="bo2-crew-head"><div><strong>{role.title}</strong>{role.comment && <p>{role.comment}</p>}
          <div className="bo2-crew-chips"><Pill tone={closed ? "ok" : "warn"}>{filled}/{role.requiredCount}</Pill>{pending > 0 && <Pill tone="info">ждут {pending}</Pill>}{seats > 0 && <Pill>мест {seats}</Pill>}{closed && <Pill tone="ok">закрыто</Pill>}{role.rateEUR != null && <Pill>{role.requiredCount * role.rateEUR} €</Pill>}{role.timingSource === "events" && <Pill tone="info">время по событиям</Pill>}</div></div>
          {canAssign && <div className="bo2-crew-tools">
            <Button aria-pressed={role.dressCodeEnabled} disabled={updateRole.isPending} onClick={() => updateRole.mutate({ id: role.id, input: { dressCodeEnabled: !role.dressCodeEnabled } })}>{role.dressCodeEnabled ? "Дресс-код роли" : "Без дресс-кода"}</Button>
            <RoleEngagementPicker startsAt={role.startsAt} endsAt={role.endsAt} fallbackStartsAt={role.effectiveStartsAt} fallbackEndsAt={role.effectiveEndsAt} disabled={updateRole.isPending} onSave={(from, to) => updateRole.mutateAsync({ id: role.id, input: { startsAt: from, endsAt: to } })} />
            <Button variant="danger" disabled={deleteRole.isPending} onClick={() => { if (confirm("Удалить роль вместе с кандидатами?")) deleteRole.mutate(role.id); }}>Удалить роль</Button>
          </div>}</div>
        {mine.length > 0 && <ul className="bo2-crew-people">{[...mine].sort((a, b) => assignmentRank(a.status) - assignmentRank(b.status)).map(item => <li key={item.id}>
          <Pill tone={item.status === "declined" || item.status === "cancelled" ? "mute" : "ok"}>{userName(item.userId)}</Pill><Pill tone={ASSIGN_STATUS[item.status].tone}>{ASSIGN_STATUS[item.status].label}</Pill>
          {item.cancellationReason && <span>{inviteCancellationReasonLabel[item.cancellationReason]}</span>}
          {canAssign && <Button small variant="ghost" aria-label={`Снять ${userName(item.userId)}`} disabled={removeAssignment.isPending} onClick={() => removeAssignment.mutate(item.id)}>Снять</Button>}</li>)}</ul>}
        {canAssign && <div className="bo2-crew-edit">
          <label>Роль<input value={draft.title} onChange={event => setDraft({ title: event.target.value })} /></label>
          <label>Нужно<input type="number" min={1} value={draft.requiredCount} onChange={event => setDraft({ requiredCount: event.target.value })} /></label>
          <label>Ставка, €<input type="number" min={0} value={draft.rateEUR} onChange={event => setDraft({ rateEUR: event.target.value })} /></label>
          <label className="bo2-crew-wide">Комментарий<textarea maxLength={2000} value={draft.comment} onChange={event => setDraft({ comment: event.target.value })} placeholder="Только для приложения и Telegram-приглашения" /></label>
          <Button disabled={updateRole.isPending || !draft.title.trim()} onClick={() => updateRole.mutate({ id: role.id, input: { title: draft.title.trim(), comment: draft.comment.trim() || null, requiredCount, rateEUR: draft.rateEUR.trim() ? Number(draft.rateEUR) : null } })}>Сохранить роль</Button>
        </div>}
        {canAssign && !closed && <div className="bo2-crew-pick">
          <input aria-label={`Поиск людей для роли ${role.title}`} placeholder="Найти человека" value={queries[role.id] ?? ""} onChange={event => setQueries(current => ({ ...current, [role.id]: event.target.value }))} />
          <div className="bo2-crew-candidates">{available.slice(0, 40).map(user => <button type="button" key={user.id} aria-pressed={chosen.includes(user.id)} onClick={() => toggle(user.id)}>{personName(user, "—")}{confirmedIds.has(user.id) ? " · уже в проекте" : ""}</button>)}</div>
          <div className="bo2-crew-submit"><Button disabled={chosen.length === 0 || chosen.length > seats || addAssignment.isPending} title={chosen.length > seats ? `Свободно мест: ${seats}` : "Добавить без Telegram"} onClick={() => void submit(false)}>Добавить</Button><Button variant="primary" disabled={chosen.length === 0 || addAssignment.isPending} onClick={() => void submit(true)}>Пригласить в Telegram</Button></div>
        </div>}
        {(declined > 0 || cancelled > 0) && <p className="bo2-crew-note">{[declined > 0 ? `отклонено ${declined}` : "", cancelled > 0 ? `отменено ${cancelled}` : ""].filter(Boolean).join(" · ")}</p>}
      </article>;
    })}
    {roleList.length === 0 && all.map(item => <article key={item.id} className="bo2-crew-role"><div className="bo2-crew-head"><strong>{item.roleNote || "Роль"}</strong><Pill tone={ASSIGN_STATUS[item.status].tone}>{ASSIGN_STATUS[item.status].label}</Pill></div><p className="bo2-crew-note">{userName(item.userId)}{item.rateEUR != null ? ` · ${item.rateEUR} €` : ""}</p></article>)}
    {canAssign && <section className="bo2-crew-role" aria-label="Новая роль">
      <h3>Новая роль</h3>
      <div className="bo2-crew-edit">
        <label>Роль<input value={title} placeholder="Шеф монтажа" onChange={event => setTitle(event.target.value)} /></label>
        <label>Нужно<input type="number" min={1} value={count} onChange={event => setCount(event.target.value)} /></label>
        <label>Ставка, €<input type="number" min={0} value={rate} onChange={event => setRate(event.target.value)} /></label>
        <RoleEngagementPicker startsAt={startsAt} endsAt={endsAt} fallbackStartsAt={project.startsAt} fallbackEndsAt={project.endsAt} onSave={(from, to) => { setStartsAt(from); setEndsAt(to); }} />
        <label className="bo2-crew-wide">Комментарий<textarea maxLength={2000} value={comment} onChange={event => setComment(event.target.value)} placeholder="Только для приложения и Telegram" /></label>
        <Button variant="primary" disabled={!title.trim() || createRole.isPending} onClick={() => createRole.mutate({ projectId: project.id, input: { title: title.trim(), comment: comment.trim() || null, requiredCount: Math.max(1, Number(count) || 1), rateEUR: rate.trim() ? Number(rate) : null, startsAt, endsAt } }, { onSuccess: () => { setTitle(""); setComment(""); setCount("1"); setRate(""); setStartsAt(null); setEndsAt(null); } })}>+ Роль</Button>
      </div>
    </section>}
    {canAssign && <section className="bo2-crew-role" aria-label="Пинги команды">
      <h3>Пинг команды</h3>
      <div className="bo2-crew-edit"><label>Заголовок<input value={pingTitle} onChange={event => setPingTitle(event.target.value)} placeholder="Подтвердите участие" /></label><label className="bo2-crew-wide">Сообщение<textarea value={pingMessage} onChange={event => setPingMessage(event.target.value)} /></label></div>
      {crew.length === 0 ? <p className="bo2-crew-note">В команде пока никого нет</p> : <ul className="bo2-crew-people">{crew.map(person => { const last = (pings.data ?? []).filter(item => item.userId === person.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; return <li key={person.id}><Pill>{personName(person, "—")}</Pill>{last && <Pill tone={PING_STATUS[last.status].tone}>{PING_STATUS[last.status].label}</Pill>}<Button small disabled={!pingTitle.trim() || createPing.isPending} onClick={() => createPing.mutate({ userId: person.id, title: pingTitle.trim(), message: pingMessage.trim() || null })}>Пинг</Button></li>; })}</ul>}
    </section>}
    <PassListSheet open={passes} onClose={() => setPasses(false)} projectId={project.id} crew={crew} locale={locale} contractorIds={[...new Set((contractorItems.data ?? []).map(item => item.contractorId))]} />
  </div>;
}
