import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { MaterialSummary } from "@school/shared";

import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { Switch } from "@/shared/ui/switch";
import { createActivity } from "./activity-api.js";
import { listMaterials, listMaterialSources } from "./materials-api.js";

const ALL = "__all__";
const TIMERS = [
  { value: 0, label: "без лимита" },
  { value: 5 * 60, label: "5 минут" },
  { value: 10 * 60, label: "10 минут" },
  { value: 15 * 60, label: "15 минут" },
  { value: 20 * 60, label: "20 минут" },
  { value: 30 * 60, label: "30 минут" },
  { value: 45 * 60, label: "45 минут" },
];

type Tab = { key: "own" | "platform"; label: string; items: MaterialSummary[] };

/**
 * Выдача материала на уроке из библиотеки (боковая панель урока, 2026-12-11).
 * Вкладки: свои материалы (с черновиками — их тоже
 * можно выдать) и материалы Матиса; внутри — поиск, предмет и группы
 * «предмет, класс · тема», как в библиотеке кабинета.
 */
export function MaterialLibraryDialog({
  open,
  onOpenChange,
  lessonId,
  onLaunched,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lessonId: string;
  onLaunched: (activityId: string, title: string) => void;
}) {
  const [own, setOwn] = useState<MaterialSummary[] | null>(null);
  const [platform, setPlatform] = useState<MaterialSummary[]>([]);
  const [ownLabel, setOwnLabel] = useState("Мои материалы");
  const [loadFailed, setLoadFailed] = useState(false);
  const [tab, setTab] = useState<Tab["key"]>("own");
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState(ALL);
  const [picked, setPicked] = useState<string | null>(null);
  const [timer, setTimer] = useState(0);
  const [reveal, setReveal] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Список обновляем при каждом открытии: материал, опубликованный во время урока, должен появиться.
  useEffect(() => {
    if (!open) return;
    setError(null);
    setLoadFailed(false);
    listMaterials({})
      .then((r) => setOwn(r.items))
      .catch(() => {
        setOwn((prev) => prev ?? []);
        setLoadFailed(true);
      });
    listMaterials({ source: "platform" })
      .then((r) => setPlatform(r.items))
      .catch(() => undefined);
    listMaterialSources()
      .then((r) => {
        const school = r.items.find((s) => s.source === "school");
        if (school?.label) setOwnLabel(school.label);
      })
      .catch(() => undefined);
  }, [open]);

  const tabs = useMemo<Tab[]>(() => {
    const ownIds = new Set((own ?? []).map((m) => m.id));
    const out: Tab[] = [];
    if ((own ?? []).length > 0) out.push({ key: "own", label: ownLabel, items: own ?? [] });
    const plat = platform.filter((m) => !ownIds.has(m.id));
    if (plat.length > 0) out.push({ key: "platform", label: "Матис", items: plat });
    return out;
  }, [own, platform, ownLabel]);
  const activeTab = tabs.find((t) => t.key === tab) ?? tabs[0];
  const items = activeTab?.items ?? [];

  const subjects = useMemo(
    () => [...new Set(items.map((m) => m.subject))].sort((a, b) => a.localeCompare(b, "ru")),
    [items],
  );
  const subj = subjects.includes(subject) ? subject : ALL;
  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const map = new Map<string, MaterialSummary[]>();
    for (const m of items) {
      if (subj !== ALL && m.subject !== subj) continue;
      if (needle && !m.title.toLowerCase().includes(needle) && !(m.topic ?? "").toLowerCase().includes(needle)) continue;
      const grades = m.grades.length > 0 ? `${m.grades.join(", ")} класс` : "";
      const head = [m.subject + (grades ? `, ${grades}` : ""), m.topic ?? "Без темы"].join(" · ");
      map.set(head, [...(map.get(head) ?? []), m]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, "ru"));
  }, [items, subj, needle]);

  const pickedItem = items.find((m) => m.id === picked) ?? null;

  async function launch() {
    if (!pickedItem) return;
    setLaunching(true);
    setError(null);
    try {
      const dto = await createActivity(lessonId, {
        materialId: pickedItem.id,
        timerSeconds: timer > 0 ? timer : undefined,
        revealResults: reveal,
      });
      onLaunched(dto.id, pickedItem.title);
      onOpenChange(false);
      setPicked(null);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Не удалось выдать материал");
    } finally {
      setLaunching(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(640px,calc(100dvh-32px))] max-w-[760px] flex-col gap-0 overflow-hidden rounded-[28px] p-0 sm:rounded-[28px]">
        <div className="shrink-0 px-7 pb-4 pr-14 pt-6">
          <DialogTitle className="font-display text-[26px] font-extrabold tracking-[-0.035em]">Библиотека</DialogTitle>
          <DialogDescription className="sr-only">Выберите материал и выдайте его классу</DialogDescription>
        </div>

        <div className="flex shrink-0 flex-col gap-3 px-7 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            {tabs.length > 1 ? (
              <div role="tablist" aria-label="Чьи материалы" className="flex rounded-full bg-surface-3 p-1">
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={t.key === activeTab?.key}
                    onClick={() => {
                      setTab(t.key);
                      setPicked(null);
                      setSubject(ALL);
                    }}
                    className={cn(
                      "h-9 max-w-[220px] truncate rounded-full px-4 text-sm font-semibold transition-colors",
                      t.key === activeTab?.key ? "bg-card text-foreground shadow-[0_1px_3px_rgba(16,24,40,.12)]" : "text-text-2 hover:text-foreground",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : null}
            <label className="flex h-11 min-w-[200px] flex-1 items-center gap-2 rounded-full bg-surface-3 px-4">
              <Search className="size-4 shrink-0 text-text-3" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Название или тема"
                aria-label="Поиск материала"
                className="h-full min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-text-3"
              />
            </label>
          </div>
          {subjects.length > 1 ? (
            <div role="group" aria-label="Предмет" className="flex flex-wrap gap-1.5">
              {[ALL, ...subjects].map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={subj === s}
                  onClick={() => setSubject(s)}
                  className={cn(
                    "h-9 rounded-full px-3.5 text-[13.5px] font-semibold transition-colors",
                    subj === s ? "bg-foreground text-white" : "bg-surface-3 text-foreground hover:bg-border",
                  )}
                >
                  {s === ALL ? "Все предметы" : s}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div role="radiogroup" aria-label="Материалы" className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 [scrollbar-width:thin]">
          {own === null ? (
            <p className="py-10 text-center text-sm text-text-2">Загружаем библиотеку…</p>
          ) : tabs.length === 0 ? (
            <p className="py-10 text-center text-sm text-text-2">
              {loadFailed ? "Не удалось загрузить библиотеку — закройте окно и откройте снова" : "В библиотеке пока нет материалов"}
            </p>
          ) : groups.length === 0 ? (
            <p className="py-10 text-center text-sm text-text-2">Ничего не нашлось</p>
          ) : (
            groups.map(([head, list]) => (
              <div key={head} className="flex flex-col gap-1">
                <span className="px-2 pb-1 pt-3.5 text-[13px] font-semibold text-text-2">{head}</span>
                {list.map((m) => {
                  const on = m.id === picked;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setPicked(m.id)}
                      className={cn(
                        "flex min-h-[56px] items-center gap-3 rounded-[18px] px-3 py-2 text-left transition-colors",
                        on ? "bg-primary-light" : "hover:bg-surface-2",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-[22px] shrink-0 items-center justify-center rounded-full border-2",
                          on ? "border-primary" : "border-text-3",
                        )}
                      >
                        {on ? <span className="size-2.5 rounded-full bg-primary" /> : null}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[15px] font-semibold text-foreground [overflow-wrap:anywhere]">{m.title}</span>
                        {m.status !== "published" ? (
                          <span className="text-[13px] text-text-2">{m.status === "review" ? "На ревью" : "Черновик"}</span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-3 border-t border-border px-7 pb-5 pt-4">
          {error ? <p className="text-sm font-medium text-destructive">{error}</p> : null}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <label className="flex items-center gap-2 text-sm text-text-2">
              Время
              <select
                value={timer}
                onChange={(e) => setTimer(Number(e.target.value))}
                aria-label="Ограничение по времени"
                className="h-10 rounded-full border-0 bg-surface-3 px-3 text-sm text-foreground"
              >
                {TIMERS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-text-2" title="Выключите для контрольной: иначе ответы можно подобрать, зайдя заново под другим именем">
              <Switch checked={reveal} onCheckedChange={setReveal} aria-label="Баллы сразу после сдачи" />
              Баллы сразу после сдачи
            </label>
            <button
              type="button"
              onClick={() => void launch()}
              disabled={!pickedItem || launching}
              className="ml-auto h-12 rounded-full bg-primary px-6 text-[15px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:bg-primary-muted disabled:hover:bg-primary-muted"
            >
              {launching ? "Выдаём…" : "Выдать классу"}
            </button>
          </div>
          {!reveal ? (
            <p className="text-[12.5px] text-text-3">Для контрольной: ученик не увидит баллы, и подобрать ответы, зайдя заново, не получится.</p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
