import { z } from "zod";
import { canvasImageMimeTypeSchema } from "./canvas.js";

/**
 * Формат интерактивных материалов (Э8.1, §6 ТЗ). Материал — версионируемый
 * JSON-документ (`materials`/`material_versions`, Э8.2, ещё не сделаны) —
 * линейный список блоков: контентные (§6.2) и вопросы (§6.3). Схемы здесь —
 * контракт, единый для фронта (плеер, Э8.4/8.5) и бэка (движок проверки,
 * Э8.3) — «сначала схемы, потом всё остальное» (§ «Как работать» CLAUDE.md).
 *
 * MVP-приоритет — ровно 10 типов взаимодействия (★ в таблице §6.3 ТЗ), не
 * все 22: `single_choice`, `multiple_choice`, `true_false`, `text_input`,
 * `numeric_input`, `open_answer`, `cloze_dropdown`, `cloze_text`, `matching`,
 * `ordering` (стоп-лист Э8: «НЕ делать типы 11–22»).
 *
 * **Ключи ответов никогда не уходят на клиент до сабмита** (§ «Железные
 * правила» CLAUDE.md) — `stripInteractionAnswerKey` ниже единственная точка,
 * которая решает, что можно показать ученику. Схемы `*InteractionSchema` в
 * этом файле — ПОЛНЫЕ (с ключом ответа), они живут только на сервере
 * (БД, движок проверки); их нельзя отдавать в ответах API до сабмита as-is.
 */

// ─── Контентные блоки (§6.2 ТЗ) — сами по себе не содержат секретов ────────

export const richTextBlockSchema = z.object({
  type: z.literal("rich_text"),
  id: z.string().min(1),
  html: z.string(),
});

export const imageBlockSchema = z.object({
  type: z.literal("image"),
  id: z.string().min(1),
  assetId: z.string().min(1),
  caption: z.string().optional(),
  zoomable: z.boolean().default(false),
});

export const videoBlockSchema = z.object({
  type: z.literal("video"),
  id: z.string().min(1),
  assetId: z.string().min(1),
  posterAssetId: z.string().optional(),
});

export const audioBlockSchema = z.object({
  type: z.literal("audio"),
  id: z.string().min(1),
  assetId: z.string().min(1),
  transcript: z.string().optional(),
});

export const formulaBlockSchema = z.object({
  type: z.literal("formula"),
  id: z.string().min(1),
  latex: z.string().min(1),
});

export const tableBlockSchema = z.object({
  type: z.literal("table"),
  id: z.string().min(1),
  rows: z.array(z.array(z.string())),
});

export const calloutBlockSchema = z.object({
  type: z.literal("callout"),
  id: z.string().min(1),
  variant: z.enum(["note", "warning", "example"]),
  html: z.string(),
});

/**
 * Спойлер — свёрнутый по умолчанию блок («Показать решение», «Показать
 * перевод»). НЕ ключ ответа (§ «Железные правила» CLAUDE.md касается
 * только `interaction` вопросов) — просто содержимое, которое ученик
 * раскрывает сам; `stripMaterialAnswerKeys` контентные блоки не трогает,
 * спойлер уходит ученику как есть, включая `html`.
 */
export const spoilerBlockSchema = z.object({
  type: z.literal("spoiler"),
  id: z.string().min(1),
  title: z.string().min(1),
  html: z.string(),
});

export const embedBlockSchema = z.object({
  type: z.literal("embed"),
  id: z.string().min(1),
  provider: z.enum(["geogebra", "desmos", "jsxgraph"]),
  config: z.record(z.string(), z.unknown()),
});

export const pageBreakBlockSchema = z.object({
  type: z.literal("page_break"),
  id: z.string().min(1),
});

export const contentBlockSchema = z.discriminatedUnion("type", [
  richTextBlockSchema,
  imageBlockSchema,
  videoBlockSchema,
  audioBlockSchema,
  formulaBlockSchema,
  tableBlockSchema,
  calloutBlockSchema,
  spoilerBlockSchema,
  embedBlockSchema,
  pageBreakBlockSchema,
]);
export type ContentBlock = z.infer<typeof contentBlockSchema>;

// ─── Типы взаимодействия (§6.3 ТЗ) — ПОЛНЫЕ, содержат ключ ответа ──────────

export const choiceOptionSchema = z.object({
  id: z.string().min(1),
  html: z.string(),
  correct: z.boolean(),
});

export const singleChoiceInteractionSchema = z.object({
  type: z.literal("single_choice"),
  shuffle: z.boolean().default(false),
  options: z.array(choiceOptionSchema).min(2),
});

export const multipleChoiceInteractionSchema = z.object({
  type: z.literal("multiple_choice"),
  shuffle: z.boolean().default(false),
  options: z.array(choiceOptionSchema).min(2),
});

export const trueFalseInteractionSchema = z.object({
  type: z.literal("true_false"),
  correct: z.boolean(),
});

/** exact — посимвольно; normalized — регистр/пробелы по флагам ниже; regex — `value` как регулярное выражение. */
export const textMatchModeSchema = z.enum(["exact", "normalized", "regex"]);
export const textMatchRuleSchema = z.object({
  value: z.string(),
  match: textMatchModeSchema,
});
export type TextMatchRule = z.infer<typeof textMatchRuleSchema>;

export const textInputInteractionSchema = z.object({
  type: z.literal("text_input"),
  answers: z.array(textMatchRuleSchema).min(1),
  caseSensitive: z.boolean().default(false),
  trimWhitespace: z.boolean().default(true),
  /** Расстояние Левенштейна, при котором ответ всё ещё считается верным (опечатки). 0 — точное совпадение. */
  typoTolerance: z.number().int().min(0).default(0),
});

export const numericToleranceSchema = z.object({
  kind: z.enum(["absolute", "relative", "percent"]),
  value: z.number().nonnegative(),
});

export const numericInputInteractionSchema = z.object({
  type: z.literal("numeric_input"),
  value: z.number(),
  tolerance: numericToleranceSchema,
  unit: z.string().optional(),
  unitRequired: z.boolean().default(false),
});

export const rubricCriterionSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  points: z.number().nonnegative(),
});
export type RubricCriterion = z.infer<typeof rubricCriterionSchema>;

export const openAnswerInteractionSchema = z.object({
  type: z.literal("open_answer"),
  maxLength: z.number().int().positive(),
  allowAttachments: z.boolean().default(false),
  rubric: z.array(rubricCriterionSchema).min(1),
});

export const clozeDropdownGapSchema = z.object({
  options: z.array(z.string()).min(2),
  correct: z.string(),
});
export const clozeDropdownInteractionSchema = z.object({
  type: z.literal("cloze_dropdown"),
  /** Текст с плейсхолдерами `{{gapId}}`, ключи которых соответствуют `gaps`. */
  template: z.string().min(1),
  gaps: z.record(z.string(), clozeDropdownGapSchema),
});

export const clozeTextGapSchema = z.object({
  answers: z.array(textMatchRuleSchema).min(1),
  caseSensitive: z.boolean().default(false),
  trimWhitespace: z.boolean().default(true),
  typoTolerance: z.number().int().min(0).default(0),
});
export const clozeTextInteractionSchema = z.object({
  type: z.literal("cloze_text"),
  template: z.string().min(1),
  gaps: z.record(z.string(), clozeTextGapSchema),
});

export const matchingItemSchema = z.object({ id: z.string().min(1), html: z.string() });
export const matchingInteractionSchema = z.object({
  type: z.literal("matching"),
  left: z.array(matchingItemSchema).min(1),
  right: z.array(matchingItemSchema).min(1),
  /** Правильные пары `[leftId, rightId]`. */
  pairs: z.array(z.tuple([z.string(), z.string()])).min(1),
  scoring: z.enum(["all_or_nothing", "partial"]),
  /** id элементов `right` без пары — усложняют угадывание. */
  distractors: z.array(z.string()).default([]),
});

export const orderingItemSchema = z.object({ id: z.string().min(1), html: z.string() });
export const orderingInteractionSchema = z.object({
  type: z.literal("ordering"),
  /**
   * ПОРЯДОК ЭЛЕМЕНТОВ В МАССИВЕ — И ЕСТЬ ПРАВИЛЬНЫЙ ОТВЕТ (как `left`/`right`
   * у `matching`, отдельного поля-ключа нет). Поэтому `stripInteractionAnswerKey`
   * ниже ОБЯЗАН перемешать `items` перед отправкой ученику — отдать их as-is
   * значит напрямую показать ответ в самом порядке массива.
   */
  items: z.array(orderingItemSchema).min(2),
});

/**
 * Тип 11 из §6.3 ТЗ (`categorize`) — за стоп-листом Э8 («НЕ делать типы
 * 11–22»), добавлен по прямому запросу пользователя (Э13, доп.
 * «внедряй всё» — интерактив не только по математике). §6.4 ТЗ уже
 * называет формулу частичных баллов для него («для… `categorize`… `max(0,
 * (верных − неверных) / всего)`»), так что это не самодеятельность —
 * достройка того, что ТЗ уже описывало, но откладывало.
 *
 * Ключ ответа — `categoryId` на каждом элементе (белый список в
 * `stripInteractionAnswerKey` ниже его вырезает). Не размещённый учеником
 * элемент (`response.values[itemId] == null`) не засчитывается ни в
 * верные, ни в неверные — тот же принцип, что у пропусков `cloze_*`.
 */
export const categorizeCategorySchema = z.object({ id: z.string().min(1), label: z.string().min(1) });
export const categorizeItemSchema = z.object({
  id: z.string().min(1),
  html: z.string(),
  categoryId: z.string().min(1),
});
export const categorizeInteractionSchema = z.object({
  type: z.literal("categorize"),
  shuffle: z.boolean().default(false),
  categories: z.array(categorizeCategorySchema).min(2),
  items: z.array(categorizeItemSchema).min(2),
});

/**
 * Тип 14 из §6.3 ТЗ (`highlight_text`) — «выделить фрагменты в тексте
 * (части речи, ошибки)». Как и `categorize`, за стоп-листом Э8, добавлен
 * по прямому запросу пользователя (Э13, доп. 3 «внедряй всё»).
 *
 * Модель — КАЖДОЕ слово/фрагмент текста является отдельным кликабельным
 * токеном (`tokens`, порядок = порядок в тексте), `correct` различает
 * «это одно из искомых слов» (глагол, ошибка, …) от «это отвлекающее
 * слово» — та же семантика, что `choiceOptionSchema.correct` у
 * `multiple_choice`, только по словам текста, а не по вариантам ответа.
 * Ключ ответа — `correct` на каждом токене; `stripInteractionAnswerKey`
 * ниже его вырезает, оставляя только `id`/`text`.
 */
export const highlightTextTokenSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  correct: z.boolean(),
});
export const highlightTextInteractionSchema = z.object({
  type: z.literal("highlight_text"),
  tokens: z.array(highlightTextTokenSchema).min(2),
});

/**
 * Тип 16 из §6.3 ТЗ (`table_fill`) — «заполнить ячейки таблицы». Таблица
 * — сетка ячеек, каждая либо `static` (текст, не редактируется учеником),
 * либо `input` (поле ответа с правилами сравнения — та же модель, что
 * `cloze_text` гэп, `textMatchRuleSchema`). Ключ ответа — `answers` на
 * `input`-ячейках; `stripInteractionAnswerKey` оставляет только `id`.
 */
export const tableFillCellSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("static"), text: z.string() }),
  z.object({
    kind: z.literal("input"),
    id: z.string().min(1),
    answers: z.array(textMatchRuleSchema).min(1),
    caseSensitive: z.boolean().default(false),
    trimWhitespace: z.boolean().default(true),
    typoTolerance: z.number().int().min(0).default(0),
  }),
]);
export type TableFillCell = z.infer<typeof tableFillCellSchema>;
export const tableFillInteractionSchema = z.object({
  type: z.literal("table_fill"),
  rows: z.array(z.array(tableFillCellSchema).min(1)).min(1),
});

export const questionInteractionSchema = z.discriminatedUnion("type", [
  singleChoiceInteractionSchema,
  multipleChoiceInteractionSchema,
  trueFalseInteractionSchema,
  textInputInteractionSchema,
  numericInputInteractionSchema,
  openAnswerInteractionSchema,
  clozeDropdownInteractionSchema,
  clozeTextInteractionSchema,
  matchingInteractionSchema,
  orderingInteractionSchema,
  categorizeInteractionSchema,
  highlightTextInteractionSchema,
  tableFillInteractionSchema,
]);
export type QuestionInteraction = z.infer<typeof questionInteractionSchema>;
export type InteractionType = QuestionInteraction["type"];

// ─── Блок-вопрос (§6.3 ТЗ, «общая обёртка вопроса») ────────────────────────

export const richTextFragmentSchema = z.object({ html: z.string() });

export const questionBlockSchema = z.object({
  type: z.literal("question"),
  id: z.string().min(1),
  prompt: richTextFragmentSchema,
  points: z.number().nonnegative(),
  hint: richTextFragmentSchema.optional(),
  feedback: z
    .object({
      correct: richTextFragmentSchema.optional(),
      incorrect: richTextFragmentSchema.optional(),
    })
    .optional(),
  interaction: questionInteractionSchema,
});
export type QuestionBlock = z.infer<typeof questionBlockSchema>;

export const materialBlockSchema = z.discriminatedUnion("type", [
  ...contentBlockSchema.options,
  questionBlockSchema,
]);
export type MaterialBlock = z.infer<typeof materialBlockSchema>;

// ─── Материал целиком (§6.1 ТЗ) ────────────────────────────────────────────

/** never — не показывать вовсе; immediate — сразу после ответа на вопрос; after_submit — после сдачи всей работы; after_deadline — после дедлайна (Э8.6). */
export const showFeedbackSchema = z.enum(["never", "immediate", "after_submit", "after_deadline"]);
export type ShowFeedback = z.infer<typeof showFeedbackSchema>;

/**
 * Как ученик проходит материал (запрос пользователя, доп. Э13):
 *  - `slides` — материал разбит на слайды (по `page_break` + авторазбивка,
 *    см. `paginateMaterial`), ученик переключается между ними; учитель на
 *    уроке открывает материал ученика на том слайде, где ученик сейчас;
 *  - `scroll` — прежнее поведение: одна страница с прокруткой.
 *
 * Дефолт — `slides` (новый принцип работы материалов). Материалы Э8–Э13 без
 * этого поля читаются как `slides` — `page_break` у них обычно нет, значит
 * работает авторазбивка; кому нужно прежнее — переключают в настройках.
 */
export const materialLayoutSchema = z.enum(["scroll", "slides"]);
export type MaterialLayout = z.infer<typeof materialLayoutSchema>;

export const materialSettingsSchema = z.object({
  shuffleBlocks: z.boolean().default(false),
  showFeedback: showFeedbackSchema.default("after_submit"),
  attemptsAllowed: z.number().int().positive().default(1),
  /** Доля от максимального балла (0..1) для «зачёта» — используется в отчётах Э8.9, не блокирует сдачу. */
  passingScore: z.number().min(0).max(1).optional(),
  /** Слайды или прокрутка (доп. Э13). Дефолт — `slides`. */
  layout: materialLayoutSchema.default("slides"),
});
export type MaterialSettings = z.infer<typeof materialSettingsSchema>;

/**
 * Группа блоков, вставленная в редакторе из «конструкции»-шаблона (Э13,
 * `material-templates.ts`). ЧИСТО РЕДАКТОРСКАЯ метаданность: показывает
 * методисту, что эти блоки пришли из одного шаблона (визуальная рамка,
 * сворачивание, «разгруппировать»). Материал остаётся плоским списком
 * блоков — плеер и движок проверки `groups` игнорируют, а
 * `stripMaterialAnswerKeys` их вообще не отдаёт ученику. `blockIds`
 * ссылаются на `blocks[].id`; порядок и непрерывность группы
 * поддерживает редактор, схема этого не гарантирует.
 */
export const materialBlockGroupSchema = z.object({
  id: z.string().min(1),
  templateId: z.string().min(1),
  label: z.string().min(1),
  blockIds: z.array(z.string().min(1)).min(1),
});
export type MaterialBlockGroup = z.infer<typeof materialBlockGroupSchema>;

export const materialSchema = z.object({
  id: z.string().min(1),
  /** Версия ФОРМАТА JSON (эта схема), не версия содержимого материала (`material_versions`, Э8.2/Э9.8). */
  schemaVersion: z.literal(1),
  title: z.string().min(1),
  subject: z.string().min(1),
  grades: z.array(z.number().int().positive()).min(1),
  /**
   * Тема — третий уровень дерева библиотеки «предмет → класс → тема» (Э9.1,
   * §7.2 ТЗ). Опционально (не `.min(1)`-обязательное поле, а optional) —
   * это НЕ ломает существующие фикстуры материалов Э8 (табличные тесты
   * движка проверки, `activities/service.test.ts`), у которых темы никогда
   * не было; в библиотеке такие материалы попадают в узел «Без темы».
   */
  topic: z.string().min(1).optional(),
  tags: z.array(z.string()).default([]),
  estimatedMinutes: z.number().int().positive().optional(),
  settings: materialSettingsSchema,
  blocks: z.array(materialBlockSchema),
  /**
   * Редакторские группы блоков из шаблонов-конструкций (Э13). Не влияют на
   * прохождение материала учеником — см. `materialBlockGroupSchema`.
   * `.default([])` — материалы Э8–Э12 без этого поля читаются как есть.
   */
  groups: z.array(materialBlockGroupSchema).default([]),
});
export type Material = z.infer<typeof materialSchema>;

// ─── Библиотека материалов (Э9.1, §7.2/§8 ТЗ) ──────────────────────────────
// `title`/`subject`/`grades`/`topic` живут в `material_versions.content`
// (единственный источник правды, см. `materialSchema` выше) — таблица
// `materials` их ДЕНОРМАЛИЗУЕТ на верхний уровень при записи версии, чтобы
// экран библиотеки мог фильтровать/искать без сканирования jsonb каждой
// версии каждого материала школы. Эти схемы описывают именно кэш, не
// содержимое.

/**
 * draft — черновик, виден только автору (+ admin/methodist); review — отдан
 * на ревью методисту/админу; published — виден всей школе (§4.2 ТЗ:
 * «учитель создаёт материалы только в личной папке, без публикации в общую
 * библиотеку» — публикует только admin/methodist). Переходы между статусами
 * (сам workflow публикации) — Э9.8, здесь только сам статус как атрибут
 * фильтрации библиотеки.
 */
export const materialStatusSchema = z.enum(["draft", "review", "published"]);
export type MaterialStatus = z.infer<typeof materialStatusSchema>;

/** Одна строка библиотеки (`GET /materials`) — без содержимого/блоков, только карточка. */
export const materialSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  subject: z.string(),
  grades: z.array(z.number().int().positive()),
  topic: z.string().nullable(),
  status: materialStatusSchema,
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Архив методиста: когда убран из библиотеки; `null` — в библиотеке. */
  archivedAt: z.string().nullable().optional(),
  /** Опубликован, и поверх уже копятся неопубликованные правки. */
  hasPendingEdits: z.boolean().optional(),
});
export type MaterialSummary = z.infer<typeof materialSummarySchema>;

/** Сколько дней материал лежит в архиве, прежде чем уборка его удалит (если он не выдавался на уроках). */
export const MATERIAL_ARCHIVE_DAYS = 30;

/** Ответ `POST /materials/:id/archive` и `/restore`. */
export const materialArchiveResultSchema = z.object({ archivedAt: z.string().nullable() });
export type MaterialArchiveResult = z.infer<typeof materialArchiveResultSchema>;

/** Фиксированный список предметов библиотеки «Матиса» (решение владельца 2026-12-12) + «Другое» своим словом. */
export const SCHOOL_SUBJECTS = [
  "Математика",
  "Алгебра",
  "Геометрия",
  "Русский язык",
  "Литература",
  "Английский язык",
  "Физика",
  "Химия",
  "Биология",
  "География",
  "История",
  "Обществознание",
  "Информатика",
  "Окружающий мир",
] as const;

/**
 * Ответ `POST /materials` (Э9.10, §8 ТЗ — создание материала, до сих пор
 * заводившегося только seed-скриптом, задел на шаблоны «методист не
 * начинает с чистого листа», §7.1 ТЗ п.5). Тело запроса — `materialSchema`
 * целиком (тот же контракт, что и `PUT /materials/:id`): фронт уже строит
 * валидный `Material` при выборе шаблона/пустого материала, второй урезанной
 * схемы «только метаданные для создания» не требуется.
 */
export const createMaterialResultSchema = z.object({ materialId: z.string() });
export type CreateMaterialResult = z.infer<typeof createMaterialResultSchema>;

/**
 * Откуда материал в библиотеке: `school` — своего пространства (как было
 * всегда), `platform` — опубликованные материалы сервиса «Матис», общие для
 * всех пространств (служебное пространство `kind: "platform"`).
 */
export const materialSourceSchema = z.enum(["school", "platform", "space"]);
export type MaterialSource = z.infer<typeof materialSourceSchema>;

/**
 * Ответ `GET /materials/sources` — вкладки библиотеки. `platform` есть,
 * если библиотека «Матиса» заведена и открыта тарифом пространства (Э15.5); `school` — только если в своём
 * пространстве есть материалы, видимые этому пользователю (учителю —
 * опубликованные). `label` — «Матис» или название пространства.
 */
export const materialSourcesResponseSchema = z.object({
  items: z.array(
    z.object({
      source: materialSourceSchema,
      label: z.string(),
      count: z.number().int().nonnegative(),
      /** `space` — другое пространство, где состоит пользователь (2026-12-12). */
      schoolId: z.string().optional(),
    }),
  ),
});
export type MaterialSourcesResponse = z.infer<typeof materialSourcesResponseSchema>;

/** Querystring `GET /materials` (§8 ТЗ: `?subject=&grade=&q=&status=`) + `topic` дерева (Э9.1) + `source` (по умолчанию `school`). */
export const listMaterialsQuerySchema = z.object({
  source: materialSourceSchema.optional(),
  subject: z.string().min(1).optional(),
  grade: z.coerce.number().int().positive().optional(),
  topic: z.string().min(1).optional(),
  q: z.string().min(1).optional(),
  status: materialStatusSchema.optional(),
  /** `source: "space"` — из какого пространства пользователя. */
  spaceId: z.string().uuid().optional(),
  /** `true` — только архив (видят авторы); по умолчанию архив скрыт. */
  archived: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
});
export type ListMaterialsQuery = z.infer<typeof listMaterialsQuerySchema>;

/**
 * Ответ `GET /materials/:id` (Э9.2, §7.2 ТЗ «Редактор материала») — полное
 * содержимое версии, С КЛЮЧАМИ ОТВЕТОВ (`material: materialSchema`, не
 * `PublicMaterial`). Это не нарушает «Ключи ответов… никогда не уходят на
 * клиент до сабмита» (CLAUDE.md) — тот запрет про УЧЕНИКА; методист/учитель
 * — автор/владелец контента, им ключ виден по определению (тот же принцип
 * уже применён в `ActivityReview.material`, Э8.10). Видимость по роли — та
 * же «личная папка» учителя, что и в `GET /materials` (Э9.1): проверяется
 * на сервере, эта схема только про форму ответа.
 */
export const materialDetailSchema = z.object({
  materialId: z.string(),
  versionId: z.string(),
  version: z.number().int().positive(),
  status: materialStatusSchema,
  createdBy: z.string().nullable(),
  material: materialSchema,
  /** Э15.5: материал библиотеки «Матиса», открытый из другого пространства, — только просмотр и копия. */
  fromPlatform: z.boolean().optional(),
  /**
   * Возвращённая версия — та же, что сейчас видит школа (Э9.8,
   * `materials.currentVersionId`)? `false` — либо материал ещё никогда не
   * публиковался (`status !== "published"`), либо поверх публикации уже
   * копится непубличный форк правок (`status === "published"`, но
   * `version` больше, чем у опубликованной) — редактор использует это,
   * чтобы решить, показывать ли кнопку «Опубликовать».
   */
  isCurrent: z.boolean(),
});
export type MaterialDetail = z.infer<typeof materialDetailSchema>;

/**
 * Ответ `PUT /materials/:id` (Э9.3, §8 ТЗ: «обновление черновика») —
 * автосохранение перезаписывает содержимое ТЕКУЩЕЙ версии на месте (версии
 * append-only, Э8.2, но новая версия создаётся только при публикации —
 * Э9.8), поэтому отвечать нечем, кроме факта и времени сохранения.
 */
export const updateMaterialResultSchema = z.object({ savedAt: z.string() });
export type UpdateMaterialResult = z.infer<typeof updateMaterialResultSchema>;

// ─── Версионирование и публикация (Э9.8, §8 ТЗ) ────────────────────────────

/** Ответ `POST /materials/:id/submit-review` и `POST /materials/:id/return-to-draft` — простой флип статуса, без содержимого версии. */
export const materialStatusResultSchema = z.object({ status: materialStatusSchema });
export type MaterialStatusResult = z.infer<typeof materialStatusResultSchema>;

/** Ответ `POST /materials/:id/publish` (§8 ТЗ: «→ новая версия») — версия, которая стала видна школе. */
export const publishMaterialResultSchema = z.object({ version: z.number().int().positive(), versionId: z.string() });
export type PublishMaterialResult = z.infer<typeof publishMaterialResultSchema>;

/** Одна строка `GET /materials/:id/versions` — история версий, без содержимого (для содержимого — `GET /materials/:id?version=`, не в этом срезе, задел). */
export const materialVersionSummarySchema = z.object({
  versionId: z.string(),
  version: z.number().int().positive(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  /** Это ровно та версия, что сейчас видит школа (`materials.currentVersionId`) — не обязательно последняя по номеру: может копиться новый форк поверх. */
  isCurrent: z.boolean(),
});
export type MaterialVersionSummary = z.infer<typeof materialVersionSummarySchema>;

// ─── Медиатека (Э9.7, §7.2 ТЗ) ──────────────────────────────────────────────
// Переиспользуемые вложения `image`/`audio`-блоков (`ContentBlock.assetId`
// выше) — план ограничивает подзадачу «картинки/аудио» (`video` в списке ТЗ
// §7.2 экрана есть, но не в тексте подзадачи Э9.7 ПЛАН.md — транскодирование/
// превью видео решает отдельная задача, здесь сознательно не делается).

/** PNG/JPEG/WebP — тот же список, что уже принят для изображений доски (Э3.10, `canvas.ts`), не новый отдельный. */
export const mediaImageMimeTypeSchema = canvasImageMimeTypeSchema;

/** mp3/wav/ogg/m4a/webm — практический набор форматов, которые отдаёт браузерный `<audio>` без транскодирования. */
export const mediaAudioMimeTypeSchema = z.enum([
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/mp4",
  "audio/webm",
]);

/**
 * mp4/webm — то, что `<video>` играет без транскодирования. Загрузки из
 * редактора пока нет (пикер — только картинки/аудио); видео кладут в
 * медиатеку служебные скрипты (витрина «Матиса»).
 */
export const mediaVideoMimeTypeSchema = z.enum(["video/mp4", "video/webm"]);

export const mediaAssetKindSchema = z.enum(["image", "audio", "video"]);
export type MediaAssetKind = z.infer<typeof mediaAssetKindSchema>;

/** Одна запись медиатеки — карточка в пикере (`GET /materials/media`) и ответ загрузки (`POST /materials/media`). */
export const mediaAssetSchema = z.object({
  id: z.string(),
  kind: mediaAssetKindSchema,
  originalName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  /** HMAC-подписанная ссылка (`storageService.getSignedFileUrl`, §4.1 ТЗ) — не голый `storageKey`, доступ к файлу не должен требовать отдельного похода за подписью на каждый превью в гриде пикера. */
  url: z.string(),
  createdAt: z.string(),
});
export type MediaAsset = z.infer<typeof mediaAssetSchema>;

export const listMediaAssetsQuerySchema = z.object({
  kind: mediaAssetKindSchema.optional(),
});
export type ListMediaAssetsQuery = z.infer<typeof listMediaAssetsQuerySchema>;

/** Ответ `GET /assets/:id/url` (§8 ТЗ) — резолв `assetId` из уже сохранённого блока материала (`image.assetId`/`audio.assetId`) в подписанную ссылку, доступен любой роли (в отличие от листинга/загрузки медиатеки выше) — см. `getMediaAssetUrl`, `materials/media-library.ts`. */
export const assetUrlSchema = z.object({ url: z.string() });
export type AssetUrl = z.infer<typeof assetUrlSchema>;

// ─── Ответы ученика (§6.5 ТЗ, `responses.response`) ────────────────────────
// Форма ответа зеркалит соответствующий interaction — тоже дискриминированное
// объединение по `type`, чтобы движок проверки (Э8.3) мог сузить тип по
// `interaction.type === response.type` без приведений.

export const singleChoiceResponseSchema = z.object({
  type: z.literal("single_choice"),
  selectedOptionId: z.string().nullable(),
});
export const multipleChoiceResponseSchema = z.object({
  type: z.literal("multiple_choice"),
  selectedOptionIds: z.array(z.string()),
});
export const trueFalseResponseSchema = z.object({
  type: z.literal("true_false"),
  value: z.boolean().nullable(),
});
export const textInputResponseSchema = z.object({
  type: z.literal("text_input"),
  value: z.string(),
});
export const numericInputResponseSchema = z.object({
  type: z.literal("numeric_input"),
  value: z.number().nullable(),
  unit: z.string().optional(),
});
export const openAnswerResponseSchema = z.object({
  type: z.literal("open_answer"),
  text: z.string(),
  attachmentIds: z.array(z.string()).default([]),
});
export const clozeDropdownResponseSchema = z.object({
  type: z.literal("cloze_dropdown"),
  /** По ключу gapId — выбранное значение или `null`, если ученик не заполнил пропуск. */
  values: z.record(z.string(), z.string().nullable()),
});
export const clozeTextResponseSchema = z.object({
  type: z.literal("cloze_text"),
  values: z.record(z.string(), z.string()),
});
export const matchingResponseSchema = z.object({
  type: z.literal("matching"),
  pairs: z.array(z.tuple([z.string(), z.string()])),
});
export const orderingResponseSchema = z.object({
  type: z.literal("ordering"),
  order: z.array(z.string()),
});
export const categorizeResponseSchema = z.object({
  type: z.literal("categorize"),
  /** По ключу itemId — id выбранной категории или `null`, если ученик не разместил элемент. */
  values: z.record(z.string(), z.string().nullable()),
});
export const highlightTextResponseSchema = z.object({
  type: z.literal("highlight_text"),
  /** id токенов, которые ученик отметил как искомые. */
  selectedIds: z.array(z.string()),
});
export const tableFillResponseSchema = z.object({
  type: z.literal("table_fill"),
  /** По ключу id `input`-ячейки — введённый учеником текст. */
  values: z.record(z.string(), z.string()),
});

export const questionResponseSchema = z.discriminatedUnion("type", [
  singleChoiceResponseSchema,
  multipleChoiceResponseSchema,
  trueFalseResponseSchema,
  textInputResponseSchema,
  numericInputResponseSchema,
  openAnswerResponseSchema,
  clozeDropdownResponseSchema,
  clozeTextResponseSchema,
  matchingResponseSchema,
  orderingResponseSchema,
  categorizeResponseSchema,
  highlightTextResponseSchema,
  tableFillResponseSchema,
]);
export type QuestionResponse = z.infer<typeof questionResponseSchema>;

/**
 * Результат проверки одного ответа (§6.5 ТЗ, движок проверки — Э8.3, ещё не
 * реализован, это только контракт результата). `correct: null` — типы 6/20/21
 * (ручная проверка, §6.4 ТЗ), ждут `graded_by`/`graded_at`; для остальных —
 * `true`/`false` по формуле частичных баллов (§6.4 ТЗ: `max(0, (верных −
 * неверных) / всего)` для `multiple_choice`/`matching`/`cloze_*`).
 */
export const gradeResultSchema = z.object({
  score: z.number().nonnegative(),
  maxScore: z.number().nonnegative(),
  correct: z.boolean().nullable(),
  autoGraded: z.boolean(),
});
export type GradeResult = z.infer<typeof gradeResultSchema>;

// ─── Сокрытие ключа ответа (§ «Железные правила» CLAUDE.md) ────────────────

/** Простой детерминированный PRNG (mulberry32 поверх строкового seed) — не криптографический, для перемешивания вариантов ответа этого достаточно: seed стабилен на попытку (`attemptId:questionId`), результат воспроизводим при повторной отдаче того же вопроса той же попытке. */
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function next() {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Единственная точка, которая решает, что из `interaction` можно показать
 * ученику ДО сабмита (§ «Железные правила» CLAUDE.md: «Ключи ответов на
 * задания никогда не уходят на клиент до сабмита»). Явный `switch` по
 * каждому типу, а не общий `omit` по дискриминированному объединению —
 * ошибка здесь тихо портит оценки/раскрывает ответ, поэтому каждый case
 * перечисляет БЕЛЫЙ список безопасных полей, а не чёрный список секретных
 * (забытое новое секретное поле в чёрном списке утекло бы по умолчанию;
 * в белом — просто не появится, пока его не добавят явно).
 *
 * `seed` обязателен для `single_choice`/`multiple_choice` с `shuffle: true`
 * и для `ordering` (там перемешивание не опция, а необходимость — порядок
 * элементов в хранении и есть ответ, см. комментарий у `orderingInteractionSchema`).
 * Один и тот же `seed` (например, `` `${attemptId}:${questionId}` ``) даёт
 * одно и то же перемешивание при повторной отдаче — важно для страницы,
 * перезагруженной посреди попытки.
 */
export function stripInteractionAnswerKey(interaction: QuestionInteraction, seed: string) {
  switch (interaction.type) {
    case "single_choice":
    case "multiple_choice": {
      const options = interaction.options.map((o) => ({ id: o.id, html: o.html }));
      return {
        type: interaction.type,
        options: interaction.shuffle ? shuffled(options, seededRandom(seed)) : options,
      };
    }
    case "true_false":
      return { type: interaction.type };
    case "text_input":
      return { type: interaction.type };
    case "numeric_input":
      return { type: interaction.type, unit: interaction.unit, unitRequired: interaction.unitRequired };
    case "open_answer":
      return {
        type: interaction.type,
        maxLength: interaction.maxLength,
        allowAttachments: interaction.allowAttachments,
      };
    case "cloze_dropdown":
      return {
        type: interaction.type,
        template: interaction.template,
        gaps: Object.fromEntries(
          Object.entries(interaction.gaps).map(([gapId, gap]) => [gapId, { options: gap.options }]),
        ),
      };
    case "cloze_text":
      return {
        type: interaction.type,
        template: interaction.template,
        gapIds: Object.keys(interaction.gaps),
      };
    case "matching":
      return {
        type: interaction.type,
        left: interaction.left,
        right: interaction.right,
        distractors: interaction.distractors,
        scoring: interaction.scoring,
      };
    case "ordering":
      return {
        type: interaction.type,
        items: shuffled(interaction.items, seededRandom(seed)),
      };
    case "categorize": {
      const items = interaction.shuffle ? shuffled(interaction.items, seededRandom(seed)) : interaction.items;
      return {
        type: interaction.type,
        categories: interaction.categories,
        items: items.map((i) => ({ id: i.id, html: i.html })),
      };
    }
    case "highlight_text":
      return {
        type: interaction.type,
        tokens: interaction.tokens.map((t) => ({ id: t.id, text: t.text })),
      };
    case "table_fill":
      return {
        type: interaction.type,
        rows: interaction.rows.map((row) =>
          row.map((cell) => (cell.kind === "static" ? cell : { kind: cell.kind, id: cell.id })),
        ),
      };
  }
}
export type PublicQuestionInteraction = ReturnType<typeof stripInteractionAnswerKey>;

/** `question`-блок без ключа ответа — то, что реально уходит ученику до сабмита. `feedback` тоже не отдаётся: раскрывает верный вариант через текст обратной связи (`showFeedback` решает, когда его прислать отдельным запросом, — Э8.6/8.10, ещё не сделаны). */
export function stripQuestionBlockAnswerKey(block: QuestionBlock, seed: string) {
  return {
    type: block.type,
    id: block.id,
    prompt: block.prompt,
    points: block.points,
    hint: block.hint,
    interaction: stripInteractionAnswerKey(block.interaction, `${seed}:${block.id}`),
  };
}
export type PublicQuestionBlock = ReturnType<typeof stripQuestionBlockAnswerKey>;

/** Материал без ключей ответов — контентные блоки не меняются, `question`-блоки проходят через `stripQuestionBlockAnswerKey`. */
export function stripMaterialAnswerKeys(material: Material, seed: string) {
  // `groups` — редакторская метаданность (происхождение блоков из шаблона),
  // ученику не нужна и не отдаётся.
  const { groups: _editorGroups, ...rest } = material;
  return {
    ...rest,
    blocks: material.blocks.map((block) =>
      block.type === "question" ? stripQuestionBlockAnswerKey(block, seed) : block,
    ),
  };
}
export type PublicMaterial = ReturnType<typeof stripMaterialAnswerKeys>;

// ─── Валидатор перед публикацией (Э9.9, §7.2 ТЗ «Валидация») ───────────────

/**
 * `blockId: null` — проблема материала ЦЕЛИКОМ, не одного блока (пока
 * единственный случай — пустой материал, `blocks.length === 0`); везде
 * иначе — id конкретного блока, чтобы редактор мог подсветить/открыть его
 * по клику на проблему.
 */
export const materialValidationIssueSchema = z.object({
  blockId: z.string().nullable(),
  code: z.enum(["material_empty", "empty_content", "no_correct_answer", "zero_points", "broken_asset"]),
  message: z.string(),
});
export type MaterialValidationIssue = z.infer<typeof materialValidationIssueSchema>;

/** `<p></p>`/`<p><br></p>` — то, что Tiptap (Э9.4) оставляет в пустом абзаце; голого `trim() === ""` недостаточно для «содержимого нет». */
function isEmptyHtml(html: string): boolean {
  return html.replace(/<[^>]+>/g, "").trim() === "";
}

function questionHasCorrectAnswer(interaction: QuestionInteraction): boolean {
  switch (interaction.type) {
    case "single_choice":
    case "multiple_choice":
      return interaction.options.some((o) => o.correct);
    case "true_false":
      // `correct` — обязательный boolean, у true/false «нет ответа» структурно невозможно.
      return true;
    case "text_input":
      return interaction.answers.some((a) => a.value.trim() !== "");
    case "numeric_input":
      // `value` — обязательное число (в т.ч. 0 — валидный ответ), «нет ответа» структурно невозможно.
      return true;
    case "open_answer":
      // Критерий проверки — не «правильный ответ» (проверяет учитель вручную), а полезность критерия проверяет отдельно zero_points ниже.
      return true;
    case "cloze_dropdown":
      return Object.values(interaction.gaps).every((gap) => gap.options.includes(gap.correct) && gap.correct !== "");
    case "cloze_text":
      return Object.values(interaction.gaps).every((gap) => gap.answers.some((a) => a.value.trim() !== ""));
    case "matching":
      // `pairs.min(1)` в схеме уже гарантирует хотя бы одну пару.
      return true;
    case "ordering":
      // Порядок массива — сам ответ, «нет ответа» структурно невозможно (см. докстринг `orderingInteractionSchema`).
      return true;
    case "categorize":
      // `categoryId` — обязательное поле каждого элемента (схема), «нет ответа» структурно невозможно.
      return true;
    case "highlight_text":
      return interaction.tokens.some((t) => t.correct);
    case "table_fill": {
      const inputCells = interaction.rows.flat().filter((c) => c.kind === "input");
      return inputCells.length > 0 && inputCells.every((c) => c.answers.some((a) => a.value.trim() !== ""));
    }
  }
}

/**
 * Структурные проверки — то, что можно решить по содержимому самого
 * материала, БЕЗ похода в БД (broken_asset туда не входит намеренно — id
 * файла медиатеки, ссылающийся на реально удалённый файл, проверяется
 * отдельно на сервере, `materials/validation.ts`, `checkBrokenAssets`,
 * там же и комбинируется с этим списком). Чистая функция — используется и
 * бэком (перед публикацией), и фронтом (живой список проблем в редакторе
 * без обращения к серверу на каждый keystroke).
 */
export function validateMaterialContent(material: Material): MaterialValidationIssue[] {
  const issues: MaterialValidationIssue[] = [];

  if (material.blocks.length === 0) {
    issues.push({ blockId: null, code: "material_empty", message: "В материале нет ни одного блока" });
    return issues;
  }

  for (const block of material.blocks) {
    if (block.type === "question") {
      if (isEmptyHtml(block.prompt.html)) {
        issues.push({ blockId: block.id, code: "empty_content", message: "Формулировка вопроса пуста" });
      }
      if (block.points === 0) {
        issues.push({ blockId: block.id, code: "zero_points", message: "За вопрос начисляется 0 баллов" });
      }
      if (!questionHasCorrectAnswer(block.interaction)) {
        issues.push({ blockId: block.id, code: "no_correct_answer", message: "Не указан правильный ответ" });
      }
      continue;
    }
    switch (block.type) {
      case "rich_text":
      case "callout":
      case "spoiler":
        if (isEmptyHtml(block.html)) {
          issues.push({ blockId: block.id, code: "empty_content", message: "Текстовый блок пуст" });
        }
        break;
      case "table":
        if (block.rows.length === 0 || block.rows.every((row) => row.every((cell) => cell.trim() === ""))) {
          issues.push({ blockId: block.id, code: "empty_content", message: "Таблица пуста" });
        }
        break;
      // formula/image/video/audio/embed/page_break — либо структурно не
      // могут быть пустыми (`.min(1)` в схеме, page_break без содержимого
      // по смыслу), либо это broken_asset, не empty_content (image/video/audio).
    }
  }

  return issues;
}

// ─── Разбивка материала на слайды (§6.2 ТЗ — блок `page_break`; доп. Э13) ──
//
// Материал в хранении остаётся ПЛОСКИМ списком блоков (`materialSchema.blocks`
// — от него зависят движок проверки, ответы, разбор, аналитика). «Слайды» —
// это чистая функция поверх того же списка, единый источник правды для
// плеера ученика, превью редактора, вида учителя на уроке и слоя пометок.
// Ничего не персистится: слайд — производное от блоков + настроек.

/** Мягкий потолок вопросов на авто-слайд: дальше следующий вопрос уезжает на новый слайд. */
export const SLIDE_SOFT_QUESTION_CAP = 3;
/** Жёсткий потолок блоков на авто-слайд. */
export const SLIDE_HARD_BLOCK_CAP = 8;
/**
 * Объём слайда в условных строках (~45 px каждая): примерно один экран
 * ноутбука. Слайд, который не влезает, — это прокрутка вместо слайда
 * (решение владельца 2026-12-12: «слайд не должен быть длинным»).
 */
export const SLIDE_MAX_WEIGHT = 16;

const plainText = (html: string | undefined) => (html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const textLines = (html: string | undefined, perLine = 75) => Math.max(1, Math.ceil(plainText(html).length / perLine));

/**
 * Сколько места блок займёт на слайде, в условных строках. Оценка, не
 * вёрстка: важно, чтобы длинный текст, картинка и вопрос с шестью вариантами
 * не оказывались вместе на одном «экране».
 */
export function blockWeight(block: {
  type: string;
  html?: string;
  rows?: readonly unknown[];
  prompt?: { html?: string };
  interaction?: { type: string; options?: readonly unknown[]; left?: readonly unknown[]; items?: readonly unknown[]; rows?: readonly unknown[]; tokens?: readonly unknown[] };
}): number {
  switch (block.type) {
    case "rich_text": {
      const html = block.html ?? "";
      if (/^\s*<h[1-3][\s/>]/i.test(html)) return 1.5;
      const items = (html.match(/<li[\s>]/gi) ?? []).length;
      return Math.max(1, textLines(html) * 0.75 + items * 0.3 + 0.3);
    }
    case "callout":
      return 1.2 + textLines(block.html, 65) * 0.75;
    case "spoiler":
      return 1.5;
    case "formula":
      return 2;
    case "image":
    case "video":
      return 7;
    case "embed":
      return 7;
    case "audio":
      return 2.5;
    case "table":
      return 1 + (block.rows?.length ?? 2) * 0.9;
    case "page_break":
      return 0;
    case "question": {
      const it = block.interaction;
      const prompt = 1 + textLines(block.prompt?.html, 70) * 0.6;
      switch (it?.type) {
        case "single_choice":
        case "multiple_choice":
          return prompt + (it.options?.length ?? 3) * 1.25;
        case "true_false":
        case "text_input":
        case "numeric_input":
          return prompt + 1.5;
        case "open_answer":
          return prompt + 3;
        case "cloze_dropdown":
        case "cloze_text":
          return prompt + 2.5;
        case "matching":
          return prompt + (it.left?.length ?? 3) * 1.6;
        case "ordering":
          return prompt + (it.items?.length ?? 3) * 1.3;
        case "categorize":
          return prompt + 3 + (it.items?.length ?? 4) * 0.4;
        case "highlight_text":
          return prompt + 2;
        case "table_fill":
          return prompt + (it.rows?.length ?? 3) * 1.2;
        default:
          return prompt + 3;
      }
    }
    default:
      return 2;
  }
}

/**
 * Единица разбивки — либо один блок, либо целая группа-конструкция
 * (`materialBlockGroupSchema`, её нельзя рвать между слайдами), либо
 * `page_break` (граница, сам не рендерится). Используется и `paginateMaterial`
 * (единицы из блоков), и редактором (единицы из узлов ProseMirror) — правило
 * разбивки одно, `assignSlides`.
 */
export interface SlideUnit {
  /** `page_break`: чистая граница, на слайде не отображается. */
  isPageBreak: boolean;
  /** Заголовок H1/H2 в начале — начинает новый слайд, если текущий не пуст. */
  breakBefore: boolean;
  /** Вклад в жёсткий потолок блоков. */
  blockCount: number;
  /** Сколько в единице вопросов (для мягкого потолка). */
  questionCount: number;
  /** Объём на экране, условные строки (`blockWeight`); нет — считаем по числу блоков. */
  weight?: number;
}

/**
 * Раскладывает единицы по слайдам (0-based номер на каждую единицу).
 * Границы: явный `page_break`; заголовок H1/H2; мягкий потолок вопросов;
 * жёсткий потолок блоков. Группа-конструкция — одна единица, между слайдами
 * не рвётся (даже если сама больше потолка — тогда просто занимает свой
 * слайд целиком).
 */
export function assignSlides(units: readonly SlideUnit[]): number[] {
  const out: number[] = [];
  let slide = 0;
  let blocksInSlide = 0;
  let questionsInSlide = 0;
  let weightInSlide = 0;
  let slideHasContent = false;

  const nextSlide = () => {
    slide += 1;
    blocksInSlide = 0;
    questionsInSlide = 0;
    weightInSlide = 0;
    slideHasContent = false;
  };

  for (const u of units) {
    if (u.isPageBreak) {
      out.push(slide);
      if (slideHasContent) nextSlide();
      continue;
    }

    let breakNow = false;
    if (slideHasContent) {
      if (u.breakBefore) breakNow = true;
      else if (questionsInSlide >= SLIDE_SOFT_QUESTION_CAP && u.questionCount > 0) breakNow = true;
      else if (blocksInSlide + u.blockCount > SLIDE_HARD_BLOCK_CAP) breakNow = true;
      else if (u.weight !== undefined && weightInSlide + u.weight > SLIDE_MAX_WEIGHT) breakNow = true;
    }
    if (breakNow) nextSlide();

    out.push(slide);
    blocksInSlide += u.blockCount;
    questionsInSlide += u.questionCount;
    weightInSlide += u.weight ?? 0;
    slideHasContent = true;
  }

  return out;
}

/** Один слайд материала — id первого блока служит стабильным ключом слайда. */
export interface MaterialSlide {
  id: string;
  blockIds: string[];
  index: number;
}

/** Блок H1/H2 — начало смыслового раздела, отбивается на новый слайд. */
function isHeadingBlock(block: { type: string; html?: string }): boolean {
  return block.type === "rich_text" && /^\s*<h[12][\s/>]/i.test(block.html ?? "");
}

/**
 * Разбивает материал на слайды. Принимает и `Material`, и `PublicMaterial`
 * (у второго `groups` уже вырезаны — тогда группы просто не защищаются от
 * разрыва, что для превью без ключей ответов не важно).
 */
export function paginateMaterial(input: {
  blocks: readonly ({ type: string; id: string; html?: string } & Parameters<typeof blockWeight>[0])[];
  groups?: readonly { blockIds: readonly string[] }[];
}): MaterialSlide[] {
  const groupIdxByBlock = new Map<string, number>();
  (input.groups ?? []).forEach((g, gi) => {
    for (const id of g.blockIds) groupIdxByBlock.set(id, gi);
  });

  const units: SlideUnit[] = [];
  const unitBlockIds: string[][] = [];
  const blocks = input.blocks;

  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i]!;

    if (block.type === "page_break") {
      units.push({ isPageBreak: true, breakBefore: false, blockCount: 0, questionCount: 0 });
      unitBlockIds.push([]);
      i += 1;
      continue;
    }

    const gi = groupIdxByBlock.get(block.id);
    if (gi !== undefined) {
      const ids: string[] = [];
      let questionCount = 0;
      let weight = 0;
      const first = block;
      while (i < blocks.length && groupIdxByBlock.get(blocks[i]!.id) === gi) {
        const b = blocks[i]!;
        ids.push(b.id);
        if (b.type === "question") questionCount += 1;
        weight += blockWeight(b);
        i += 1;
      }
      units.push({
        isPageBreak: false,
        breakBefore: isHeadingBlock(first),
        blockCount: ids.length,
        questionCount,
        weight,
      });
      unitBlockIds.push(ids);
      continue;
    }

    units.push({
      isPageBreak: false,
      breakBefore: isHeadingBlock(block),
      blockCount: 1,
      questionCount: block.type === "question" ? 1 : 0,
      weight: blockWeight(block),
    });
    unitBlockIds.push([block.id]);
    i += 1;
  }

  const slideOf = assignSlides(units);
  const bySlide = new Map<number, string[]>();
  slideOf.forEach((s, ui) => {
    const ids = unitBlockIds[ui]!;
    if (ids.length === 0) return;
    const arr = bySlide.get(s) ?? [];
    arr.push(...ids);
    bySlide.set(s, arr);
  });

  return [...bySlide.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, blockIds], index) => ({ id: blockIds[0]!, blockIds, index }));
}

/** Индекс слайда, на котором лежит блок (или 0, если не найден). */
export function slideIndexForBlock(slides: readonly MaterialSlide[], blockId: string | null): number {
  if (!blockId) return 0;
  const found = slides.findIndex((s) => s.blockIds.includes(blockId));
  return found >= 0 ? found : 0;
}
