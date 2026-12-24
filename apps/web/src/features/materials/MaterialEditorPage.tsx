import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  CircleHelp,
  Copy,
  History,
  Settings2,
} from "lucide-react";
import type {
  Material,
  MaterialLayout,
  MaterialSettings,
  MaterialStatus,
  MaterialValidationIssue,
  MaterialVersionSummary,
  QuestionResponse,
} from "@school/shared";
import { paginateMaterial, stripMaterialAnswerKeys } from "@school/shared";
import { cn } from "@/lib/utils";

import { useAuthStore } from "@/shared/auth-store";
import { canAuthorMaterials } from "@/shared/roles";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { CenteredSpinner } from "@/shared/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { SimpleTooltip } from "@/shared/ui/tooltip";
import { notify } from "@/shared/ui/notify";
import { TextbookView } from "./textbook/TextbookView.js";
import { isPlaceholderMeta } from "./material-templates.js";
import { MaterialDocEditor } from "./editor/MaterialDocEditor.js";
import {
  copyPlatformMaterial,
  getMaterial,
  getMaterialVersions,
  publishMaterial,
  returnMaterialToDraft,
  submitMaterialForReview,
  validateMaterial,
} from "./materials-api.js";
import { type AutosaveStatus, useMaterialAutosave } from "./useMaterialAutosave.js";
import { EditorBar, ReadBar, SheetHead } from "../methodist/EditorBar.js";

const STATUS_META: Record<MaterialStatus, { label: string; variant: "gray" | "yellow" | "green" }> = {
  draft: { label: "Черновик", variant: "gray" },
  review: { label: "На ревью", variant: "yellow" },
  published: { label: "Опубликован", variant: "green" },
};

type EditorMode = "edit" | "preview";

/**
 * Редактор материала (Э13, «лист» в духе Notion/Yonote). Одна колонка,
 * блоки редактируются на месте, вставка через «+»/«/», готовые конструкции
 * — карточками. Переключатель «Редактор / Просмотр» показывает материал
 * глазами ученика (`stripMaterialAnswerKeys` — ключи ответов не утекают).
 * Учитель (ревизия Э12.7) открывает материал только на просмотр.
 */
export function MaterialEditorPage() {
  const { id } = useParams<{ id: string }>();
  const currentUser = useAuthStore((s) => s.user);
  // Э15.3: учитель, совмещающий роль методиста, правит материалы школы.
  const isAuthor = canAuthorMaterials(currentUser);
  // Э15.5: материал библиотеки «Матиса» не правят из школы — только просмотр и копия.
  const [fromPlatform, setFromPlatform] = useState(false);
  const canEdit = isAuthor && !fromPlatform;
  const navigate = useNavigate();

  const [material, setMaterial] = useState<Material | null>(null);
  const [status, setStatus] = useState<MaterialStatus | null>(null);
  const [isCurrent, setIsCurrent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<EditorMode>(canEdit ? "edit" : "preview");
  const [validationIssues, setValidationIssues] = useState<MaterialValidationIssue[] | null>(null);
  const [focusBlockId, setFocusBlockId] = useState<string | null>(null);
  const justLoaded = useRef(false);

  const autosave = useMaterialAutosave(id ?? null, canEdit);
  // Кабинет методиста (макет 2026-12-12) — своя шапка, лист-плитка и «Добавить блок»;
  // у администратора — тот же лист (макет 2026-12-24).
  const isAdmin = currentUser?.role === "admin";
  const methodistUi = canEdit && (currentUser?.role === "methodist" || isAdmin);

  async function runValidation(): Promise<MaterialValidationIssue[]> {
    if (!id) return [];
    const res = await validateMaterial(id);
    setValidationIssues(res.items);
    return res.items;
  }

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    justLoaded.current = true;
    getMaterial(id)
      .then((detail) => {
        if (cancelled) return;
        autosave.prime(detail.material);
        setMaterial(detail.material);
        setStatus(detail.status);
        setIsCurrent(detail.isCurrent);
        if (detail.fromPlatform) {
          setFromPlatform(true);
          setMode("preview");
        }
      })
      .catch(() => !cancelled && setError("Не удалось загрузить материал"));
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!material) return;
    if (justLoaded.current) {
      justLoaded.current = false;
      return;
    }
    autosave.queue(material);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material]);

  // Первая сохранённая правка опубликованного — это уже «неопубликованные правки».
  useEffect(() => {
    if (autosave.status === "saved" && status === "published") setIsCurrent(false);
  }, [autosave.status, status]);

  // Прокрутка к блоку, на который кликнули в «Проверке» или который только
  // что вставили.
  useEffect(() => {
    if (!focusBlockId) return;
    const el = document.getElementById(`block-${focusBlockId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = setTimeout(() => setFocusBlockId(null), 1600);
    return () => clearTimeout(t);
  }, [focusBlockId]);

  if (error) {
    return (
      <div className="mx-auto max-w-2xl">
        <p className="mb-2 text-sm font-medium text-destructive">{error}</p>
        <Link to="/materials/edit" className="text-sm text-muted-foreground hover:underline">
          ← В редактор
        </Link>
      </div>
    );
  }
  if (!material) return <CenteredSpinner label="Загрузка материала…" />;

  function patchMaterial(patch: Partial<Material>) {
    setMaterial((prev) => (prev ? { ...prev, ...patch } : prev));
  }

  function updateSettings(patch: Partial<MaterialSettings>) {
    setMaterial((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev));
  }

  async function saveMeta(patch: {
    title: string;
    subject: string;
    grades: number[];
    topic?: string;
  }) {
    if (!material) return;
    const next: Material = { ...material, ...patch };
    setMaterial(next);
    autosave.queue(next);
    await autosave.flush();
  }

  const readOnly = !canEdit;

  async function copyToSchool() {
    if (!id) return;
    try {
      const { materialId } = await copyPlatformMaterial(id);
      notify.success("Копия в библиотеке школы — черновиком, оригинал Матиса не изменится");
      navigate(`/materials/edit/${materialId}`);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Не удалось скопировать материал");
    }
  }

  if (isAdmin && fromPlatform) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-[1440px] flex-col">
        <ReadBar title={material.title} onCopy={copyToSchool} />
        <div className="mth-preview">
          <PreviewSheet material={material} readOnly notice={null} quiet />
        </div>
      </div>
    );
  }

  if (methodistUi && id && status) {
    return (
      <div className={cn("mx-auto flex min-h-dvh flex-col", mode === "preview" ? "max-w-[1440px]" : "max-w-[1240px]")}>
        <EditorBar
          material={material}
          materialId={id}
          status={status}
          isCurrent={isCurrent}
          mode={mode}
          onModeChange={setMode}
          autosaveStatus={autosave.status}
          onFlushPending={() => autosave.flush()}
          onValidate={runValidation}
          onStatusChange={setStatus}
          onPublished={() => setIsCurrent(true)}
          onLayoutChange={(layout) => updateSettings({ layout })}
          onSelectBlock={(blockId) => {
            setMode("edit");
            setFocusBlockId(blockId);
          }}
          readers={isAdmin ? "Учителя" : undefined}
        />
        {mode === "preview" ? (
          <div className="mth-preview">
            <PreviewSheet material={material} readOnly={false} notice={null} quiet />
          </div>
        ) : (
          <article className="pf-ease mx-auto mt-2 w-full max-w-[860px] rounded-[28px] bg-card px-5 pb-10 pt-8 sm:px-14 sm:pb-14 sm:pt-12" style={{ animationName: "pf-rise", animationDuration: "0.7s" }}>
            <SheetHead
              material={material}
              onTitle={(title) => patchMaterial({ title })}
              onSaveMeta={(meta) => saveMeta({ title: material.title, ...meta })}
            />
            <MaterialDocEditor
              key={`${id}:${material.settings.layout}`}
              material={material}
              onChange={setMaterial}
              layout={material.settings.layout}
              addButton
            />
          </article>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "mx-auto flex min-h-[calc(100dvh-8rem)] flex-col",
        // В просмотре учебник раскрывается разворотом — ему нужна ширина.
        mode === "preview" ? "max-w-[1440px]" : "max-w-[900px]",
      )}
    >
      <EditorTopBar
        material={material}
        status={status}
        isCurrent={isCurrent}
        canEdit={canEdit}
        onCopyToSchool={
          fromPlatform && isAuthor && id
            ? copyToSchool
            : undefined
        }
        role={canEdit && currentUser?.role === "teacher" ? "methodist" : (currentUser?.role ?? null)}
        mode={mode}
        onModeChange={setMode}
        autosaveStatus={autosave.status}
        materialId={id ?? null}
        validationIssues={validationIssues}
        onValidate={runValidation}
        onFlushPending={() => autosave.flush()}
        onStatusChange={setStatus}
        onPublished={() => setIsCurrent(true)}
        onSettingsChange={updateSettings}
        onSaveMeta={saveMeta}
        onSelectBlock={(blockId) => {
          setMode("edit");
          setFocusBlockId(blockId);
        }}
      />

      {mode === "preview" ? (
        <PreviewSheet
          material={material}
          readOnly={readOnly}
          notice={
            fromPlatform
              ? isAuthor
                ? "Материал команды Матиса. Чтобы изменить его для своих уроков, скопируйте в библиотеку школы."
                : "Материал команды Матиса — выдайте его на уроке как есть."
              : null
          }
        />
      ) : (
        <div className="mx-auto w-full max-w-[760px] pb-24">
          <SheetMeta material={material} onChange={patchMaterial} />
          <MaterialDocEditor
            key={`${id}:${material.settings.layout}`}
            material={material}
            onChange={setMaterial}
            layout={material.settings.layout}
          />
        </div>
      )}
    </div>
  );
}

// ─── Render-единицы: блок или группа блоков из конструкции ─────────────────

// ─── Верхняя панель ──────────────────────────────────────────────────────

function EditorTopBar({
  material,
  status,
  isCurrent,
  canEdit,
  onCopyToSchool,
  role,
  mode,
  onModeChange,
  autosaveStatus,
  materialId,
  validationIssues,
  onValidate,
  onFlushPending,
  onStatusChange,
  onPublished,
  onSettingsChange,
  onSaveMeta,
  onSelectBlock,
}: {
  material: Material;
  status: MaterialStatus | null;
  isCurrent: boolean;
  canEdit: boolean;
  /** Э15.5: материал «Матиса» — кнопка копии в библиотеку школы. */
  onCopyToSchool?: () => Promise<void>;
  role: string | null;
  mode: EditorMode;
  onModeChange: (m: EditorMode) => void;
  autosaveStatus: AutosaveStatus;
  materialId: string | null;
  validationIssues: MaterialValidationIssue[] | null;
  onValidate: () => Promise<MaterialValidationIssue[]>;
  onFlushPending: () => Promise<void> | void;
  onStatusChange: (s: MaterialStatus) => void;
  onPublished: () => void;
  onSettingsChange: (patch: Partial<MaterialSettings>) => void;
  onSaveMeta: (patch: {
    title: string;
    subject: string;
    grades: number[];
    topic?: string;
  }) => Promise<void>;
  onSelectBlock: (blockId: string) => void;
}) {
  const metaReady = !isPlaceholderMeta(material);
  const [copying, setCopying] = useState(false);
  return (
    <div className="sticky top-header z-20 -mx-4 mb-4 border-b border-border bg-background px-4 py-2 sm:-mx-6 sm:px-6">
      <Link
        to="/materials/edit"
        className="mb-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="size-3.5" aria-hidden /> Все материалы
      </Link>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:basis-full">
          <span className="truncate text-sm font-semibold text-foreground">{material.title}</span>
          {status ? (
            <Badge variant={STATUS_META[status].variant} className="shrink-0">
              {STATUS_META[status].label}
            </Badge>
          ) : null}
          {canEdit ? (
            autosaveStatus !== "idle" ? (
              <span className="shrink-0 text-xs text-muted-foreground">{autosaveLabel(autosaveStatus)}</span>
            ) : null
          ) : (
            <span className="shrink-0 text-xs font-medium text-warning">только просмотр</span>
          )}
        </div>

        <Tabs value={mode} onValueChange={(v) => onModeChange(v as EditorMode)}>
          <TabsList>
            {canEdit ? <TabsTrigger value="edit">Редактор</TabsTrigger> : null}
            <TabsTrigger value="preview">Просмотр</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-1.5">
          {onCopyToSchool ? (
            <Button variant="outline" size="sm" className="shrink-0" loading={copying} onClick={() => {
              setCopying(true);
              void onCopyToSchool().finally(() => setCopying(false));
            }}>
              <Copy aria-hidden />
              В библиотеку школы
            </Button>
          ) : null}
          {canEdit && materialId ? <VersionHistory materialId={materialId} /> : null}
          {canEdit ? (
            <ValidationButton
              issues={validationIssues}
              onRefresh={onValidate}
              onSelectBlock={onSelectBlock}
            />
          ) : null}
          {canEdit ? (
            <SettingsMenu settings={material.settings} onChange={onSettingsChange} />
          ) : null}
          {canEdit ? (
            <SaveDialog material={material} metaReady={metaReady} onSave={onSaveMeta} />
          ) : null}
          {materialId && status ? (
            <StatusActions
              materialId={materialId}
              status={status}
              isCurrent={isCurrent}
              canEdit={canEdit}
              role={role}
              metaReady={metaReady}
              onFlushPending={onFlushPending}
              onStatusChange={onStatusChange}
              onPublished={onPublished}
              onValidate={onValidate}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Подпись автосохранения; в покое (`idle`) не показывается — статус материала уже в бейдже. */
function autosaveLabel(status: Exclude<AutosaveStatus, "idle">): string {
  switch (status) {
    case "pending":
    case "saving":
      return "сохранение…";
    case "saved":
      return "сохранено";
    case "error":
      return "не сохранено — повторим";
  }
}

function parseGrades(text: string): number[] {
  return [
    ...new Set(
      text
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ];
}

/**
 * Явное «Сохранить» (Э13). Автосохранение идёт постоянно, но название и
 * класс материала методист задаёт здесь — по требованию, а не формой до
 * создания. Пока не заполнено, отправка на ревью/публикация заблокированы.
 */
function SaveDialog({
  material,
  metaReady,
  onSave,
}: {
  material: Material;
  metaReady: boolean;
  onSave: (patch: {
    title: string;
    subject: string;
    grades: number[];
    topic?: string;
  }) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [gradesText, setGradesText] = useState("");
  const [topic, setTopic] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function sync() {
    setTitle(metaReady ? material.title : "");
    setSubject(metaReady ? material.subject : "");
    setGradesText(metaReady ? material.grades.join(", ") : "");
    setTopic(material.topic ?? "");
    setError(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const grades = parseGrades(gradesText);
    if (!title.trim() || !subject.trim() || grades.length === 0) {
      setError("Укажите название, предмет и хотя бы один класс (числом)");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        title: title.trim(),
        subject: subject.trim(),
        grades,
        topic: topic.trim() || undefined,
      });
      notify.success("Сохранено");
      setOpen(false);
    } catch {
      setError("Не удалось сохранить — попробуйте ещё раз");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) sync();
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant={metaReady ? "outline" : "default"}>
          Сохранить
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Сохранить материал</DialogTitle>
          <DialogDescription>Укажите название и класс — по ним материал найдут в библиотеке.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <FieldLabel>Название</FieldLabel>
            <Input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Квадратные уравнения"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <FieldLabel>Предмет</FieldLabel>
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="математика"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <FieldLabel>Классы</FieldLabel>
              <Input
                value={gradesText}
                onChange={(e) => setGradesText(e.target.value)}
                placeholder="8 или 8, 9"
                inputMode="numeric"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5">
            <FieldLabel>Тема (необязательно)</FieldLabel>
            <Input value={topic} onChange={(e) => setTopic(e.target.value)} />
          </label>
          {error ? (
            <p className="text-sm font-medium text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Отмена
            </Button>
            <Button type="submit" size="sm" loading={saving}>
              Сохранить
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SheetMeta({
  material,
  onChange,
}: {
  material: Material;
  onChange: (patch: Partial<Material>) => void;
}) {
  const [gradesText, setGradesText] = useState(material.grades.join(", "));

  function commitGrades() {
    const grades = [
      ...new Set(
        gradesText
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    ];
    if (grades.length > 0) onChange({ grades });
    else setGradesText(material.grades.join(", "));
  }

  return (
    <div className="mb-4 border-b border-border pb-4">
      <input
        value={material.title}
        onChange={(e) => onChange({ title: e.target.value })}
        placeholder="Название материала"
        className="w-full border-0 bg-transparent p-0 text-2xl font-heavy tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50"
      />
      <div className="-ml-2 mt-2 flex flex-wrap items-center gap-1">
        <MetaChip label="Предмет" value={material.subject || "—"}>
          <label className="flex flex-col gap-1.5">
            <FieldLabel>Предмет</FieldLabel>
            <Input
              value={material.subject}
              onChange={(e) => onChange({ subject: e.target.value })}
              placeholder="математика"
            />
          </label>
        </MetaChip>
        <MetaChip label="Классы" value={material.grades.join(", ") || "—"}>
          <label className="flex flex-col gap-1.5">
            <FieldLabel>Классы (через запятую)</FieldLabel>
            <Input
              value={gradesText}
              onChange={(e) => setGradesText(e.target.value)}
              onBlur={commitGrades}
              placeholder="8, 9"
              inputMode="numeric"
            />
          </label>
        </MetaChip>
        <MetaChip label="Тема" value={material.topic || "без темы"}>
          <label className="flex flex-col gap-1.5">
            <FieldLabel>Тема</FieldLabel>
            <Input
              value={material.topic ?? ""}
              onChange={(e) => onChange({ topic: e.target.value.trim() || undefined })}
              placeholder="Квадратные уравнения"
            />
          </label>
        </MetaChip>
        {material.settings.layout === "slides" ? (
          <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs">
            <span className="text-text-3">Слайдов:</span>
            <span className="text-foreground">{paginateMaterial(material).length}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function MetaChip({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="text-text-3">{label}:</span>
          <span className="max-w-[12rem] truncate text-foreground">{value}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64">
        {children}
      </PopoverContent>
    </Popover>
  );
}

// ─── Просмотр глазами ученика ────────────────────────────────────────────

function PreviewSheet({ material, readOnly, notice, quiet }: { material: Material; readOnly: boolean; notice: string | null; quiet?: boolean }) {
  const [responses, setResponses] = useState<Record<string, QuestionResponse>>({});
  const publicMaterial = stripMaterialAnswerKeys(material, "editor-preview");

  return (
    <div className="mx-auto w-full max-w-[1440px] pb-24">
      <div className={cn("mx-auto mb-6 max-w-[720px] rounded-lg border border-border bg-secondary/50 px-3 py-2 text-xs text-muted-foreground", quiet && "hidden")}>
        {notice
          ? notice
          : readOnly
          ? "Просмотр материала. Редактируют методист и администратор."
          : "Так материал видит ученик. Ответы можно потыкать, они не сохраняются."}
      </div>
      <TextbookView
        material={publicMaterial}
        responses={responses}
        onResponseChange={(id, r) => setResponses((prev) => ({ ...prev, [id]: r }))}
      />
    </div>
  );
}

// ─── Действия статуса / версии / валидация / настройки ──────────────────

function StatusActions({
  materialId,
  status,
  isCurrent,
  canEdit,
  role,
  metaReady,
  onFlushPending,
  onStatusChange,
  onPublished,
  onValidate,
}: {
  materialId: string;
  status: MaterialStatus;
  isCurrent: boolean;
  canEdit: boolean;
  role: string | null;
  metaReady: boolean;
  onFlushPending: () => Promise<void> | void;
  onStatusChange: (status: MaterialStatus) => void;
  onPublished: () => void;
  onValidate: () => Promise<MaterialValidationIssue[]>;
}) {
  const [pending, setPending] = useState(false);
  const isStaff = role === "admin" || role === "methodist";

  function guardMeta(): boolean {
    if (metaReady) return true;
    notify.error("Сначала нажмите «Сохранить» — укажите название и класс");
    return false;
  }

  async function run(action: () => Promise<void>) {
    setPending(true);
    try {
      await onFlushPending();
      await action();
    } catch {
      notify.error("Не получилось — попробуйте ещё раз");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      {canEdit && status === "draft" && (
        <Button
          variant="outline"
          size="sm"
          loading={pending}
          onClick={() =>
            guardMeta() &&
            run(async () => onStatusChange((await submitMaterialForReview(materialId)).status))
          }
        >
          На ревью
        </Button>
      )}
      {isStaff && status === "review" && (
        <Button
          variant="outline"
          size="sm"
          loading={pending}
          onClick={() =>
            run(async () => onStatusChange((await returnMaterialToDraft(materialId)).status))
          }
        >
          В черновик
        </Button>
      )}
      {isStaff && !isCurrent && (
        <Button
          size="sm"
          loading={pending}
          onClick={() =>
            guardMeta() &&
            run(async () => {
              const issues = await onValidate();
              if (issues.length > 0) {
                notify.error("Материал не готов к публикации", {
                  text: `Проблем: ${issues.length} — смотрите «Проверка».`,
                });
                return;
              }
              await publishMaterial(materialId);
              onStatusChange("published");
              onPublished();
              notify.success("Материал опубликован");
            })
          }
        >
          Опубликовать
        </Button>
      )}
    </div>
  );
}

function VersionHistory({ materialId }: { materialId: string }) {
  const [items, setItems] = useState<MaterialVersionSummary[] | null>(null);

  function load() {
    if (items !== null) return;
    getMaterialVersions(materialId)
      .then((res) => setItems(res.items))
      .catch(() => setItems([]));
  }

  return (
    <Popover onOpenChange={(o) => o && load()}>
      <SimpleTooltip content="Версии">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Версии">
            <History aria-hidden />
          </Button>
        </PopoverTrigger>
      </SimpleTooltip>
      <PopoverContent align="end" className="w-72">
        <p className="mb-2 text-xs font-semibold text-muted-foreground">История версий</p>
        <ul className="space-y-1.5 text-xs text-muted-foreground">
          {items === null && <li>Загрузка…</li>}
          {items?.length === 0 && <li>Версий пока нет</li>}
          {items?.map((v) => (
            <li key={v.versionId} className="flex items-center justify-between gap-2">
              <span>Версия {v.version}</span>
              <span>
                {new Date(v.createdAt).toLocaleDateString("ru-RU")}
                {v.isCurrent && <span className="ml-1 font-medium text-success">· опубликована</span>}
              </span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

const VALIDATION_ISSUE_LABELS: Record<MaterialValidationIssue["code"], string> = {
  material_empty: "Материал пуст",
  empty_content: "Пустой блок",
  no_correct_answer: "Нет правильного ответа",
  zero_points: "0 баллов",
  broken_asset: "Битый файл",
};

function ValidationButton({
  issues,
  onRefresh,
  onSelectBlock,
}: {
  issues: MaterialValidationIssue[] | null;
  onRefresh: () => Promise<MaterialValidationIssue[]>;
  onSelectBlock: (blockId: string) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      await onRefresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SimpleTooltip content="Проверка перед публикацией">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="relative" aria-label="Проверка">
            {issues === null ? (
              <CircleHelp aria-hidden />
            ) : issues.length === 0 ? (
              <CheckCircle2 className="text-success" aria-hidden />
            ) : (
              <AlertTriangle className="text-warning" aria-hidden />
            )}
            {issues && issues.length > 0 ? (
              <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[10px] font-semibold text-warning-foreground">
                {issues.length}
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
      </SimpleTooltip>
      <PopoverContent align="end" className="w-80">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-semibold text-muted-foreground">Проверка перед публикацией</p>
          <Button variant="outline" size="sm" onClick={refresh} loading={loading}>
            {loading ? "Проверка…" : "Проверить"}
          </Button>
        </div>
        {issues === null && <p className="text-xs text-muted-foreground">Материал ещё не проверялся.</p>}
        {issues?.length === 0 && (
          <p className="text-xs font-medium text-success">Проблем не найдено — можно публиковать.</p>
        )}
        {issues && issues.length > 0 && (
          <ul className="space-y-1.5 text-xs">
            {issues.map((issue, i) => (
              <li key={i}>
                {issue.blockId ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectBlock(issue.blockId!);
                      setOpen(false);
                    }}
                    className="text-left text-primary hover:underline"
                  >
                    <span className="font-medium">{VALIDATION_ISSUE_LABELS[issue.code]}:</span>{" "}
                    {issue.message}
                  </button>
                ) : (
                  <span>
                    <span className="font-medium">{VALIDATION_ISSUE_LABELS[issue.code]}:</span>{" "}
                    {issue.message}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

const LAYOUT_LABELS: Record<MaterialLayout, string> = {
  slides: "Слайдами",
  scroll: "Одной страницей",
};

function SettingsMenu({
  settings,
  onChange,
}: {
  settings: MaterialSettings;
  onChange: (patch: Partial<MaterialSettings>) => void;
}) {
  return (
    <Popover>
      <SimpleTooltip content="Настройки материала">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Настройки">
            <Settings2 aria-hidden />
          </Button>
        </PopoverTrigger>
      </SimpleTooltip>
      <PopoverContent align="end" className="w-72 space-y-3">
        <p className="text-xs font-semibold text-muted-foreground">Настройки материала</p>
        <label className="flex flex-col gap-1.5">
          <FieldLabel>Как проходить</FieldLabel>
          <Select
            value={settings.layout}
            onValueChange={(v) => onChange({ layout: v as MaterialLayout })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(LAYOUT_LABELS) as MaterialLayout[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {LAYOUT_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        {/* «Перемешивать блоки», «Показ обратной связи» и «Число попыток» скрыты:
            поля есть в схеме материала (settings.shuffleBlocks / showFeedback /
            attemptsAllowed) и сохраняются, но задание их пока не применяет —
            сдача одна, порядок блоков и обратная связь общие. Вернуть
            переключатели вместе с реализацией в activities/service.ts. */}
      </PopoverContent>
    </Popover>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-xs font-medium text-muted-foreground">{children}</span>;
}

