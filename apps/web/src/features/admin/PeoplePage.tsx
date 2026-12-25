import { useEffect, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import type { PlatformUser } from "@school/shared";

import { useAsync } from "@/shared/hooks/use-async";
import { getUsers } from "../platform/platform-api.js";
import { Btn, FilterDot, openDlg, Sk, usePaged, type FilterGroup, type Filters } from "./kit.js";
import { PersonDlg } from "./platform-parts.js";
import { lastSeen } from "./format.js";
import { Seen } from "./presence.js";

const GROUPS: FilterGroup[] = [
  {
    key: "role",
    label: "Роль",
    options: [
      ["", "Любая"],
      ["admin", "Администраторы"],
      ["teacher", "Учителя"],
      ["methodist", "Методисты"],
    ],
  },
  {
    key: "state",
    label: "Доступ",
    options: [
      ["", "Любой"],
      ["unverified", "Почта не подтверждена"],
      ["blocked", "Заблокированные"],
    ],
  },
];
const RECENT = 20;
const REFRESH_MS = 30_000;

/** «Платформа → Люди»: сначала вопрос, под ним — недавно заходившие. Ищет сервер, по всей базе. */
export function PeoplePage() {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [f, setF] = useState<Filters>({});
  const [all, setAll] = useState(false);
  useEffect(() => {
    document.title = "Люди — Матис";
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const recent = !q && !f.role && !f.state && !all;
  const key = `${q}|${f.role ?? ""}|${f.state ?? ""}|${recent}`;
  const list = useAsync(async () => ({ key, recent, items: await getUsers({ q, role: f.role, state: f.state, limit: recent ? RECENT : 500 }) }), [key]);
  const d = list.data;
  const { reload } = list;
  useEffect(() => {
    const t = window.setInterval(() => !document.hidden && reload(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [reload]);
  // Пока ищем, прошлый список остаётся на месте и бледнеет.
  const stale = text.trim() !== q || d?.key !== key;

  return (
    <div className="ask">
      <label htmlFor="people-q">Кого найти?</label>
      <div className="q">
        <Search className="i" aria-hidden />
        <input id="people-q" type="search" value={text} placeholder="Имя или почта" autoComplete="off" onChange={(e) => setText(e.target.value)} />
        {stale && d ? (
          <span className="d" style={{ background: "transparent" }} role="status" aria-label="Ищем">
            <span className="sp" />
          </span>
        ) : (
          <FilterDot groups={() => GROUPS} value={f} onChange={setF} className="in" />
        )}
      </div>
      <div className="res" aria-busy={stale} style={{ opacity: d && stale ? 0.5 : 1, transition: "opacity .2s" }}>
        {list.error && !list.loading && !list.refreshing ? (
          <div className="grp" style={{ alignItems: "flex-start" }}>
            <p className="m" role="alert">
              Люди не загрузились
            </p>
            <Btn kind="card" onClick={list.reload}>
              Повторить
            </Btn>
          </div>
        ) : d ? (
          <Results items={d.items} recent={d.recent} listKey={d.key} onChanged={list.reload} />
        ) : (
          <div style={{ display: "grid", gap: 16 }} role="status">
            <span className="sr">Загружаем</span>
            {Array.from({ length: RECENT }, (_, i) => (
              <Sk key={i} w="100%" h={56} r={20} />
            ))}
          </div>
        )}
      </div>
      {recent && d && d.items.length === RECENT ? (
        <button type="button" className="txt" style={{ marginTop: 20, alignSelf: "flex-start" }} onClick={() => setAll(true)}>
          Показать всех
        </button>
      ) : null}
    </div>
  );
}

function Results({ items, recent, listKey, onChanged }: { items: PlatformUser[]; recent: boolean; listKey: string; onChanged: () => void }) {
  const { shown, more } = usePaged(items, 20, listKey);
  if (items.length === 0) return <p className="m">Никого не нашлось</p>;
  return (
    <>
      {recent ? (
        <p className="lb" style={{ marginBottom: 8 }}>
          Недавно заходили
        </p>
      ) : null}
      {shown.map((u) => (
        <button key={u.id} type="button" className="li" onClick={() => openDlg(<PersonDlg u={u} onChanged={onChanged} />)}>
          <div>
            <span className="w">{u.fullName}</span>
            <span className="s m">
              {u.schoolName.startsWith("Личное пространство") ? u.email : `${u.schoolName}, ${u.email}`}
            </span>
          </div>
          {u.isActive ? null : <span className="s m">заблокирован</span>}
          {u.emailVerified ? null : <span className="s m hide-sm">почта не подтверждена</span>}
          <Seen online={u.online} at={lastSeen(u)} />
          <ChevronRight className="i" aria-hidden />
        </button>
      ))}
      {more}
    </>
  );
}
