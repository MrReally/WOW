import { inviteCancellationReasonLabel } from "../../lib/labels.ts";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Equipment, People, Projects } from "@sever/contracts";
import { ActionIcon, Card, Button, SectionHead, Field, Input, Select, Textarea, Loading, EmptyState, Chip, Sheet, WSGlyph } from "../../ui-kit/index.ts";
import { useSession } from "../../app/session.ts";
import { api } from "../../lib/api.ts";
import { personMatches } from "../../lib/search.ts";
import { getToken } from "../../lib/api.ts";
import { dateRange, dateTime } from "../../lib/labels.ts";
import { useArchiveUser, useBotInfo, useCreateUser, useDeleteUserPermanently, usePeople, useResetPassword, useRoles, useUnlinkTelegram, useUpdateUser } from "../settings/hooks.ts";
import { useProjectsForFinance } from "../finance/hooks.ts";
import { personName } from "../../lib/people.ts";
import { configuredDate } from "../../lib/dateFormat.ts";
import { ConfiguredDateInput } from "../../app/ConfiguredDateTimeInput.tsx";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

const actionLabel: Record<Equipment.JournalAction, string> = { stock_corrected: "Сверка остатка",
  created: "Создано",
  reserved: "Бронь",
  issued: "Выдача",
  returned: "Возврат",
  return_incomplete: "Некомплект",
  return_reversed: "Отмена возврата",
  replacement_detached: "Заменён на проекте (в ремонте)", sent_to_repair: "В ремонт",
  back_from_repair: "Из ремонта",
  sent_to_contractor: "Подрядчику",
  back_from_contractor: "От подрядчика",
  marked_lost: "Утеря",
  transferred: "Перемещение",
  installed: "Инсталляция",
  uninstalled: "Снятие с площадки",
  status_changed: "Статус",
};

const fileToDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

function fullName(draft: People.UpdateUserInput): string {
  const parts = [draft.firstName, draft.lastName, draft.patronymic].map((p) => p?.trim()).filter(Boolean);
  return parts.join(" ") || draft.displayName?.trim() || "";
}

function displayImageUrl(value: string | null | undefined): string | null {
  if (!value || value.startsWith("telegram-file:")) return null;
  return value;
}

function isTelegramLinked(telegramId: string | null): boolean {
  return !!telegramId && /^\d+$/.test(telegramId);
}
function telegramFieldValue(telegramUsername: string | null): string {
  if (!telegramUsername) return "";
  return telegramUsername.startsWith("@") ? telegramUsername : `@${telegramUsername}`;
}
function contactLine(person: People.UserDTO): string {
  if (person.email) return person.email;
  if (person.telegramUsername) return telegramFieldValue(person.telegramUsername);
  return "без контакта";
}

export type CrewTab = "people" | "applications" | "deleted";

function CrewTabIcon({ type }: { type: CrewTab }) {
  if (type === "applications") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7 3.5h10A2.5 2.5 0 0 1 19.5 6v12a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 18V6A2.5 2.5 0 0 1 7 3.5Z" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M8 8h8M8 12h8M8 16h5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "deleted") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 7h14M10 11v6M14 11v6M9 7l.7-2h4.6L15 7M7 7l1 13h8l1-13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8.5 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM15.5 12.5a3 3 0 1 0 0-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M3.5 20a5 5 0 0 1 10 0M14.5 18.5a4.5 4.5 0 0 1 6 1.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CrewApplicationCard({
  application,
  roleId,
  roles,
  isAccepting,
  isRejecting,
  onRoleChange,
  onAccept,
  onReject,
}: {
  application: People.CrewApplicationDTO;
  roleId: string;
  roles: People.RoleDTO[];
  isAccepting: boolean;
  isRejecting: boolean;
  onRoleChange: (roleId: string) => void;
  onAccept: () => void;
  onReject: () => void;
}) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    const token = getToken();
    if (!token) return;
    void fetch(`${API_BASE}/api/crew-applications/${application.id}/photo`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!alive || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setPhotoUrl(objectUrl);
      })
      .catch(() => {
        if (alive) setPhotoUrl(null);
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [application.id]);

  const full = [application.firstName, application.lastName, application.patronymic].filter(Boolean).join(" ");

  return (
    <Card>
      <div className="row row--between" style={{ alignItems: "flex-start" }}>
        <div className="row" style={{ minWidth: 0 }}>
          {photoUrl ? (
            <img src={photoUrl} alt="" className="crew-photo crew-photo--large" />
          ) : (
            <span className="crew-photo crew-photo--large crew-photo--empty">{application.nickname.slice(0, 2).toUpperCase()}</span>
          )}
          <div style={{ minWidth: 0 }}>
            <p className="card__title" style={{ fontSize: "var(--fs-lg)" }}>{application.nickname}</p>
            <p className="card__subtitle">{full}</p>
          </div>
        </div>
        <Chip label="анкета" tone="warn" />
      </div>

      <div className="crew-dossier">
        <div className="crew-dossier__item">
          <span>Email</span>
          <b>{application.email}</b>
        </div>
        <div className="crew-dossier__item">
          <span>Дата рождения</span>
          <b>{application.birthDate ? configuredDate(application.birthDate) : "—"}</b>
        </div>
        <div className="crew-dossier__item">
          <span>Telegram</span>
          <b>{application.telegramUsername ? `@${application.telegramUsername}` : application.telegramId}</b>
        </div>
        <div className="crew-dossier__item">
          <span>Источник</span>
          <b>{application.source}</b>
        </div>
      </div>

      <div className="crew-text-block">
        <span>Языки</span>
        <p>{application.languages}</p>
      </div>
      <div className="crew-text-block">
        <span>О себе</span>
        <p>{application.about}</p>
      </div>

      <div className="row" style={{ marginTop: 12, alignItems: "flex-end" }}>
        <Field label="Роль">
          <Select
            value={roleId}
            onChange={(e) => onRoleChange(e.target.value)}
            options={[
              { value: "", label: "Выбрать" },
              ...roles.filter((role) => !role.isOwner).map((role) => ({ value: role.id, label: role.name })),
            ]}
          />
        </Field>
        <Button disabled={!roleId || isAccepting} onClick={onAccept}>✓</Button>
        <Button variant="ghost" disabled={isRejecting} onClick={onReject}>×</Button>
      </div>
    </Card>
  );
}

export function CrewPage({ initialTab = "people" }: { initialTab?: CrewTab } = {}) {
  const { can, isOwner } = useSession();
  const qc = useQueryClient();
  const canReviewApplications = can("people.applications.review", "people.manage");
  const canManagePeople = can("people.manage");
  const canManageRoles = can("roles.manage");
  const people = usePeople();
  const deletedPeople = usePeople("deleted", canManagePeople);
  const roles = useRoles();
  const botInfo = useBotInfo();
  const projects = useProjectsForFinance();
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const resetPassword = useResetPassword();
  const archiveUser = useArchiveUser();
  const unlinkTelegram = useUnlinkTelegram();
  const deleteUserPermanently = useDeleteUserPermanently();
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<People.UpdateUserInput>({});
  const [newPerson, setNewPerson] = useState({ name: "", email: "", telegram: "", phone: "", roleId: "" });
  const [isAddingPerson, setIsAddingPerson] = useState(false);
  const [copiedTelegramLinkFor, setCopiedTelegramLinkFor] = useState<string | null>(null);
  const [revealedPassword, setRevealedPassword] = useState<{ who: string; pw: string } | null>(null);
  const [historyMode, setHistoryMode] = useState<"projects" | "actions">("projects");
  const [applicationRoleIds, setApplicationRoleIds] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<CrewTab>(initialTab);
  const [crewQuery, setCrewQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");

  const list = people.data ?? [];
  const applications = useQuery({
    enabled: canReviewApplications,
    queryKey: ["crew-applications", "pending"],
    queryFn: () => api.get<People.CrewApplicationDTO[]>("/api/crew-applications?status=pending"),
  });
  const acceptApplication = useMutation({
    mutationFn: ({ id, roleId }: { id: string; roleId: string }) => api.post<People.CreatedUserDTO>(`/api/crew-applications/${id}/accept`, { roleId }),
    meta: { successMessage: "Человек добавлен" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crew-applications"] });
      qc.invalidateQueries({ queryKey: ["people"] });
    },
  });
  const rejectApplication = useMutation({
    mutationFn: (id: string) => api.post<People.CrewApplicationDTO>(`/api/crew-applications/${id}/reject`, {}),
    meta: { successMessage: "Анкета отклонена" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crew-applications"] }),
  });
  const selected = list.find((u) => u.id === selectedId) ?? null;
  const roleNames = [...new Set(list.map((person) => person.roleName).filter(Boolean))] as string[];
  const filteredPeople = list.filter((person) => {
    const query = crewQuery.trim().toLowerCase();
    const matchesRole = roleFilter === "all" || person.roleName === roleFilter;
    const matchesQuery = personMatches(person, query);
    return matchesRole && matchesQuery;
  });
  const actionHistory = useQuery({
    enabled: !!selected,
    queryKey: ["people", selected?.id, "equipment-journal"],
    queryFn: () => api.get<Equipment.JournalEntryDTO[]>(`/api/people/${selected!.id}/equipment-journal`),
  });
  const units = useQuery({ queryKey: ["equipment", "units"], queryFn: () => api.get<Equipment.EquipmentUnitDTO[]>("/api/equipment/units") });
  const models = useQuery({ queryKey: ["equipment", "models"], queryFn: () => api.get<Equipment.EquipmentModelDTO[]>("/api/equipment/models") });
  const warehouses = useQuery({ queryKey: ["equipment", "warehouses"], queryFn: () => api.get<Equipment.WarehouseDTO[]>("/api/equipment/warehouses") });

  useEffect(() => {
    if (!selected) return;
    setDraft({
      displayName: selected.displayName,
      firstName: selected.firstName,
      lastName: selected.lastName,
      patronymic: selected.patronymic,
      nickname: selected.nickname,
      phone: selected.phone,
      email: selected.email,
      telegramUsername: telegramFieldValue(selected.telegramUsername),
      roleId: selected.roleId ?? undefined,
      hourlyRateEUR: selected.hourlyRateEUR,
      documentNumber: selected.documentNumber,
      documentPhotoUrl: selected.documentPhotoUrl,
      languages: selected.languages,
      about: selected.about,
      source: selected.source,
      photoUrl: selected.photoUrl,
      usePhotoAsAvatar: selected.usePhotoAsAvatar,
      birthDate: selected.birthDate,
      drivingLicenseCategories: selected.drivingLicenseCategories,
    });
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const assignmentQueries = useQueries({
    queries: can("projects.view")
      ? (projects.data ?? []).map((p) => ({
          queryKey: ["projects", "assignments", p.id],
          queryFn: () => api.get<Projects.AssignmentDTO[]>(`/api/projects/${p.id}/assignments`),
          enabled: !!selected,
        }))
      : [],
  });

  const history = useMemo(() => {
    if (!selected) return [];
    return (projects.data ?? [])
      .flatMap((project, index) =>
        (assignmentQueries[index]?.data ?? [])
          .filter((a) => a.userId === selected.id)
          .map((assignment) => ({ project, assignment }))
      )
      .sort((a, b) => (b.project.startsAt ? Date.parse(b.project.startsAt) : 0) - (a.project.startsAt ? Date.parse(a.project.startsAt) : 0));
  }, [assignmentQueries, projects.data, selected]);

  if (people.isLoading || roles.isLoading) return <Loading />;

  const save = () => {
    if (!selected) return;
    const name = fullName(draft);
    updateUser.mutate({
      id: selected.id,
      input: {
        ...draft,
        roleId: canManageRoles ? draft.roleId : undefined,
        displayName: name || selected.displayName,
        firstName: draft.firstName || null,
        lastName: draft.lastName || null,
        patronymic: draft.patronymic || null,
        nickname: draft.nickname || null,
        phone: draft.phone || null,
        email: draft.email || null,
        telegramId: selected.telegramId,
        telegramUsername: draft.telegramUsername?.trim() || null,
        hourlyRateEUR: draft.hourlyRateEUR == null || Number.isNaN(Number(draft.hourlyRateEUR)) ? null : Number(draft.hourlyRateEUR),
        documentNumber: draft.documentNumber || null,
        documentPhotoUrl: draft.documentPhotoUrl || null,
        languages: draft.languages || null,
        about: draft.about || null,
        source: draft.source || null,
        photoUrl: draft.photoUrl || null,
        usePhotoAsAvatar: !!draft.usePhotoAsAvatar,
        birthDate: draft.birthDate || null,
        drivingLicenseCategories: draft.drivingLicenseCategories ?? [],
      },
    });
  };
  const attach = async (field: "photoUrl" | "documentPhotoUrl", file: File | undefined) => {
    if (!file) return;
    const url = await fileToDataUrl(file);
    setDraft((d) => ({ ...d, [field]: url }));
  };
  const avatarSrc = displayImageUrl(draft.usePhotoAsAvatar ? draft.photoUrl : null);
  const pendingApplications = applications.data ?? [];
  const deletedList = deletedPeople.data ?? [];
  const roleOptions = (roles.data ?? []).map((role) => ({ value: role.id, label: role.name }));
  const newRoleId = newPerson.roleId || roleOptions.find((role) => role.label !== "Владелец")?.value || roleOptions[0]?.value || "";
  const currentTab =
    activeTab === "applications" && !canReviewApplications ? "people" :
    activeTab === "deleted" && !canManagePeople ? "people" :
    canReviewApplications || canManagePeople ? activeTab : "people";

  return (
    <div className={`stack ${(canReviewApplications || canManagePeople) ? "page-with-tabbar" : ""}`}>
      <div className="design-tabs crew-tabs" role="tablist">{([{id:"people",label:"Работники",count:list.length},{id:"applications",label:"Анкеты",count:pendingApplications.length,hidden:!canReviewApplications},{id:"deleted",label:"Удалённые",count:deletedList.length,hidden:!canManagePeople}] as const).filter(item=>!("hidden" in item&&item.hidden)).map(item=><button key={item.id} className={currentTab===item.id?"is-active":""} onClick={()=>{setActiveTab(item.id);setSelectedId("");}} aria-label={item.label}>{item.id === "people" ? <WSGlyph type="person" size={20} /> : item.id === "applications" ? <ActionIcon name="send" /> : <ActionIcon name="delete" />}<span className="workspace-tab-label" aria-hidden="true">{item.label}</span>{item.count?<span className={`workspace-tab-count ${item.id==="applications"?"is-alert":""}`}>{item.count}</span>:null}</button>)}</div>
      {currentTab === "applications" ? (
        <>
          <SectionHead label="Анкеты" meta={`${pendingApplications.length}`} />
          {applications.isLoading ? (
            <Loading />
          ) : pendingApplications.length === 0 ? (
            <EmptyState title="Новых анкет нет" />
          ) : (
            <div className="stack">
              {pendingApplications.map((application) => {
                const roleId = applicationRoleIds[application.id] ?? "";
                return (
                  <CrewApplicationCard
                    key={application.id}
                    application={application}
                    roleId={roleId}
                    roles={roles.data ?? []}
                    isAccepting={acceptApplication.isPending}
                    isRejecting={rejectApplication.isPending}
                    onRoleChange={(next) => setApplicationRoleIds((prev) => ({ ...prev, [application.id]: next }))}
                    onAccept={() => acceptApplication.mutate({ id: application.id, roleId })}
                    onReject={() => rejectApplication.mutate(application.id)}
                  />
                );
              })}
            </div>
          )}
        </>
      ) : currentTab === "deleted" ? (
        <>
          <SectionHead label="Удалённые" meta={`${deletedList.length}`} />
          {deletedPeople.isLoading ? (
            <Loading />
          ) : deletedList.length === 0 ? (
            <EmptyState title="Удалённых нет" />
          ) : (
            <div className="stack">
              {deletedList.map((person) => (
                <Card key={person.id}>
                  <div className="row row--between" style={{ alignItems: "flex-start" }}>
                    <div className="row" style={{ minWidth: 0 }}>
                      {displayImageUrl(person.photoUrl) ? (
                        <img src={displayImageUrl(person.photoUrl)!} alt="" className="crew-photo" />
                      ) : (
                        <span className="crew-photo crew-photo--empty">{personName(person).slice(0, 2).toUpperCase()}</span>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <p className="card__title" style={{ fontSize: "var(--fs-lg)" }}>{personName(person)}</p>
                        <p className="card__subtitle">{contactLine(person)}</p>
                      </div>
                    </div>
                    <Chip label="удалён" tone="neutral" />
                  </div>
                  <div className="row" style={{ marginTop: 12 }}>
                    {isTelegramLinked(person.telegramId) && (
                      <Button
                        variant="secondary"
                        disabled={unlinkTelegram.isPending}
                        onClick={() => confirm(`Отвязать Telegram от «${personName(person)}»? Ник Telegram тоже будет очищен.`) && unlinkTelegram.mutate(person.id)}
                      >
                        Отвязать Telegram
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      disabled={updateUser.isPending}
                      onClick={() => updateUser.mutate({ id: person.id, input: { active: true } })}
                    >
                      ↩
                    </Button>
                    {isOwner && (
                      <Button
                        variant="danger"
                        disabled={deleteUserPermanently.isPending}
                        onClick={() => confirm(`Удалить «${personName(person)}» окончательно? Это действие нельзя отменить.`) && deleteUserPermanently.mutate(person.id)}
                      >
                        ×
                      </Button>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
      {canManagePeople && (
        <>
          {revealedPassword && (
            <Card style={{ borderColor: "var(--accent)" }}>
              <div className="row row--between">
                <div style={{ minWidth: 0 }}>
                  <p className="card__title">Временный пароль</p>
                  <p className="card__subtitle">{revealedPassword.who}</p>
                </div>
                <Button variant="ghost" onClick={() => setRevealedPassword(null)}>×</Button>
              </div>
              <div className="t-mono" style={{ fontSize: 22, fontWeight: 700, color: "var(--accent)", marginTop: 8, letterSpacing: "0.04em" }}>
                {revealedPassword.pw}
              </div>
            </Card>
          )}
          <Button variant="secondary" onClick={() => setIsAddingPerson(true)}>Добавить человека</Button>
          <Sheet open={isAddingPerson} onClose={() => { setIsAddingPerson(false); setNewPerson({ name: "", email: "", telegram: "", phone: "", roleId: "" }); }} title="Новый человек">
              <Field label="Имя">
                <Input value={newPerson.name} onChange={(e) => setNewPerson((p) => ({ ...p, name: e.target.value }))} placeholder="Имя Фамилия" />
              </Field>
              <div className="row">
                <Field label="Email">
                  <Input type="email" value={newPerson.email} onChange={(e) => setNewPerson((p) => ({ ...p, email: e.target.value }))} placeholder="name@company.com" />
                </Field>
                <Field label="Telegram">
                  <Input value={newPerson.telegram} onChange={(e) => setNewPerson((p) => ({ ...p, telegram: e.target.value }))} placeholder="@username" />
                </Field>
              </div>
              <Field label="Телефон">
                <Input type="tel" value={newPerson.phone} onChange={(e) => setNewPerson((p) => ({ ...p, phone: e.target.value }))} />
              </Field>
              <Field label="Роль">
                <Select value={newRoleId} onChange={(e) => setNewPerson((p) => ({ ...p, roleId: e.target.value }))} options={roleOptions} />
              </Field>
              <Button
                block
                disabled={!newPerson.name || (!newPerson.email && !newPerson.telegram) || !newRoleId || createUser.isPending}
                onClick={() =>
                  createUser.mutate(
                    { displayName: newPerson.name, roleId: newRoleId, email: newPerson.email || null, telegramUsername: newPerson.telegram || null, phone: newPerson.phone || null } as People.CreateUserInput,
                    {
                      onSuccess: (res) => {
                        setNewPerson({ name: "", email: "", telegram: "", phone: "", roleId: "" });
                        setIsAddingPerson(false);
                        setSelectedId(res.user.id);
                        if (res.temporaryPassword) setRevealedPassword({ who: personName(res.user), pw: res.temporaryPassword });
                      },
                    }
                  )
                }
              >
                Создать
              </Button>
          </Sheet>
        </>
      )}
      {!selected && <>
        <Input value={crewQuery} onChange={event=>setCrewQuery(event.target.value)} placeholder="Имя, роль, Telegram" />
        <div className="crew-role-filters"><button className={`supply-filter-chip ${roleFilter==="all"?"is-active":""}`} onClick={()=>setRoleFilter("all")}>Все</button>{roleNames.map(role=><button key={role} className={`supply-filter-chip ${roleFilter===role?"is-active":""}`} onClick={()=>setRoleFilter(role)}>{role}</button>)}</div>
        <Card className="directory-list">{filteredPeople.length?filteredPeople.map(person=><button className="directory-row" key={person.id} onClick={()=>setSelectedId(person.id)}>{displayImageUrl(person.photoUrl)?<img src={displayImageUrl(person.photoUrl)!} alt="" className="crew-photo"/>:<span className="crew-photo crew-photo--empty">{personName(person).split(/\s+/).map(part=>part[0]).join("").slice(0,2).toUpperCase()}</span>}<span><strong>{personName(person)}</strong><small>{person.roleName}{person.hourlyRateEUR!=null?` · ${person.hourlyRateEUR} €/ч`:""}{person.telegramUsername?` · ${telegramFieldValue(person.telegramUsername)}`:""}</small></span><i>›</i></button>):<EmptyState title="Никого не найдено"/>}</Card>
      </>}
      {selected && (
        <>
      <button className="detail-back" onClick={()=>setSelectedId("")}>‹ Crew</button>
      <div className="row" style={{ gap: 8, overflowX: "auto", paddingBottom: 2 }}>
        {list.map((person) => (
          <button
            key={person.id}
            className={`chip ${selected.id === person.id ? "chip--accent chip--solid" : "chip--neutral"}`}
            style={{ border: "none", cursor: "pointer" }}
            onClick={() => setSelectedId(person.id)}
          >
            {personName(person)}
          </button>
        ))}
      </div>

      <Card>
        <div className="row row--between" style={{ alignItems: "flex-start" }}>
          <div className="row" style={{ minWidth: 0 }}>
            {displayImageUrl(draft.photoUrl) ? (
              <img src={avatarSrc || displayImageUrl(draft.photoUrl)!} alt="" className="crew-photo" />
            ) : (
              <span className="crew-photo crew-photo--empty">{personName(selected).slice(0, 2).toUpperCase()}</span>
            )}
            <div style={{ minWidth: 0 }}>
              <p className="card__title" style={{ fontSize: "var(--fs-lg)" }}>{personName(selected)}</p>
              <p className="card__subtitle">{selected.roleName}{selected.hourlyRateEUR != null ? ` · ${selected.hourlyRateEUR} €` : ""}</p>
            </div>
          </div>
          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            {!selected.active && <Chip label="выкл" tone="neutral" />}
            {canManagePeople && (
              <>
                {selected.email && (
                  <Button
                    variant="ghost"
                    disabled={resetPassword.isPending}
                    onClick={() => resetPassword.mutate(selected.id, { onSuccess: (r) => setRevealedPassword({ who: personName(selected), pw: r.temporaryPassword }) })}
                  >
                    ↻
                  </Button>
                )}
                <Button
                  variant="ghost"
                  disabled={archiveUser.isPending}
                  onClick={() => confirm(`Переместить «${personName(selected)}» в удалённые?`) && archiveUser.mutate(selected.id, { onSuccess: () => setSelectedId("") })}
                >
                  ×
                </Button>
              </>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <SectionHead label="Досье" />
        <div className="row">
          <Field label="Имя">
            <Input value={draft.firstName ?? ""} onChange={(e) => setDraft((d) => ({ ...d, firstName: e.target.value }))} />
          </Field>
          <Field label="Фамилия">
            <Input value={draft.lastName ?? ""} onChange={(e) => setDraft((d) => ({ ...d, lastName: e.target.value }))} />
          </Field>
        </div>
        <div className="row">
          <Field label="Отчество">
            <Input value={draft.patronymic ?? ""} onChange={(e) => setDraft((d) => ({ ...d, patronymic: e.target.value }))} />
          </Field>
          <Field label="Ник">
            <Input value={draft.nickname ?? ""} onChange={(e) => setDraft((d) => ({ ...d, nickname: e.target.value }))} placeholder="для таймингов" />
          </Field>
        </div>
        <div className="row">
          <Field label="Email">
            <Input type="email" value={draft.email ?? ""} onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))} />
          </Field>
          <Field label="Telegram">
            <Input value={draft.telegramUsername ?? ""} onChange={(e) => setDraft((d) => ({ ...d, telegramUsername: e.target.value }))} placeholder="@username" />
          </Field>
        </div>
        <Field label="Телефон">
          <Input type="tel" value={draft.phone ?? ""} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} />
        </Field>
        {canManagePeople && (
          <div className="row row--between">
            <div>
              <Chip label={isTelegramLinked(selected.telegramId) ? "Telegram привязан" : "Telegram не привязан"} tone={isTelegramLinked(selected.telegramId) ? "ok" : "neutral"} />
              <p className="card__subtitle" style={{ marginTop: 6 }}>
                {isTelegramLinked(selected.telegramId)
                  ? "Уведомления и вход через Telegram активны."
                  : "Скопируйте персональную ссылку и отправьте её участнику. @username можно сохранить как контакт."}
              </p>
            </div>
            <div className="row">
              {isTelegramLinked(selected.telegramId) ? (
                <Button
                  variant="secondary"
                  disabled={unlinkTelegram.isPending}
                  onClick={() => confirm(`Отвязать Telegram от «${personName(selected)}»? Ник Telegram тоже будет очищен.`) && unlinkTelegram.mutate(selected.id, {
                    onSuccess: () => setDraft((current) => ({ ...current, telegramUsername: null })),
                  })}
                >
                  Отвязать Telegram
                </Button>
              ) : botInfo.data?.username ? (
                <Button
                  variant="secondary"
                  onClick={async () => {
                    if (!navigator.clipboard) return;
                    await navigator.clipboard.writeText(`https://t.me/${botInfo.data.username}?start=${selected.id}`);
                    setCopiedTelegramLinkFor(selected.id);
                  }}
                >
                  {copiedTelegramLinkFor === selected.id ? "Ссылка скопирована" : "Скопировать ссылку привязки"}
                </Button>
              ) : null}
            </div>
          </div>
        )}
        <div className="row">
          <Field label="Дата рождения">
            <ConfiguredDateInput value={draft.birthDate ?? ""} onChange={(birthDate) => setDraft((d) => ({ ...d, birthDate }))} />
          </Field>
          <Field label="Ставка, €">
            <Input type="number" value={draft.hourlyRateEUR ?? ""} onChange={(e) => setDraft((d) => ({ ...d, hourlyRateEUR: e.target.value ? Number(e.target.value) : null }))} />
          </Field>
        </div>
        {canManageRoles && (
          <Field label="Должность">
            <Select value={draft.roleId ?? ""} onChange={(e) => setDraft((d) => ({ ...d, roleId: e.target.value }))} options={roleOptions} />
          </Field>
        )}
        <Field label="Документ">
          <Input value={draft.documentNumber ?? ""} onChange={(e) => setDraft((d) => ({ ...d, documentNumber: e.target.value }))} />
        </Field>
        <Field label="Категории водительских прав">
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            {["A", "B", "BE", "C", "CE", "D", "DE"].map((category) => {
              const selectedCategory = (draft.drivingLicenseCategories ?? []).includes(category);
              return <button type="button" key={category} className={`chip ${selectedCategory ? "chip--accent chip--solid" : "chip--neutral"}`} onClick={() => setDraft((current) => ({ ...current, drivingLicenseCategories: selectedCategory ? (current.drivingLicenseCategories ?? []).filter((item) => item !== category) : [...(current.drivingLicenseCategories ?? []), category] }))}>{category}</button>;
            })}
          </div>
        </Field>
        <div className="crew-attach">
          <div style={{ minWidth: 0 }}>
            <p className="card__title">Фото документа</p>
            <p className="card__subtitle">{draft.documentPhotoUrl ? "Файл приложен" : "Фото или скриншот"}</p>
          </div>
          {draft.documentPhotoUrl && <img src={draft.documentPhotoUrl} alt="" className="crew-attach__thumb" />}
          <label className="btn btn--secondary" style={{ height: 38, padding: "0 12px" }}>
            +
            <input type="file" accept="image/*" hidden onChange={(e) => attach("documentPhotoUrl", e.target.files?.[0])} />
          </label>
        </div>
        <Field label="Языки">
          <Textarea value={draft.languages ?? ""} onChange={(e) => setDraft((d) => ({ ...d, languages: e.target.value }))} placeholder="RU C2, EN B2, SR A2" />
        </Field>
        <Field label="О себе">
          <Textarea value={draft.about ?? ""} onChange={(e) => setDraft((d) => ({ ...d, about: e.target.value }))} />
        </Field>
        <Field label="Источник">
          <Input value={draft.source ?? ""} onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value }))} />
        </Field>
        <div className="crew-attach">
          <div style={{ minWidth: 0 }}>
            <p className="card__title">Фото человека</p>
            <p className="card__subtitle">{draft.photoUrl ? "Файл приложен" : "Для досье или аватарки"}</p>
          </div>
          {displayImageUrl(draft.photoUrl) && <img src={displayImageUrl(draft.photoUrl)!} alt="" className="crew-attach__thumb" />}
          <label className="btn btn--secondary" style={{ height: 38, padding: "0 12px" }}>
            +
            <input type="file" accept="image/*" hidden onChange={(e) => attach("photoUrl", e.target.files?.[0])} />
          </label>
        </div>
        <label className="row row--between" style={{ padding: "4px 0 12px", cursor: "pointer" }}>
          <span style={{ color: "var(--text)" }}>Использовать как аватарку</span>
          <input
            type="checkbox"
            className="toggle-switch"
            checked={!!draft.usePhotoAsAvatar}
            disabled={!draft.photoUrl}
            onChange={(e) => setDraft((d) => ({ ...d, usePhotoAsAvatar: e.target.checked }))}
          />
        </label>
        <Button block disabled={updateUser.isPending || !fullName(draft)} onClick={save}>Сохранить</Button>
      </Card>

      <SectionHead label="История" meta={historyMode === "projects" ? `${history.length}` : `${actionHistory.data?.length ?? 0}`} />
      <div className="row" style={{ gap: 8 }}>
        <button className={`chip ${historyMode === "projects" ? "chip--accent chip--solid" : "chip--neutral"}`} style={{ border: "none", cursor: "pointer" }} onClick={() => setHistoryMode("projects")}>
          Проекты
        </button>
        <button className={`chip ${historyMode === "actions" ? "chip--accent chip--solid" : "chip--neutral"}`} style={{ border: "none", cursor: "pointer" }} onClick={() => setHistoryMode("actions")}>
          Действия
        </button>
      </div>
      {historyMode === "projects" ? (
        projects.isLoading || assignmentQueries.some((q) => q.isLoading) ? (
          <Loading />
        ) : history.length === 0 ? (
          <EmptyState title="Назначений нет" />
        ) : (
          <div className="stack">
            {history.map(({ project, assignment }) => (
              <Card key={assignment.id}>
                <div className="row row--between">
                  <div style={{ minWidth: 0 }}>
                    <p className="card__title">{project.name}</p>
                    <p className="card__subtitle">{dateRange(project.startsAt, project.endsAt)}</p>
                  </div>
                  <Chip label={assignment.status} tone={assignment.status === "declined" ? "warn" : assignment.status === "cancelled" ? "neutral" : "ok"} />
                </div>
                <p className="card__subtitle" style={{ marginTop: 6 }}>
                  {assignment.roleNote || "роль не указана"}{assignment.rateEUR != null ? ` · ${assignment.rateEUR} €` : ""}
                  {assignment.cancellationReason && ` · ${inviteCancellationReasonLabel[assignment.cancellationReason]}`}
                </p>
              </Card>
            ))}
          </div>
        )
      ) : actionHistory.isLoading || units.isLoading || models.isLoading || warehouses.isLoading ? (
        <Loading />
      ) : (actionHistory.data ?? []).length === 0 ? (
        <EmptyState title="Действий нет" />
      ) : (
        <div className="stack">
          {(actionHistory.data ?? []).map((entry) => {
            const unit = entry.unitId ? (units.data ?? []).find((u) => u.id === entry.unitId) : null;
            const model = entry.modelId ? (models.data ?? []).find((m) => m.id === entry.modelId) : unit ? (models.data ?? []).find((m) => m.id === unit.modelId) : null;
            const project = entry.projectId ? (projects.data ?? []).find((p) => p.id === entry.projectId) : null;
            const fromWh = entry.fromWarehouseId ? (warehouses.data ?? []).find((w) => w.id === entry.fromWarehouseId)?.name : null;
            const toWh = entry.toWarehouseId || entry.warehouseId ? (warehouses.data ?? []).find((w) => w.id === (entry.toWarehouseId ?? entry.warehouseId))?.name : null;
            const target = unit?.assetTag || model?.name || "—";
            const route = fromWh || toWh ? `${fromWh ? `${fromWh} → ` : ""}${toWh ?? "—"}` : null;
            return (
              <Card key={entry.id}>
                <div className="row row--between">
                  <p className="card__title">{actionLabel[entry.action] ?? entry.action}</p>
                  <span className="card__subtitle">{dateTime(entry.at)}</span>
                </div>
                <p className="card__subtitle" style={{ marginTop: 6 }}>
                  {[target, project?.name, route, entry.qty ? `${entry.qty} шт.` : null].filter(Boolean).join(" · ")}
                </p>
                {entry.note && <p className="card__subtitle">{entry.note}</p>}
              </Card>
            );
          })}
        </div>
      )}
        </>
      )}
        </>
      )}
    </div>
  );
}
