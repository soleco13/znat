import { useEffect, useRef, useState } from "react";
import { Check, Mail, Plus, Send, UserMinus, X } from "lucide-react";
import type { CreateInviteResponse, InviteSummary, Role, UpdateUserRequest, UserResponse } from "@school/shared";

import { apiFetch } from "@/shared/api-client";
import { useAuthStore } from "@/shared/auth-store";
import { useAsync } from "@/shared/hooks/use-async";
import { notify } from "@/shared/ui/notify";
import { createInvite, listInvites, resendInvite, revokeInvite } from "../invites/invites-api.js";
import { dateOf, hit, lastSeen, ROLE, rolesText, seenText, twoLines } from "./format.js";
import { Btn, CloseBtn, Confirm, Dlg, DlgBtn, Field, Find, Head, LinkBox, Load, Menu, More, NothingFound, openDlg, Sk, useCloseDlg, usePaged, type MenuEntry } from "./kit.js";

const listMembers = () => apiFetch<{ items: UserResponse[]; total: number }>("/users?pageSize=200").then((r) => r.items);
const patchMember = (id: string, body: UpdateUserRequest) => apiFetch<UserResponse>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(body) });

const rolesOf = (u: UserResponse): Role[] => (u.roles.length ? u.roles : [u.role]);

type InviteState = "active" | "revoked" | "expired" | "accepted" | "full";
const INVITE_STATE: Record<InviteState, string> = { active: "ждёт ответа", accepted: "принято", full: "все места заняты", expired: "срок вышел", revoked: "отозвано" };

function inviteState(i: InviteSummary): InviteState {
  if (i.revokedAt) return "revoked";
  if (i.maxUses != null && i.useCount >= i.maxUses) return i.email ? "accepted" : "full";
  if (i.expiresAt && new Date(i.expiresAt).getTime() < Date.now()) return "expired";
  return "active";
}

/** «Учитель, пришли 2 из 10, до 14 января». */
function inviteNote(i: InviteSummary): string {
  const used = i.email ? null : i.maxUses == null ? `пришли ${i.useCount}` : `пришли ${i.useCount} из ${i.maxUses}`;
  const sent = i.email && !i.sentAt ? "письмо не ушло" : null;
  return [ROLE[i.role], used, sent, i.expiresAt ? `до ${dateOf(i.expiresAt)}` : null].filter(Boolean).join(", ");
}

const inviteTo = (i: InviteSummary) => i.email ?? "Ссылка для всех";

export function TeamPage() {
  const team = useAsync(() => Promise.all([listMembers(), listInvites()]).then(([people, inv]) => ({ people, invites: inv.items })), []);
  const [q, setQ] = useState("");
  useEffect(() => {
    document.title = "Команда — Матис";
  }, []);
  const reload = team.reload;

  return (
    <Load
      q={team}
      error="Команда не загрузилась"
      skeleton={
        <>
          <Head title="Команда" />
          <div className="wall">
            {Array.from({ length: 8 }, (_, i) => (
              <Sk key={i} w="100%" h={204} />
            ))}
          </div>
        </>
      }
    >
      {({ people, invites }) => <Team people={people} invites={invites} q={q} setQ={setQ} reload={reload} />}
    </Load>
  );
}

function Team({ people, invites, q, setQ, reload }: { people: UserResponse[]; invites: InviteSummary[]; q: string; setQ: (v: string) => void; reload: () => void }) {
  const inTeam = people.filter((p) => p.isActive);
  const out = people.filter((p) => !p.isActive);
  const waiting = invites.filter((i) => inviteState(i) === "active" && hit(q, inviteTo(i)));
  const past = invites.filter((i) => inviteState(i) !== "active");
  const found = inTeam.filter((p) => hit(q, p.fullName, p.email));
  const { shown, more } = usePaged(found, 23, q);
  const admins = inTeam.filter((p) => rolesOf(p).includes("admin")).length;

  const resend = (i: InviteSummary): MenuEntry => ({
    label: "Отправить ещё раз",
    icon: Send,
    action: {
      act: () => resendInvite(i.id),
      busy: "Отправляем",
      error: "Письмо не ушло. Повторите",
      then: () => {
        reload();
        notify.success("Приглашение ушло", { text: i.email });
      },
    },
  });

  return (
    <>
      <Head title="Команда">
        {inTeam.length > 6 ? <Find value={q} onChange={setQ} placeholder="Имя или почта" /> : null}
        {out.length || past.length ? (
          <Menu
            label="Ещё"
            items={[
              out.length > 0 && { label: "Исключённые", icon: UserMinus, onSelect: () => openDlg(<Excluded people={out} onChanged={reload} />) },
              past.length > 0 && { label: "Прошлые приглашения", icon: Mail, onSelect: () => openDlg(<PastInvites invites={past} onChanged={reload} />) },
            ]}
          />
        ) : null}
      </Head>
      {found.length === 0 && waiting.length === 0 ? (
        <NothingFound onReset={() => setQ("")} />
      ) : (
        <>
          <div className="wall">
            {shown.map((p, i) => {
              const [first, rest] = twoLines(p.fullName);
              return (
                <button
                  key={p.id}
                  type="button"
                  className="p"
                  style={{ animationDelay: `${Math.min(i, 12) * 0.03}s` }}
                  onClick={() => openDlg(<Person person={p} lastAdmin={admins < 2 && rolesOf(p).includes("admin")} onChanged={reload} />)}
                >
                  <b>
                    {first}
                    {rest ? <i>{rest}</i> : null}
                  </b>
                  <span>{rolesText(rolesOf(p))}</span>
                </button>
              );
            })}
            {q ? null : (
              <button type="button" className="p add" onClick={() => openDlg(<Invite onChanged={reload} />)}>
                <b>Пригласить</b>
                <span className="ar">
                  <Plus className="i" aria-hidden />
                </span>
              </button>
            )}
          </div>
          {more}
          {waiting.length ? (
            <section className="wt">
              <p>Ждём ответа</p>
              {waiting.map((i) => (
                <div className="li" key={i.id}>
                  <div>
                    <span className="w">{inviteTo(i)}</span>
                    <span className="s m">{inviteNote(i)}</span>
                  </div>
                  <Menu
                    label={`Ещё: ${inviteTo(i)}`}
                    className="t"
                    items={[
                      i.email ? resend(i) : null,
                      {
                        label: "Отозвать",
                        icon: X,
                        onSelect: () =>
                          openDlg(
                            <Confirm
                              title="Отозвать?"
                              second={inviteTo(i)}
                              text="По этому приглашению больше не войти."
                              yes="Отозвать"
                              action={{
                                act: () => revokeInvite(i.id),
                                busy: "Отзываем…",
                                then: () => {
                                  reload();
                                  notify.success("Приглашение отозвано");
                                },
                              }}
                            />,
                          ),
                      },
                    ]}
                  />
                </div>
              ))}
            </section>
          ) : null}
        </>
      )}
    </>
  );
}

function RolePick({ value, many, onToggle }: { value: Role[]; many?: boolean; onToggle: (r: Role) => void }) {
  return (
    <div className="grp" style={{ gap: 8 }} role={many ? "group" : "radiogroup"} aria-label="Роль">
      {(["teacher", "methodist", "admin"] as const).map((r) => (
        <button key={r} type="button" className="opt" role={many ? "checkbox" : "radio"} aria-checked={value.includes(r)} onClick={() => onToggle(r)}>
          <span>{ROLE[r]}</span>
          <Check className="i" aria-hidden />
        </button>
      ))}
    </div>
  );
}

function Person({ person: p, lastAdmin, onChanged }: { person: UserResponse; lastAdmin: boolean; onChanged: () => void }) {
  const me = useAuthStore((s) => s.user?.id) === p.id;
  const [roles, setRoles] = useState<Role[]>(rolesOf(p));
  const same = [...roles].sort().join() === [...rolesOf(p)].sort().join();
  // Администратор — отдельная роль; учитель и методист совмещаются.
  const toggle = (r: Role) =>
    setRoles(r === "admin" ? (roles.includes(r) ? ["teacher"] : ["admin"]) : roles.includes(r) ? roles.filter((x) => x !== r) : [...roles.filter((x) => x !== "admin"), r]);
  return (
    <Dlg
      title={p.fullName}
      sub={
        <>
          {p.email}
          <br />
          {me ? "Это вы" : `Был в сети: ${seenText(lastSeen(p))}`}
        </>
      }
      foot={
        lastAdmin ? null : (
          <>
            <DlgBtn
              disabled={same || roles.length === 0}
              action={{
                act: () => patchMember(p.id, { roles }),
                done: "Сохранено",
                then: () => {
                  onChanged();
                  notify.success("Роль изменена", { text: p.fullName });
                },
              }}
            >
              Сохранить
            </DlgBtn>
            {me ? null : <ExcludeBtn person={p} onChanged={onChanged} />}
          </>
        )
      }
    >
      {lastAdmin ? <p className="m">Единственный администратор. Чтобы сменить роль, назначьте второго.</p> : <RolePick many value={roles} onToggle={toggle} />}
    </Dlg>
  );
}

function ExcludeBtn({ person: p, onChanged }: { person: UserResponse; onChanged: () => void }) {
  const close = useCloseDlg();
  const back = () =>
    void patchMember(p.id, { isActive: true }).then(
      () => {
        onChanged();
        notify.success("Снова в команде", { text: p.fullName });
      },
      (e: unknown) => notify.error("Не удалось вернуть", { text: e instanceof Error ? e.message : undefined }),
    );
  return (
    <Btn
      kind="ghost"
      onClick={() =>
        openDlg(
          <Confirm
            title="Исключить?"
            second={p.fullName}
            text="Войти сюда больше не получится. Записи и материалы останутся."
            yes="Исключить"
            action={{
              act: () => patchMember(p.id, { isActive: false }),
              busy: "Исключаем…",
              then: () => {
                close();
                onChanged();
                notify.success("Доступ закрыт", { text: p.fullName, actions: [{ label: "Вернуть", onClick: back }] });
              },
            }}
          />,
        )
      }
    >
      Исключить
    </Btn>
  );
}

function Excluded({ people, onChanged }: { people: UserResponse[]; onChanged: () => void }) {
  return (
    <Dlg title="Исключённые">
      <div>
        {people.map((p) => (
          <div className="li" key={p.id}>
            <div>
              <span className="w">{p.fullName}</span>
              <span className="s m">{p.email}</span>
            </div>
            <DlgBtn
              kind="soft"
              action={{
                act: () => patchMember(p.id, { isActive: true }),
                busy: "Возвращаем…",
                then: () => {
                  onChanged();
                  notify.success("Снова в команде", { text: p.fullName });
                },
              }}
            >
              Вернуть
            </DlgBtn>
          </div>
        ))}
      </div>
    </Dlg>
  );
}

function PastInvites({ invites, onChanged }: { invites: InviteSummary[]; onChanged: () => void }) {
  return (
    <Dlg title="Прошлые приглашения">
      <div>
        {invites.map((i) => (
          <div className="li" key={i.id}>
            <div>
              <span className="w">{inviteTo(i)}</span>
              <span className="s m">
                {INVITE_STATE[inviteState(i)]}, {dateOf(i.createdAt)}
              </span>
            </div>
            {i.email && inviteState(i) === "expired" ? (
              <DlgBtn
                kind="soft"
                action={{
                  act: () => resendInvite(i.id),
                  busy: "Отправляем…",
                  done: "Отправлено",
                  error: "Письмо не ушло. Повторите",
                  then: () => {
                    onChanged();
                    notify.success("Приглашение ушло", { text: i.email });
                  },
                }}
              >
                Отправить снова
              </DlgBtn>
            ) : null}
          </div>
        ))}
      </div>
    </Dlg>
  );
}

const between = (v: string, max: number) => !v || (/^\d+$/.test(v) && +v >= 1 && +v <= max);

function Invite({ onChanged }: { onChanged: () => void }) {
  const [by, setBy] = useState<"mail" | "link">("mail");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("teacher");
  const [uses, setUses] = useState("");
  const [days, setDays] = useState("30");
  const [open, setOpen] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const made = useRef<CreateInviteResponse | null>(null);
  const mail = by === "mail";

  return (
    <Dlg
      title="Пригласить"
      second={mail ? undefined : "по ссылке"}
      foot={
        <>
          <DlgBtn
            key={by}
            action={{
              act: async () => {
                const to = email.trim();
                if (mail) {
                  const err = /^\S+@\S+\.\S+$/.test(to) ? null : to ? "Проверьте почту" : "Впишите почту";
                  setBad(err);
                  if (err) {
                    document.getElementById("inv-mail")?.focus();
                    return false;
                  }
                  made.current = await createInvite({ role, email: to });
                } else {
                  if (!between(uses, 1000) || !between(days, 365)) {
                    setOpen(true);
                    setBad("limits");
                    return false;
                  }
                  made.current = await createInvite({ role, maxUses: uses ? Number(uses) : undefined, expiresInDays: days ? Number(days) : undefined });
                }
                return true;
              },
              busy: mail ? "Отправляем…" : "Создаём…",
              done: "",
              then: () => {
                onChanged();
                const i = made.current;
                if (!i) return;
                if (!mail)
                  openDlg(
                    <Dlg title="Ссылка готова" sub="Скопируйте сейчас, второй раз она не покажется.">
                      <LinkBox url={i.url} />
                    </Dlg>,
                  );
                else if (i.emailed) notify.success("Приглашение ушло", { text: email.trim() });
                else
                  openDlg(
                    <Dlg title="Письмо не ушло" sub="Приглашение создано. Отправьте человеку ссылку сами или повторите письмо позже." foot={<CloseBtn>Понятно</CloseBtn>}>
                      <LinkBox url={i.url} />
                    </Dlg>,
                  );
              },
            }}
          >
            {mail ? "Отправить" : "Создать ссылку"}
          </DlgBtn>
          <Btn
            kind="ghost"
            onClick={() => {
              setBy(mail ? "link" : "mail");
              setBad(null);
            }}
          >
            {mail ? "По ссылке" : "По почте"}
          </Btn>
        </>
      }
    >
      {mail ? (
        <Field
          id="inv-mail"
          label="Почта"
          type="email"
          value={email}
          autoFocus
          placeholder="name@example.ru"
          error={bad}
          onChange={(e) => {
            setEmail(e.target.value);
            setBad(null);
          }}
        />
      ) : null}
      <RolePick value={[role]} onToggle={setRole} />
      {mail ? null : (
        <More label="Ограничения" open={open} onToggle={setOpen}>
          <div className="two">
            <Field id="inv-n" label="Человек" type="number" inputMode="numeric" value={uses} placeholder="Без лимита" error={bad && !between(uses, 1000) ? "От 1 до 1000" : null} onChange={(e) => setUses(e.target.value)} />
            <Field id="inv-d" label="Дней" type="number" inputMode="numeric" value={days} placeholder="Без срока" error={bad && !between(days, 365) ? "От 1 до 365" : null} onChange={(e) => setDays(e.target.value)} />
          </div>
        </More>
      )}
    </Dlg>
  );
}
