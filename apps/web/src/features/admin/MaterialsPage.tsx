import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Archive, ArrowRight, Copy, Plus, RotateCcw, Send, Undo2 } from "lucide-react";
import { MATERIAL_ARCHIVE_DAYS, type MaterialSummary } from "@school/shared";

import { useAsync } from "@/shared/hooks/use-async";
import { notify } from "@/shared/ui/notify";
import {
  archiveMaterial,
  copyPlatformMaterial,
  duplicateMaterial,
  listMaterials,
  listMaterialSources,
  restoreMaterial,
  returnMaterialToDraft,
  submitMaterialForReview,
} from "../materials/materials-api.js";
import { gradesLabel } from "../methodist/kit.js";
import { NewMaterialDialog } from "../methodist/MetaDialog.js";
import { dateOf, hit } from "./format.js";
import { Blank, Btn, errText, FilterDot, Find, Head, Load, Menu, NothingFound, Seg, Sk, usePaged, type FilterGroup, type Filters, type MenuEntry } from "./kit.js";

type Tab = "ready" | "work";

/** Библиотека администратора: плитки кабинета методиста, «Готовые / В работе», остальное — в фильтре. */
export function AdminMaterialsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "draft" ? "work" : "ready";
  const [f, setF] = useState<Filters>({});
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const src = f.src ?? "";

  const sources = useAsync(() => listMaterialSources().then((r) => r.items), []);
  const list = useAsync(
    async () => ({
      src,
      items: (await listMaterials(src === "matis" ? { source: "platform" } : src === "archive" ? { archived: true } : src ? { source: "space", spaceId: src } : {})).items,
    }),
    [src],
  );

  useEffect(() => {
    document.title = "Материалы — Матис";
  }, []);

  const base = useMemo(() => {
    const items = list.data?.src === src ? list.data.items : [];
    const own = src ? items : items.filter((m) => (m.status === "published") === (tab === "ready"));
    return [...own].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [list.data, src, tab]);
  const found = base.filter((m) => hit(q, m.title, m.topic, m.subject) && (!f.subject || m.subject === f.subject) && (!f.grade || m.grades.includes(Number(f.grade))));
  const { shown, more } = usePaged(found, 12, `${tab}|${q}|${JSON.stringify(f)}`);

  const groups = (v: Filters): FilterGroup[] => {
    const others = (sources.data ?? []).filter((s) => s.source !== "school");
    // Предметы и классы — того раздела, который сейчас открыт; для другого они узнаются после загрузки.
    const known = (v.src ?? "") === src ? (list.data?.items ?? []) : [];
    const subjects = [...new Set(known.map((m) => m.subject))].filter((s) => s && s !== "—").sort((a, b) => a.localeCompare(b, "ru"));
    const grades = [...new Set(known.flatMap((m) => m.grades))].sort((a, b) => a - b);
    return [
      {
        key: "src",
        options: [
          ["", "Свои"] as const,
          ...others.map((s) => (s.source === "platform" ? (["matis", "Матиса"] as const) : ([s.schoolId ?? "", s.label] as const))),
          ["archive", "Архив"] as const,
        ],
      },
      ...(subjects.length > 1 ? [{ key: "subject", label: "Предмет", options: [["", "Любой"] as const, ...subjects.map((s) => [s, s] as const)] }] : []),
      ...(grades.length > 1 ? [{ key: "grade", label: "Класс", options: [["", "Любой"] as const, ...grades.map((g) => [String(g), String(g)] as const)] }] : []),
    ];
  };

  const reset = () => {
    setQ("");
    setF(src ? { src } : {});
  };
  const other = sources.data?.find((s) => s.schoolId === src)?.label;
  const create = (
    <Btn icon={Plus} className="pr" aria-label="Создать материал" onClick={() => setCreating(true)}>
      Создать
    </Btn>
  );

  return (
    <>
      <Head title={src === "matis" ? "Материалы" : src === "archive" ? "Архив" : (other ?? "Материалы")} soft={src === "matis" ? "Матиса" : undefined}>
        {src ? null : (
          <div className="hw">
            <Seg<Tab>
              label="Раздел"
              value={tab}
              options={[
                ["ready", "Готовые"],
                ["work", "В работе"],
              ]}
              onChange={(t) => setParams(t === "work" ? { tab: "draft" } : {}, { replace: true })}
            />
          </div>
        )}
        <Find value={q} onChange={setQ} placeholder="Название или тема" />
        <FilterDot groups={groups} value={f} onChange={setF} />
        {create}
      </Head>
      <Load
        q={{ ...list, data: list.data?.src === src ? list.data : null, loading: list.loading || list.refreshing }}
        error="Материалы не загрузились"
        skeleton={
          <div className="tiles">
            {Array.from({ length: 6 }, (_, i) => (
              <Sk key={i} w="100%" h={236} />
            ))}
          </div>
        }
      >
        {() =>
          base.length === 0 ? (
            <Blank
              title={src === "archive" ? "Архив пуст" : src ? "Пока пусто" : tab === "work" ? "Черновиков нет" : "Пока пусто"}
              act={
                src || tab === "work" ? undefined : (
                  <Btn icon={Plus} onClick={() => setCreating(true)}>
                    Создать материал
                  </Btn>
                )
              }
            />
          ) : found.length === 0 ? (
            <NothingFound onReset={reset} />
          ) : (
            <>
              <div className="tiles">
                {shown.map((m, i) => (
                  <Tile key={m.id} m={m} i={i} src={src} onChanged={list.reload} onOpen={(id) => navigate(`/materials/edit/${id}`)} />
                ))}
              </div>
              {more}
            </>
          )
        }
      </Load>
      <NewMaterialDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

function Tile({ m, i, src, onChanged, onOpen }: { m: MaterialSummary; i: number; src: string; onChanged: () => void; onOpen: (id: string) => void }) {
  let copyId = "";
  const title = m.title || "Без названия";
  const afterCopy = () => {
    onChanged();
    notify.success("Копия готова", { text: "Она в разделе «В работе»", actions: [{ label: "Открыть", primary: true, onClick: () => onOpen(copyId) }] });
  };
  const moved = (text: string) => () => {
    onChanged();
    notify.success(text, { text: title });
  };
  const items: MenuEntry[] =
    src === "matis"
      ? [
          {
            label: "Взять себе",
            sub: "Копию можно менять",
            icon: Copy,
            action: { act: async () => void (copyId = (await copyPlatformMaterial(m.id)).materialId), busy: "Копируем", then: afterCopy },
          },
        ]
      : src === "archive"
        ? [{ label: "Вернуть", icon: RotateCcw, action: { act: () => restoreMaterial(m.id), busy: "Возвращаем", then: moved("Снова в библиотеке") } }]
        : src
          ? []
          : [
              { label: "Сделать копию", icon: Copy, action: { act: async () => void (copyId = (await duplicateMaterial(m.id)).materialId), busy: "Копируем", then: afterCopy } },
              m.status === "draft" && { label: "Отправить на проверку", icon: Send, action: { act: () => submitMaterialForReview(m.id), busy: "Отправляем", then: moved("Отправлен на проверку") } },
              m.status === "review" && { label: "Вернуть в черновики", icon: Undo2, action: { act: () => returnMaterialToDraft(m.id), busy: "Возвращаем", then: moved("Снова черновик") } },
              {
                label: "Убрать в архив",
                icon: Archive,
                action: {
                  act: () => archiveMaterial(m.id),
                  busy: "Убираем",
                  then: () => {
                    onChanged();
                    notify.success("Убрано в архив", {
                      text: title,
                      actions: [
                        {
                          label: "Вернуть",
                          onClick: () => void restoreMaterial(m.id).then(moved("Снова в библиотеке"), (e: unknown) => notify.error("Не удалось вернуть", { text: errText(e) })),
                        },
                      ],
                    });
                  },
                },
              },
            ];
  const until = m.archivedAt ? new Date(new Date(m.archivedAt).getTime() + MATERIAL_ARCHIVE_DAYS * 86_400_000).toISOString() : null;
  const note = until ? `Удалится ${dateOf(until)}` : m.status === "review" ? "На проверке" : m.hasPendingEdits ? "Есть неопубликованные правки" : src ? "" : dateOf(m.updatedAt);
  return (
    <article className="tl" style={{ animationDelay: `${Math.min(i, 12) * 0.04}s` }}>
      <div className="r">
        <span className="lb el">{m.subject && m.subject !== "—" ? [m.subject, gradesLabel(m.grades)].filter(Boolean).join(" · ") : "Без предмета"}</span>
        {items.length ? <Menu label={`Ещё: ${title}`} className="in sm" items={items} /> : null}
      </div>
      <h3>
        <button type="button" className="go" onClick={() => onOpen(m.id)}>
          {title}
        </button>
      </h3>
      <div className="r">
        <span className="s m">{note}</span>
        <span className="ar" aria-hidden>
          <ArrowRight className="i" />
        </span>
      </div>
    </article>
  );
}
