import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Link2,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  LessonAttendance,
  LessonMaterial,
  LessonSettings,
  LessonSummary,
  MaterialSummary,
  UserResponse,
} from "@school/shared";
import { defaultLessonSettings } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAuthStore } from "@/shared/auth-store";
import { useAsync } from "@/shared/hooks/use-async";
import { ApiError } from "@/shared/api-client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { EmptyState } from "@/shared/ui/empty-state";
import { ErrorState } from "@/shared/ui/error-state";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { PageHeader } from "@/shared/ui/page-header";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";
import { notify } from "@/shared/ui/notify";
import { listMaterials } from "@/features/materials/materials-api.js";
import {
  assignLessonMaterial,
  createLesson,
  deleteLesson,
  getAttendance,
  getPresenceCounts,
  listLessonMaterials,
  listLessons,
  listTeachers,
  rotateJoinLink,
  unassignLessonMaterial,
  updateLesson,
} from "./lessons-api.js";

function joinUrl(joinPath: string): string {
  return `${window.location.origin}${joinPath}`;
}

async function copyJoinLink(joinPath: string) {
  try {
    await navigator.clipboard.writeText(joinUrl(joinPath));
    notify.success("Ссылка для учеников скопирована");
  } catch {
    notify.error("Не удалось скопировать ссылку");
  }
}

function formatSchedule(iso: string | null): string {
  if (!iso) return "Без планового времени";
  return new Date(iso).toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_SETTINGS = defaultLessonSettings();

const SETTINGS_FIELDS: { key: keyof LessonSettings; label: string; hint: string }[] = [
  { key: "autoRecord", label: "Автозапись урока", hint: "Начинать запись при первом входе персонала" },
  { key: "studentsCanDraw", label: "Ученики рисуют на доске", hint: "Без отдельного разрешения учителя" },
  {
    key: "studentsCanSpeak",
    label: "Ученики включают микрофон",
    hint: "Ученики входят с включённым микрофоном, без разрешения учителя",
  },
  {
    key: "studentsCanPublishVideo",
    label: "Ученики включают камеру",
    hint: "Максимум 360p, без отдельного разрешения",
  },
  { key: "studentsCanShareScreen", label: "Ученики показывают экран", hint: "Без отдельного разрешения" },
];

interface LessonFormValue {
  title: string;
  teacherIds: string[];
  scheduledAt: string;
  settings: Partial<LessonSettings>;
}

/** datetime-local ⇄ ISO. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}`;
}

/** «Анна Петрова, Иван Сидоров и ещё 2» — строка аудитории остаётся в одну-две строки. */
function teachersLabel(teachers: { fullName: string }[]): string {
  if (teachers.length === 0) return "—";
  const shown = teachers.slice(0, 2).map((t) => t.fullName).join(", ");
  return teachers.length > 2 ? `${shown} и ещё ${teachers.length - 2}` : shown;
}

/** Учителя аудитории: список с галочками, меню не закрывается после каждого выбора. */
function TeachersPicker({
  teachers,
  value,
  onChange,
}: {
  teachers: UserResponse[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const selected = teachers.filter((t) => value.includes(t.id));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-labelledby="lesson-teachers-label lesson-teachers-value"
          className="flex h-10 w-full items-center justify-between gap-2 rounded-md border border-border bg-card px-3.5 py-2 text-left text-[15px] text-foreground shadow-xs transition-[border-color,box-shadow] focus:outline-none focus-visible:border-primary focus-visible:ring-[3.5px] focus-visible:ring-primary/15"
        >
          <span
            id="lesson-teachers-value"
            className={cn("min-w-0 truncate", selected.length === 0 && "text-muted-foreground")}
          >
            {selected.length === 0 ? "Выберите учителей" : teachersLabel(selected)}
          </span>
          <ChevronDown className="size-4 shrink-0 opacity-50" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(320px,var(--radix-dropdown-menu-content-available-height))] w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
      >
        {teachers.length === 0 ? (
          <div className="px-2 py-1.5 text-sm text-muted-foreground">Нет активных учителей и администраторов</div>
        ) : (
          teachers.map((t) => (
            <DropdownMenuCheckboxItem
              key={t.id}
              checked={value.includes(t.id)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(on) => onChange(on ? [...value, t.id] : value.filter((id) => id !== t.id))}
              className="min-h-10"
            >
              {t.fullName}
              {t.role === "admin" ? " (администратор)" : ""}
            </DropdownMenuCheckboxItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LessonFormDialog({
  open,
  onOpenChange,
  teachers,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  teachers: UserResponse[];
  editing: LessonSummary | null;
  onSaved: (lesson: LessonSummary) => void;
}) {
  const [value, setValue] = useState<LessonFormValue>({
    title: "",
    teacherIds: [],
    scheduledAt: "",
    settings: {},
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setValue(
      editing
        ? {
            title: editing.title,
            // Отключённых учителей в списке выбора нет — не сохраняем их молча.
            teacherIds: editing.teachers.map((t) => t.id).filter((id) => teachers.some((t) => t.id === id)),
            scheduledAt: toLocalInput(editing.scheduledAt),
            settings: { ...editing.settings },
          }
        : // Единственный, кто может вести урок (репетитор-одиночка), — выбран сразу.
          { title: "", teacherIds: teachers.length === 1 ? [teachers[0]!.id] : [], scheduledAt: "", settings: {} },
    );
  }, [open, editing, teachers]);

  async function submit() {
    if (!value.title.trim() || value.teacherIds.length === 0) return;
    setSaving(true);
    setError(null);
    const scheduledAt = value.scheduledAt ? new Date(value.scheduledAt).toISOString() : null;
    try {
      const saved = editing
        ? await updateLesson(editing.id, {
            title: value.title.trim(),
            teacherIds: value.teacherIds,
            scheduledAt,
            settings: value.settings,
          })
        : await createLesson({
            title: value.title.trim(),
            teacherIds: value.teacherIds,
            scheduledAt,
            settings: value.settings,
          });
      onSaved(saved);
      onOpenChange(false);
      notify.success(editing ? "Урок обновлён" : "Урок создан");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить урок");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Настройки урока" : "Новый урок"}</DialogTitle>
          <DialogDescription>
            Постоянная комната. Ученики входят по ссылке, вводя имя.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lesson-title">Название</Label>
            <Input
              id="lesson-title"
              value={value.title}
              onChange={(e) => setValue((v) => ({ ...v, title: e.target.value }))}
              placeholder="Алгебра, 9 класс"
              maxLength={200}
              autoFocus
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label id="lesson-teachers-label">Учителя</Label>
            <TeachersPicker
              teachers={teachers}
              value={value.teacherIds}
              onChange={(teacherIds) => setValue((v) => ({ ...v, teacherIds }))}
            />
            <p className="text-xs text-muted-foreground">
              Каждый ведёт уроки под своим аккаунтом и видит только свои записи.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lesson-when">Плановое время (необязательно)</Label>
            <Input
              id="lesson-when"
              type="datetime-local"
              value={value.scheduledAt}
              onChange={(e) => setValue((v) => ({ ...v, scheduledAt: e.target.value }))}
            />
            <p className="text-xs text-muted-foreground">
              Только метка для сортировки — урок доступен всегда.
            </p>
          </div>

          <fieldset className="flex flex-col gap-2.5 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-semibold text-muted-foreground">
              Права учеников
            </legend>
            {SETTINGS_FIELDS.map(({ key, label, hint }) => (
              <label key={key} className="flex items-start gap-2.5">
                <Checkbox
                  className="mt-0.5"
                  // Действующее значение: несохранённое поле = умолчание схемы.
                  // Раньше пустое поле показывалось «выкл», а сервер применял
                  // умолчание «вкл» (камера, демонстрация).
                  checked={Boolean(value.settings[key] ?? DEFAULT_SETTINGS[key])}
                  onCheckedChange={(c) =>
                    setValue((v) => ({ ...v, settings: { ...v.settings, [key]: c === true } }))
                  }
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">{label}</span>
                  <span className="block text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {error ? (
            <p className="text-sm font-medium text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button onClick={submit} loading={saving} disabled={!value.title.trim() || value.teacherIds.length === 0}>
            {editing ? "Сохранить" : "Создать урок"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function AttendanceDialog({
  lesson,
  onClose,
}: {
  lesson: LessonSummary | null;
  onClose: () => void;
}) {
  const [data, setData] = useState<LessonAttendance | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!lesson) return;
    setData(null);
    setError(null);
    getAttendance(lesson.id)
      .then(setData)
      .catch(() => setError("Не удалось загрузить журнал"));
  }, [lesson]);

  return (
    <Dialog open={Boolean(lesson)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Журнал посещений</DialogTitle>
          <DialogDescription>{lesson?.title}</DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !data ? (
          <div className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : data.rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Ещё никто не входил</p>
        ) : (
          <div className="max-h-[55vh] overflow-y-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-secondary text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Имя</th>
                  <th className="px-3 py-2 text-left font-medium">Вход</th>
                  <th className="px-3 py-2 text-left font-medium">Выход</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.participantId} className="border-t border-border">
                    <td className="px-3 py-2">
                      {r.displayName}
                      <span className="ml-1.5 text-xs text-muted-foreground">
                        {r.kind === "staff" ? "· персонал" : "· ученик"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {new Date(r.joinedAt).toLocaleString("ru-RU", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {r.leftAt
                        ? new Date(r.leftAt).toLocaleTimeString("ru-RU", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function LessonMaterialsDialog({
  lesson,
  onClose,
}: {
  lesson: LessonSummary | null;
  onClose: () => void;
}) {
  const [items, setItems] = useState<LessonMaterial[] | null>(null);
  const [available, setAvailable] = useState<MaterialSummary[] | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!lesson) return;
    setItems(null);
    setAvailable(null);
    setSelected("");
    setError(null);
    Promise.all([listLessonMaterials(lesson.id), listMaterials({ status: "published" })])
      .then(([materials, library]) => {
        setItems(materials.items);
        setAvailable(library.items);
      })
      .catch(() => setError("Не удалось загрузить материалы"));
  }, [lesson]);

  const assignedIds = useMemo(() => new Set((items ?? []).map((m) => m.materialId)), [items]);
  const options = useMemo(
    () => (available ?? []).filter((m) => !assignedIds.has(m.id)),
    [available, assignedIds],
  );

  async function add() {
    if (!lesson || !selected) return;
    setBusy(true);
    try {
      const res = await assignLessonMaterial(lesson.id, selected);
      setItems(res.items);
      setSelected("");
    } catch {
      notify.error("Не удалось назначить материал");
    } finally {
      setBusy(false);
    }
  }

  async function remove(materialId: string) {
    if (!lesson) return;
    setBusy(true);
    try {
      await unassignLessonMaterial(lesson.id, materialId);
      setItems((prev) => (prev ?? []).filter((m) => m.materialId !== materialId));
    } catch {
      notify.error("Не удалось снять материал");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(lesson)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Материалы урока</DialogTitle>
          <DialogDescription>
            {lesson?.title} — ученики увидят их по ссылке урока
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !items || !available ? (
          <div className="flex flex-col gap-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {items.length === 0 ? (
              <p className="py-2 text-center text-sm text-muted-foreground">
                Материалы не назначены
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {items.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                  >
                    <div className="min-w-0">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {m.materialTitle}
                      </span>
                      <span className="block text-xs text-muted-foreground">{m.subject}</span>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Снять материал"
                      disabled={busy}
                      onClick={() => void remove(m.materialId)}
                    >
                      <X aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex items-center gap-2">
              <Select value={selected} onValueChange={setSelected}>
                <SelectTrigger className="flex-1">
                  <SelectValue placeholder="Добавить материал" />
                </SelectTrigger>
                <SelectContent>
                  {options.length === 0 ? (
                    <div className="px-2 py-1.5 text-sm text-muted-foreground">
                      Нет доступных опубликованных материалов
                    </div>
                  ) : (
                    options.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.title}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              <Button onClick={() => void add()} disabled={!selected || busy}>
                Добавить
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function LessonRow({
  lesson,
  isAdmin,
  presenceCount,
  onEdit,
  onAttendance,
  onMaterials,
  onRotate,
  onDelete,
}: {
  lesson: LessonSummary;
  isAdmin: boolean;
  /** Сколько человек сейчас в комнате урока (Э12 полировка) — `undefined`, пока не подгрузилось. */
  presenceCount: number | undefined;
  onEdit: () => void;
  onAttendance: () => void;
  onMaterials: () => void;
  onRotate: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 items-start">
        <div className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate font-semibold text-foreground">{lesson.title}</span>
            {presenceCount ? (
              <Badge variant="green" className="shrink-0">
                <Users aria-hidden />
                {presenceCount}
              </Badge>
            ) : null}
          </span>
          <div className="mt-0.5 text-sm text-muted-foreground">
            {teachersLabel(lesson.teachers)} · {formatSchedule(lesson.scheduledAt)}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => void copyJoinLink(lesson.joinPath)}>
          <Link2 aria-hidden />
          Ссылка
        </Button>
        <Button asChild size="sm" variant="secondary">
          <Link to={`/lessons/${lesson.id}/room`}>
            Войти
            <ArrowRight aria-hidden />
          </Link>
        </Button>
        {isAdmin ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" aria-label="Действия с уроком">
                <MoreVertical aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil aria-hidden />
                Переименовать и настройки
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onAttendance}>
                <Users aria-hidden />
                Журнал посещений
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onMaterials}>
                <BookOpen aria-hidden />
                Материалы урока
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onRotate}>
                <RefreshCw aria-hidden />
                Перевыпустить ссылку
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={onDelete}
                className="text-destructive focus:bg-destructive/10 focus:text-destructive"
              >
                <Trash2 aria-hidden />
                Удалить урок
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </li>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

export function LessonsListPage() {
  const role = useAuthStore((s) => s.user?.role);
  const isAdmin = role === "admin";

  const { data, error, loading, reload, setData } = useAsync(() => listLessons(), []);
  const teachersAsync = useAsync(() => (isAdmin ? listTeachers() : Promise.resolve([])), [isAdmin]);
  const teachers = useMemo(() => teachersAsync.data ?? [], [teachersAsync.data]);

  // Э12 полировка: «сколько человек в комнате» — отдельным лёгким запросом,
  // чтобы не тормозить основной список уроков.
  const lessonIdsKey = data?.items.map((l) => l.id).join(",") ?? "";
  const presenceAsync = useAsync(
    () => getPresenceCounts(lessonIdsKey ? lessonIdsKey.split(",") : []),
    [lessonIdsKey],
  );
  const presence = presenceAsync.data ?? {};

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<LessonSummary | null>(null);
  const [attendanceFor, setAttendanceFor] = useState<LessonSummary | null>(null);
  const [materialsFor, setMaterialsFor] = useState<LessonSummary | null>(null);
  const [rotateFor, setRotateFor] = useState<LessonSummary | null>(null);
  const [deleteFor, setDeleteFor] = useState<LessonSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const upsertLocal = useCallback(
    (lesson: LessonSummary) =>
      setData((prev) => {
        const items = prev?.items ?? [];
        const exists = items.some((l) => l.id === lesson.id);
        return { items: exists ? items.map((l) => (l.id === lesson.id ? lesson : l)) : [lesson, ...items] };
      }),
    [setData],
  );

  async function confirmRotate() {
    if (!rotateFor) return;
    setBusy(true);
    try {
      const link = await rotateJoinLink(rotateFor.id);
      upsertLocal({ ...rotateFor, joinToken: link.joinToken, joinPath: link.joinPath });
      notify.success("Ссылка перевыпущена — старая больше не работает");
      setRotateFor(null);
    } catch {
      notify.error("Не удалось перевыпустить ссылку");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteFor) return;
    setBusy(true);
    try {
      await deleteLesson(deleteFor.id);
      setData((prev) => ({ items: (prev?.items ?? []).filter((l) => l.id !== deleteFor.id) }));
      notify.success("Урок удалён");
      setDeleteFor(null);
    } catch {
      notify.error("Не удалось удалить урок");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Уроки"
        subtitle="Постоянные комнаты уроков и ссылки для учеников"
        actions={
          isAdmin ? (
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus aria-hidden />
              Создать урок
            </Button>
          ) : undefined
        }
      />

      {loading ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card shadow-xs">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-3.5 px-4 py-3.5">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-64" />
              </div>
              <Skeleton className="h-8 w-20 rounded-md" />
            </li>
          ))}
        </ul>
      ) : error ? (
        <ErrorState description={error} onRetry={reload} />
      ) : data && data.items.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card shadow-xs">
          {data.items.map((lesson) => (
            <LessonRow
              key={lesson.id}
              lesson={lesson}
              isAdmin={isAdmin}
              presenceCount={presence[lesson.id]}
              onEdit={() => {
                setEditing(lesson);
                setFormOpen(true);
              }}
              onAttendance={() => setAttendanceFor(lesson)}
              onMaterials={() => setMaterialsFor(lesson)}
              onRotate={() => setRotateFor(lesson)}
              onDelete={() => setDeleteFor(lesson)}
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={CalendarDays}
          title="Уроков пока нет"
          description={
            isAdmin
              ? "Создайте первый урок — получите ссылку, которую можно раздать ученикам."
              : "Уроки создаёт администратор."
          }
          action={
            isAdmin ? (
              <Button
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus aria-hidden />
                Создать урок
              </Button>
            ) : undefined
          }
        />
      )}

      {isAdmin ? (
        <>
          <LessonFormDialog
            open={formOpen}
            onOpenChange={setFormOpen}
            teachers={teachers}
            editing={editing}
            onSaved={upsertLocal}
          />
          <AttendanceDialog lesson={attendanceFor} onClose={() => setAttendanceFor(null)} />
          <LessonMaterialsDialog lesson={materialsFor} onClose={() => setMaterialsFor(null)} />

          <AlertDialog open={Boolean(rotateFor)} onOpenChange={(v) => !v && setRotateFor(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Перевыпустить ссылку урока?</AlertDialogTitle>
                <AlertDialogDescription>
                  Текущая ссылка «{rotateFor?.title}» перестанет работать сразу. Ученикам и учителю
                  нужно будет раздать новую.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Отмена</AlertDialogCancel>
                <AlertDialogAction onClick={confirmRotate} disabled={busy}>
                  Перевыпустить
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog open={Boolean(deleteFor)} onOpenChange={(v) => !v && setDeleteFor(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Удалить урок «{deleteFor?.title}»?</AlertDialogTitle>
                <AlertDialogDescription>
                  Комната, доска, журнал посещений и назначенные материалы будут удалены. Действие
                  необратимо.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Отмена</AlertDialogCancel>
                <AlertDialogAction
                  onClick={confirmDelete}
                  disabled={busy}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  Удалить
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : null}
    </div>
  );
}
