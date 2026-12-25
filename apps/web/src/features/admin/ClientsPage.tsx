import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { PlatformLive, PlatformSchool } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAsync } from "@/shared/hooks/use-async";
import { getLive, getSchools } from "../platform/platform-api.js";
import { count, hit, timeOf } from "./format.js";
import { Seen } from "./presence.js";
import { Blank, Btn, FilterDot, Find, Head, Load, NothingFound, Sk, usePaged, type FilterGroup, type Filters } from "./kit.js";
import { clientNote, hasTrouble, isPaid, isTutor } from "./platform-parts.js";

const PLAN: Record<string, (c: PlatformSchool) => boolean> = {
  paid: isPaid,
  auto: (c) => c.subscriptionStatus === "active",
  bad: hasTrouble,
  no: (c) => !c.billingPlan,
};

const LIVE_MS = 10_000;
const CLIENTS_MS = 60_000;

/** Идущие уроки и кто в сети: опрос, пока вкладка на виду. Сбой прошлые данные не стирает. */
function useLive(): PlatformLive | null {
  const [live, setLive] = useState<PlatformLive | null>(null);
  useEffect(() => {
    let alive = true;
    const ask = () => {
      if (document.hidden) return;
      getLive().then(
        (d) => alive && setLive(d),
        () => undefined,
      );
    };
    ask();
    const t = window.setInterval(ask, LIVE_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      alive = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
    };
  }, []);
  return live;
}

/** Сверху страницы: идущие уроки всех пространств и имена тех, кто в сети. */
function Now({ live }: { live: PlatformLive }) {
  const navigate = useNavigate();
  const open = (schoolId: string) => navigate(`/platform/clients/${schoolId}`);
  return (
    <>
      {live.lessons.length ? (
        <section className="now" aria-label="Сейчас идут уроки">
          <p>Сейчас идут уроки: {live.lessons.length}</p>
          <ul>
            {live.lessons.map((l) => (
              <li key={l.id}>
                <div>
                  <h2>{l.teachers.join(", ") || l.schoolName}</h2>
                  <span>
                    {[
                      // У репетитора пространство названо его же именем — не повторяем.
                      l.schoolName.startsWith("Личное пространство") ? null : l.schoolName,
                      l.title,
                      l.staff.length ? null : "учителя нет в комнате",
                      count(l.students, ["ученик", "ученика", "учеников"]),
                      `с ${timeOf(l.startedAt)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <div className="act">
                  <Btn kind="white" onClick={() => open(l.schoolId)}>
                    Открыть клиента
                  </Btn>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="who-on" aria-label="Кто в сети">
        <p className="lb">
          {live.online.length ? `Сейчас в сети: ${live.online.length}` : "Сейчас в сети никого"}
          {live.lessons.length ? "" : ", уроков нет"}
        </p>
        {live.online.length ? (
          <div className="chips">
            {live.online.map((u) => (
              <button key={u.id} type="button" className="c net" title={u.schoolName} onClick={() => open(u.schoolId)}>
                {u.fullName}
              </button>
            ))}
          </div>
        ) : null}
      </section>
    </>
  );
}

/** «Платформа → Клиенты»: указатель крупными именами. */
export function ClientsPage() {
  const q = useAsync(getSchools, []);
  const live = useLive();
  const { reload } = q;
  useEffect(() => {
    const t = window.setInterval(() => !document.hidden && reload(), CLIENTS_MS);
    return () => window.clearInterval(t);
  }, [reload]);
  useEffect(() => {
    document.title = "Клиенты — Матис";
  }, []);
  return (
    <Load
      q={q}
      error="Клиенты не загрузились"
      skeleton={
        <>
          <Head title="Клиенты" />
          {[44, 37, 30, 23, 44, 37, 30].map((w, i) => (
            <div key={i} style={{ padding: "20px 0" }}>
              <Sk w={`${w}%`} h={34} r={14} />
            </div>
          ))}
        </>
      }
    >
      {/* Служебное пространство «Матиса» — не клиент. */}
      {(all) => (
        <>
          {live ? <Now live={live} /> : null}
          <Index clients={all.filter((c) => c.kind !== "platform")} online={live?.online ?? []} />
        </>
      )}
    </Load>
  );
}

function Index({ clients, online }: { clients: PlatformSchool[]; online: PlatformLive["online"] }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [f, setF] = useState<Filters>({});
  const n = (p: (c: PlatformSchool) => boolean) => clients.filter(p).length;
  const onlineIn = new Map<string, number>();
  for (const u of online) for (const id of u.schoolIds) onlineIn.set(id, (onlineIn.get(id) ?? 0) + 1);
  const isOn = (c: PlatformSchool) => onlineIn.has(c.id);
  const recency = (c: PlatformSchool) => (c.lastSeenAt ? Date.parse(c.lastSeenAt) : 0);
  const groups = (): FilterGroup[] => [
    {
      key: "kind",
      label: "Кто",
      options: [
        ["", "Все", clients.length],
        ["org", "Школы", n((c) => !isTutor(c))],
        ["ind", "Репетиторы", n(isTutor)],
      ],
    },
    {
        key: "net",
        label: "Сеть",
        options: [
          ["", "Все"],
          ["on", "Сейчас в сети", n(isOn)],
          ["never", "Ещё не заходили", n((c) => !c.lastSeenAt)],
        ],
      },
    {
      key: "plan",
      label: "Тариф",
      options: [
        ["", "Любой"],
        ["paid", "Действует", n(isPaid)],
        ["auto", "С автопродлением", n(PLAN.auto!)],
        ["bad", "Проблема с оплатой", n(hasTrouble)],
        ["no", "Без тарифа", n(PLAN.no!)],
      ],
    },
    {
      key: "access",
      label: "Доступ",
      options: [
        ["", "Любой"],
        ["off", "Заблокированные", n((c) => Boolean(c.blockedAt))],
      ],
    },
  ];
  const found = clients
    .filter((c) => hit(text, c.name, c.slug) && (!f.kind || (f.kind === "ind") === isTutor(c)) && (!f.plan || PLAN[f.plan]?.(c)) && (!f.access || Boolean(c.blockedAt)) && (!f.net || (f.net === "on" ? isOn(c) : !c.lastSeenAt)))
    // Наверху те, у кого не прошла оплата (им нужна помощь), за ними — кто в сети и кто заходил недавно.
    .sort((a, b) => Number(hasTrouble(b)) - Number(hasTrouble(a)) || Number(isOn(b)) - Number(isOn(a)) || recency(b) - recency(a));
  const { shown, more } = usePaged(found, 15, `${text}|${JSON.stringify(f)}`);

  if (clients.length === 0) return <Blank title="Клиентов пока нет" second="появятся после регистрации" />;
  return (
    <>
      <Head title="Клиенты" soft={clients.length}>
        <Find value={text} onChange={setText} placeholder="Найти клиента" />
        <FilterDot groups={groups} value={f} onChange={setF} />
      </Head>
      {found.length === 0 ? (
        <NothingFound
          onReset={() => {
            setText("");
            setF({});
          }}
        />
      ) : (
        <ul className="idx">
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" className={cn(c.blockedAt && "off")} onClick={() => navigate(`/platform/clients/${c.id}`)}>
                <b>{c.name}</b>
                <span>{c.unverified ? "почта не подтверждена" : clientNote(c)}</span>
                <Seen online={isOn(c)} at={c.lastSeenAt} count={onlineIn.get(c.id)} />
                <ArrowRight className="i" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {more}
    </>
  );
}
