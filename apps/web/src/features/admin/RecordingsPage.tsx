import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Download, HardDrive, Info, Link as LinkIcon, ListChecks, Play, Trash2, X } from "lucide-react";
import type { AdminRecordingSummary, RecordingStatus } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAsync } from "@/shared/hooks/use-async";
import { notify } from "@/shared/ui/notify";
import { PosterImage } from "../recordings/RecordingCard.js";
import { formatBytes, formatDuration, isDeletable } from "../recordings/format.js";
import { adminDeleteRecording, createExternalDownloadLink, getStorageUsage, listAllRecordings } from "../recordings/recordings-api.js";
import { count, dateOf, dayOf, timeOf } from "./format.js";
import { Blank, Btn, Confirm, Dlg, DlgLoad, Dot, FilterDot, Find, Head, LinkBox, Load, Menu, NothingFound, openDlg, Sk, type Filters, type MenuEntry } from "./kit.js";

const PAGE = 24;
/** Пока на экране есть идущая или обрабатываемая запись — статус обновляется сам. */
const POLL_MS = 15_000;

export const REC_STATE: Record<RecordingStatus, string> = {
  starting: "Запускается…",
  recording: "Идёт запись",
  processing: "Обрабатывается…",
  ready: "Готова",
  failed: "Не сохранилась",
  aborted: "Прервалась",
  deleted: "Удалена",
};
export const inProgress = (s: RecordingStatus) => s === "starting" || s === "recording" || s === "processing";

const FILTER: [string, string][] = [
  ["", "Все"],
  ["ready", "Готовые"],
  ["recording", "Идёт запись"],
  ["processing", "Обрабатываются"],
  ["starting", "Запускаются"],
  ["aborted", "Прервались"],
  ["failed", "Не сохранились"],
  ["deleted", "Удалённые"],
];

// ─── действия с записью — общие для списка и страницы просмотра ─────────

export function download(url: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  a.click();
  notify.success("Скачивание началось");
}

export function recordingMenu(r: AdminRecordingSummary, onDeleted: () => void): MenuEntry[] {
  let link = "";
  const url = r.url;
  return [
    Boolean(url) && { label: "Скачать", sub: formatBytes(r.sizeBytes), icon: Download, onSelect: () => url && download(url) },
    r.status === "ready" && {
      label: "Ссылка на 24 часа",
      icon: LinkIcon,
      action: {
        act: async () => {
          link = (await createExternalDownloadLink(r.id)).url;
        },
        busy: "Создаём ссылку",
        done: "",
        error: "Ссылка не создалась. Попробуйте ещё раз",
        then: () =>
          openDlg(
            <Dlg title="Ссылка готова" second="на 24 часа" sub="Видео откроет любой, у кого она есть.">
              <LinkBox url={link} />
            </Dlg>,
          ),
      },
    },
    { label: "Подробности", icon: Info, onSelect: () => openDlg(<RecordingInfo r={r} />) },
    isDeletable(r.status) && "-",
    isDeletable(r.status) && {
      label: "Удалить",
      icon: Trash2,
      onSelect: () =>
        openDlg(
          <Confirm
            title="Удалить запись?"
            second={r.lessonTitle}
            text="Видео пропадёт навсегда, у учителя тоже."
            yes="Удалить"
            action={{
              act: () => adminDeleteRecording(r.id),
              busy: "Удаляем…",
              done: "Удалена",
              then: () => {
                onDeleted();
                notify.success("Запись удалена");
              },
            }}
          />,
        ),
    },
  ];
}

function RecordingInfo({ r }: { r: AdminRecordingSummary }) {
  const rows: [string, string | null][] = [
    ["Кто записал", r.teacherName],
    ["Начало", `${dateOf(r.startedAt)}, ${timeOf(r.startedAt)}`],
    ["Окончание", r.endedAt ? timeOf(r.endedAt) : null],
    ["Длительность", r.durationSec == null ? null : formatDuration(r.durationSec)],
    ["Размер", r.sizeBytes == null ? null : formatBytes(r.sizeBytes)],
    ["Статус", `${REC_STATE[r.status].replace("…", "").toLowerCase()}${r.method === "experimental" ? ", эксперимент" : ""}`],
    ["Хранится до", r.status === "ready" && r.expiresAt ? dateOf(r.expiresAt) : null],
  ];
  return (
    <Dlg title={r.lessonTitle}>
      <dl className="kv">
        {rows.map(([k, v]) =>
          v ? (
            <div key={k} style={{ display: "contents" }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </Dlg>
  );
}

function DiskDlg() {
  const disk = useAsync(getStorageUsage, []);
  const d = disk.data;
  const used = d && d.totalBytes ? Math.round((d.usedBytes / d.totalBytes) * 100) : 0;
  return (
    <Dlg title={d ? formatBytes(d.freeBytes) : "Место на диске"} second={d ? `свободно из ${formatBytes(d.totalBytes)}` : undefined}>
      <DlgLoad q={disk} error="Не загрузилось">
        {(u) => (
          <>
            <div className="disk" role="img" aria-label={`Занято ${used} %`}>
              <i style={{ width: `${used}%` }} />
            </div>
            <p className="m">
              Записи занимают {formatBytes(u.recordingsBytes)}.{used >= 75 ? " Скоро места не хватит, удалите ненужные." : ""}
            </p>
          </>
        )}
      </DlgLoad>
    </Dlg>
  );
}

// ─── страница ───────────────────────────────────────────────────────────

export function RecordingsPage() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [f, setF] = useState<Filters>({});
  const [pages, setPages] = useState(1);
  const [picking, setPicking] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const status = f.status ?? "";
  const key = `${q}|${status}`;

  useEffect(() => {
    document.title = "Записи — Матис";
  }, []);
  // Ищет сервер — по всему архиву; ждём, пока допечатают.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(text.trim());
      setPages(1);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);

  const recs = useAsync(async () => {
    const parts = await Promise.all(Array.from({ length: pages }, (_, i) => listAllRecordings(i + 1, PAGE, { q, status })));
    // Пока листали, сверху могла добавиться запись — убираем повторы на стыке страниц.
    const items = [...new Map(parts.flatMap((p) => p.items).map((r) => [r.id, r])).values()];
    return { items, total: parts[0]!.total, key };
  }, [key, pages]);

  const busy = recs.data?.items.some((r) => inProgress(r.status)) ?? false;
  const reload = recs.reload;
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => !document.hidden && reload(), POLL_MS);
    return () => window.clearInterval(t);
  }, [busy, reload]);

  const stopPicking = () => {
    setPicking(false);
    setSel(new Set());
  };
  const toggle = (id: string) => {
    const next = new Set(sel);
    if (!next.delete(id)) next.add(id);
    setSel(next);
  };
  const reset = () => {
    setText("");
    setQ("");
    setF({});
    setPages(1);
  };

  return (
    <Load
      q={recs}
      error="Записи не загрузились"
      skeleton={
        <>
          <Head title="Записи" />
          <div className="vids">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i}>
                <Sk w="100%" h={190} />
                <div style={{ height: 16 }} />
                <Sk w="60%" h={20} r={10} />
              </div>
            ))}
          </div>
        </>
      }
    >
      {({ items, total, key: loadedKey }) => {
        if (total === 0 && !text && !q && !status) return <Blank title="Записей пока нет" second="учитель включает их на уроке" />;
        const days = new Map<string, AdminRecordingSummary[]>();
        for (const r of items) {
          const day = dayOf(r.startedAt);
          days.set(day, [...(days.get(day) ?? []), r]);
        }
        const can = items.filter((r) => isDeletable(r.status)).map((r) => r.id);
        const all = can.length > 0 && can.every((id) => sel.has(id));
        const left = total - items.length;
        return (
          <>
            <Head title="Записи">
              <Find value={text} onChange={setText} placeholder="Урок или учитель" />
              <FilterDot
                groups={() => [{ key: "status", options: FILTER }]}
                value={f}
                onChange={(v) => {
                  setF(v);
                  setPages(1);
                }}
              />
              <Menu
                label="Ещё"
                items={[
                  { label: picking ? "Закончить выбор" : "Выбрать несколько", icon: ListChecks, onSelect: () => (picking ? stopPicking() : setPicking(true)) },
                  { label: "Место на диске", icon: HardDrive, onSelect: () => openDlg(<DiskDlg />) },
                ]}
              />
            </Head>
            <div aria-busy={loadedKey !== key} style={{ opacity: loadedKey === key ? 1 : 0.45, transition: "opacity .2s" }}>
              {[...days].map(([day, list]) => (
                <section className="day" key={day}>
                  <p>{day}</p>
                  <div className="vids">
                    {list.map((r, i) => (
                      <Card
                        key={r.id}
                        r={r}
                        delay={i * 0.05}
                        picking={picking}
                        picked={sel.has(r.id)}
                        onPick={() => toggle(r.id)}
                        onOpen={() => navigate(`/admin/recordings/${r.id}`)}
                        onDeleted={recs.reload}
                      />
                    ))}
                  </div>
                </section>
              ))}
              {items.length === 0 ? <NothingFound onReset={reset} /> : null}
              {left > 0 ? (
                <div className="count">
                  <Btn kind="card" aria-busy={recs.refreshing || undefined} disabled={recs.refreshing} onClick={() => setPages(pages + 1)}>
                    {recs.refreshing ? "Загружаем…" : `Ещё ${Math.min(PAGE, left)} из ${left}`}
                  </Btn>
                </div>
              ) : null}
            </div>
            {picking ? (
              <div className="bar">
                <span aria-live="polite">{sel.size ? `Выбрано ${sel.size}` : "Отметьте записи"}</span>
                <Btn kind="ghost" onClick={() => setSel(all ? new Set() : new Set(can))}>
                  {all ? "Снять все" : "Все"}
                </Btn>
                {sel.size ? (
                  <Btn
                    kind="white"
                    onClick={() =>
                      openDlg(
                        <BulkDelete
                          ids={[...sel]}
                          onDone={() => {
                            stopPicking();
                            recs.reload();
                          }}
                          onPartial={(rest) => {
                            setSel(new Set(rest));
                            recs.reload();
                          }}
                        />,
                      )
                    }
                  >
                    Удалить
                  </Btn>
                ) : null}
                <Dot icon={X} className="t" label="Закончить выбор" onClick={stopPicking} />
              </div>
            ) : null}
          </>
        );
      }}
    </Load>
  );
}

function BulkDelete({ ids, onDone, onPartial }: { ids: string[]; onDone: () => void; onPartial: (rest: string[]) => void }) {
  const rest = useRef(ids);
  return (
    <Confirm
      title={`Удалить ${count(ids.length, ["запись", "записи", "записей"])}?`}
      text="Видео пропадут навсегда, у учителей тоже."
      yes="Удалить"
      action={{
        act: async () => {
          const failed: string[] = [];
          // По одной: каждое удаление стирает большой файл на сервере, где идут уроки.
          for (const id of rest.current) await adminDeleteRecording(id).catch(() => failed.push(id));
          rest.current = failed;
          if (failed.length) {
            onPartial(failed);
            throw new Error("partial");
          }
        },
        busy: "Удаляем…",
        done: "Удалены",
        error: "Удалились не все. Повторите для оставшихся",
        then: () => {
          onDone();
          notify.success("Записи удалены", { text: `Всего ${ids.length}` });
        },
      }}
    />
  );
}

function Card({
  r,
  delay,
  picking,
  picked,
  onPick,
  onOpen,
  onDeleted,
}: {
  r: AdminRecordingSummary;
  delay: number;
  picking: boolean;
  picked: boolean;
  onPick: () => void;
  onOpen: () => void;
  onDeleted: () => void;
}) {
  const ready = r.status === "ready";
  const inner = ready ? (
    <>
      <PosterImage src={r.posterUrl} />
      {r.durationSec != null ? <span className="tm num">{formatDuration(r.durationSec)}</span> : null}
    </>
  ) : (
    <span className="vs">
      {REC_STATE[r.status]}
      {inProgress(r.status) ? <i className="pg" /> : null}
    </span>
  );
  return (
    <article className="v" style={{ animationDelay: `${delay}s` }}>
      {picking ? (
        <button type="button" className="im" role="checkbox" aria-checked={picked} aria-label={`${r.lessonTitle}, ${dayOf(r.startedAt)}, ${timeOf(r.startedAt)}`} disabled={!isDeletable(r.status)} onClick={onPick}>
          {inner}
          <span className="ck">
            <Check className="i" aria-hidden />
          </span>
        </button>
      ) : (
        <div className={cn("im", !ready && "st0")}>
          {inner}
          {ready ? (
            <span className="py" aria-hidden>
              <Play className="i" />
            </span>
          ) : null}
        </div>
      )}
      <div className="in">
        <div>
          {ready && !picking ? (
            <button type="button" className="go" onClick={onOpen}>
              <b>{r.lessonTitle}</b>
            </button>
          ) : (
            <b>{r.lessonTitle}</b>
          )}
          <span className="s m">
            {r.teacherName}, {timeOf(r.startedAt)}
          </span>
        </div>
        {picking ? null : <Menu label={`Ещё: ${r.lessonTitle}`} className="t sm" items={recordingMenu(r, onDeleted)} />}
      </div>
    </article>
  );
}
