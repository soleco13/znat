import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  boolean,
  integer,
  numeric,
  primaryKey,
  index,
  unique,
  pgEnum,
  customType,
  bigint,
  doublePrecision,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/** Бинарное состояние Y.Doc (§9 ТЗ: `canvas_docs.ydoc BYTEA`). `pg`/node-postgres
 *  сам маппит bytea <-> Node Buffer, доп. toDriver/fromDriver не нужны. */
const bytea = customType<{ data: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const roleEnum = pgEnum("role", ["admin", "methodist", "teacher"]);
/**
 * Э12.4 (§1.3 план-ТЗ) — вид участника урока в новой модели доступа.
 * `staff` — учитель/админ/методист с аккаунтом (`lesson_participants.user_id`),
 * `guest` — ученик, вошедший по ссылке с введённым именем
 * (`lesson_participants.guest_id` + `display_name`, `user_id` NULL).
 */
export const participantKindEnum = pgEnum("participant_kind", ["staff", "guest"]);
export const deckStatusEnum = pgEnum("deck_status", [
  "pending",
  "converting",
  "ready",
  "failed",
]);
export const materialStatusEnum = pgEnum("material_status", ["draft", "review", "published"]);
/** Э9.7: `video` сознательно не входит — план ограничивает подзадачу «картинки/аудио», видео в медиатеке — отдельная работа (транскодирование/превью не в этом срезе). */
export const mediaAssetKindEnum = pgEnum("media_asset_kind", ["image", "audio", "video"]);
export const paymentStatusEnum = pgEnum("payment_status", ["pending", "confirmed", "canceled", "chargebacked"]);
export const subscriptionStatusEnum = pgEnum("subscription_status", ["pending", "active", "past_due", "cancelled", "failed"]);
/**
 * Э10 (§10.4 ТЗ). Проекция `livekit.EgressStatus` + собственное `deleted`
 * (удаление файла по ретеншну). Строкой, не числом LiveKit — журнал
 * читают люди. Совпадает с `recordingStatusSchema` в packages/shared.
 */
export const recordingStatusEnum = pgEnum("recording_status", [
  "starting",
  "recording",
  "processing",
  "ready",
  "failed",
  "aborted",
  "deleted",
]);

/**
 * Э14.1 — публичная self-signup регистрация (§ план-ТЗ Э14). `individual` —
 * репетитор без организации (в т.ч. без явного «пространства» — тогда это
 * его личная школа под капотом); `organization` — ООО, регистрирующее своё
 * «пространство» с названием, ИНН/ОГРН.
 */
/** `platform` — служебное пространство сервиса «Матис» (общие материалы для всех пространств), см. `schoolKindSchema` в packages/shared. */
export const schoolKindEnum = pgEnum("school_kind", ["individual", "organization", "platform"]);

export const schools = pgTable("schools", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /**
   * Э14.1 — идентификатор «пространства» в публичных путях `/s/<slug>/...`
   * (визитка, приём инвайта). NOT NULL с рождения: дефолт в миграции
   * генерирует значение и для уже существующих строк (та же техника, что у
   * `lessons.joinToken`), backfill-UPDATE не нужен.
   */
  slug: text("slug")
    .notNull()
    .unique()
    .default(sql`'space-' || substr(gen_random_uuid()::text, 1, 8)`),
  kind: schoolKindEnum("kind").notNull().default("individual"),
  /** Только для `kind: "organization"`. Формат+контрольная сумма проверяются в packages/shared, сверки с ЕГРЮЛ нет. */
  inn: text("inn"),
  ogrn: text("ogrn"),
  timezone: text("timezone").notNull().default("UTC"),
  settings: jsonb("settings").notNull().default({}),
  /** Оплаченный тариф (`BILLING_PLANS` в packages/shared); null — не платили. */
  billingPlan: text("billing_plan"),
  /** До какого момента оплачено; продлевается каждым подтверждённым платежом. */
  paidUntil: timestamp("paid_until", { withTimezone: true }),
  /** Э15.4: заблокировано супер-админом — участники и гости не входят, данные сохраняются. */
  blockedAt: timestamp("blocked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
},
  // Э15.5: библиотека «Матиса» — одно пространство `platform` на сервис.
  (t) => [uniqueIndex("schools_one_platform_idx").on(t.kind).where(sql`kind = 'platform'`)],
);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  schoolId: uuid("school_id")
    .notNull()
    .references(() => schools.id, { onDelete: "cascade" }),
  email: text("email").notNull().unique(),
  /** Nullable с Э14.1: задел под OAuth-only аккаунты (Э14.3) — по паролю входят только email-аккаунты. */
  passwordHash: text("password_hash"),
  fullName: text("full_name").notNull(),
  role: roleEnum("role").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  /** Э14.1 — self-signup требует подтверждения почты; NULL = письмо отправлено, но ссылка ещё не открыта. */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Когда человек дал согласие на обработку персональных данных при регистрации (152-ФЗ). */
  personalDataConsentAt: timestamp("personal_data_consent_at", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  /** Последняя активность: вход по паролю или продление сессии (вкладка открыта — раз в ~15 мин). */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Э14.1 — одноразовый токен подтверждения почты при self-signup. Хранится
 * только хэш (та же схема, что `refreshTokens.tokenHash`), сырой токен
 * живёт только в письме.
 */
export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("email_verification_tokens_user_idx").on(t.userId)],
);

/**
 * Одноразовая ссылка сброса пароля («Забыли пароль?»). Как и у
 * подтверждения почты, хранится только хэш; живёт час.
 */
/**
 * Разовое окно «Как вам Матис?» (11.12.2026): строку заводит владелец для
 * конкретного учителя; `answered_at` — окно больше не показывать. Ответ
 * хранится здесь же и уходит письмом в поддержку.
 */
export const feedbackPrompts = pgTable("feedback_prompts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  variant: text("variant").notNull(),
  firstName: text("first_name").notNull(),
  students: integer("students"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  shownAt: timestamp("shown_at", { withTimezone: true }),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
  choice: text("choice"),
  chips: jsonb("chips"),
  comment: text("comment"),
});

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("password_reset_tokens_user_idx").on(t.userId)],
);

/**
 * Э14.2 — приглашение в чужое пространство (§ план-ТЗ Э14): только по
 * ссылке/коду от админа пространства, не открытый поиск (решено заранее —
 * иначе кто угодно мог бы зайти в чужую школу). Хранится только хэш кода
 * (та же схема, что `email_verification_tokens.tokenHash`) — сырой код
 * показывается админу ровно один раз, при создании.
 */
export const schoolInvites = pgTable(
  "school_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull().unique(),
    role: roleEnum("role").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** NULL — не ограничено (только expiresAt/revokedAt гасят инвайт). */
    maxUses: integer("max_uses"),
    useCount: integer("use_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** Э15.2: приглашение на почту — принять может только аккаунт с этим адресом. */
    email: text("email"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("school_invites_school_idx").on(t.schoolId)],
);

export const lessons = pgTable(
  "lessons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    teacherId: uuid("teacher_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    /** Э12: предмет больше не задаётся при создании урока — дефолт ради совместимости старых колонок, из API убран. */
    subject: text("subject").notNull().default(""),
    /**
     * Э12: «плановое время» — только метка для сортировки в списке уроков,
     * ничего не гейтит (§1.1 план-ТЗ). Колонка NOT NULL с дефолтом ради
     * старого расчёта TTL LiveKit-токена (`media/service.ts`), API отдаёт
     * её как `scheduledAt`.
     */
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    /** Э12: длительность урока отменена (постоянный урок). Дефолт — ради старого расчёта TTL токена. */
    durationMin: integer("duration_min").notNull().default(60),
    /** Токен прямой ссылки ученика `/j/:token` (Э12, §1.6 план-ТЗ). 24 случайных байта hex. Перевыпуск admin — старый мгновенно недействителен. */
    joinToken: text("join_token")
      .notNull()
      .unique()
      .default(sql`encode(gen_random_bytes(24), 'hex')`),
    livekitRoom: text("livekit_room"),
    settings: jsonb("settings").notNull().default({}),
    /** Э15.6: порядок аудиторий — сверх лимита тарифа не открываются последние созданные. */
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lessons_school_starts_idx").on(t.schoolId, t.startsAt)],
);

/**
 * Остальные учителя аудитории (2026-12-23): основной — `lessons.teacher_id`,
 * здесь — те, кого администратор закрепил вместе с ним. Права у всех равны;
 * полный список отдаёт `lessons/service.ts#getLesson` в поле `teacherIds`.
 */
export const lessonTeachers = pgTable(
  "lesson_teachers",
  {
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.lessonId, t.userId] }),
    index("lesson_teachers_user_idx").on(t.userId),
  ],
);

export const lessonParticipants = pgTable(
  "lesson_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    /** Э12.4: NULL у гостя-ученика (аккаунта нет) — личность в `guestId` + `displayName`. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    kind: participantKindEnum("kind").notNull().default("staff"),
    /** Э12.4: стабильный id гостевой сессии ученика (из гостевого JWT). NULL у персонала. */
    guestId: uuid("guest_id"),
    /** Э12.4: имя, которое ученик ввёл при входе по ссылке. NULL у персонала (имя берётся из `users`). ПДн — §11 ревизии ТЗ. */
    displayName: text("display_name"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp("left_at", { withTimezone: true }),
  },
  (t) => [
    index("lesson_participants_lesson_idx").on(t.lessonId),
    // Переподключение гостя по стабильному `guestId` в пределах урока (Э12.4).
    index("lesson_participants_lesson_guest_idx").on(t.lessonId, t.guestId),
    // Ростер задания — окно занятия по joined_at в постоянном уроке с растущим журналом.
    index("lesson_participants_lesson_joined_idx").on(t.lessonId, t.joinedAt),
  ],
);

/**
 * Файлы чата урока. Строка живёт, пока на неё ссылается сообщение; сами файлы
 * удаляет `rooms/chat-files.ts` (срок хранения, удалённое сообщение, не
 * отправленная загрузка). `lessonId` обнуляется с уроком, чтобы файлы на диске
 * было по чему найти и удалить.
 */
export const chatFiles = pgTable(
  "chat_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id").notNull(),
    lessonId: uuid("lesson_id").references(() => lessons.id, { onDelete: "set null" }),
    /** Личность отправителя на уроке: `users.id` персонала или `guest_id` ученика. */
    uploaderId: uuid("uploader_id").notNull(),
    kind: text("kind").$type<"photo" | "pdf">().notNull(),
    name: text("name").notNull(),
    storageKey: text("storage_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    pages: integer("pages"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Истёк срок хранения: файлов на диске нет, сообщение осталось. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [index("chat_files_created_idx").on(t.createdAt)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    /** Э12.4: NULL у сообщения гостя-ученика (аккаунта нет) — автор в `guestId` + `authorName`. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Э12.4: id гостевой сессии автора-ученика. NULL у персонала. */
    guestId: uuid("guest_id"),
    /**
     * Э12.4: денормализованное имя автора. Обязательно для гостя (нет строки
     * `users`); для персонала заполняется тоже — чат урока эфемерен, тянуть
     * `users` join ради имени в истории не нужно.
     */
    authorName: text("author_name"),
    body: text("body").notNull(),
    /** Один файл — одно сообщение (уникальность ниже). */
    fileId: uuid("file_id").references(() => chatFiles.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: uuid("deleted_by").references(() => users.id),
  },
  (t) => [
    index("chat_messages_lesson_created_idx").on(t.lessonId, t.createdAt),
    uniqueIndex("chat_messages_file_idx").on(t.fileId),
  ],
);

/**
 * Один Y.Doc на урок (Э3.2, §9 ТЗ). `lessonId` — сам PK (не отдельный
 * uuid-суррогат), т.к. документ ровно один на урок и отдельный id не нужен.
 * Строка появляется только при первом `onStoreDocument` (первое
 * дебаунсированное сохранение после начала рисования) через upsert — до
 * этого момента для урока просто нет строки, что отличается от «строка с
 * пустым бинарным состоянием» и читается репозиторием canvas как «истории
 * ещё нет, доска пустая».
 */
export const canvasDocs = pgTable("canvas_docs", {
  lessonId: uuid("lesson_id")
    .primaryKey()
    .references(() => lessons.id, { onDelete: "cascade" }),
  ydoc: bytea("ydoc").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Презентации урока (Э4, §3.5/§9 ТЗ). Вместо `source_asset_id`/`image_asset_id`
 * из §9 — `storageKey` строкой: в проекте нет таблицы `assets`, файлы
 * адресуются ключом + HMAC-URL (как в Э0.5/Э3.10).
 */
export const decks = pgTable(
  "decks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    sourceStorageKey: text("source_storage_key").notNull(),
    /** MIME исходника — нужен для повторной постановки в очередь (reconcile). */
    sourceMimeType: text("source_mime_type").notNull(),
    /** sha256 исходного файла — дедуп повторной конвертации (Э4.5). */
    sourceSha256: text("source_sha256").notNull(),
    sourceName: text("source_name").notNull(),
    title: text("title").notNull(),
    status: deckStatusEnum("status").notNull().default("pending"),
    /** Э4.7: 'images' — PNG-слайды на сервере; 'pdf' — исходный PDF рендерит pdf.js в браузере. */
    renderMode: text("render_mode").notNull().default("images"),
    slideCount: integer("slide_count").notNull().default(0),
    /** Сколько слайдов отрендерено (Э4.4). */
    progress: integer("progress").notNull().default(0),
    error: text("error"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("decks_lesson_idx").on(t.lessonId),
    // Дедуп (Э4.5): «та же презентация конвертируется один раз» в пределах школы.
    index("decks_school_sha_idx").on(t.schoolId, t.sourceSha256),
  ],
);

export const deckSlides = pgTable(
  "deck_slides",
  {
    deckId: uuid("deck_id")
      .notNull()
      .references(() => decks.id, { onDelete: "cascade" }),
    index: integer("index").notNull(),
    imageStorageKey: text("image_storage_key").notNull(),
    thumbStorageKey: text("thumb_storage_key").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /** Текстовый слой из `pdftotext -bbox` (Э4.8). */
    textLayer: jsonb("text_layer"),
    /** Заметки докладчика из исходного .pptx/.odp (Э4.9) — «видны только учителю». */
    notes: text("notes"),
  },
  (t) => [primaryKey({ columns: [t.deckId, t.index] })],
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Э15.1: пространство, выбранное в этой сессии (переключатель в шапке); null — по умолчанию. */
    schoolId: uuid("school_id").references(() => schools.id, { onDelete: "set null" }),
    // Уникальный индекс: каждое обновление токена ищет строку по хэшу — без него полный скан растущей таблицы.
    tokenHash: text("token_hash").notNull().unique(),
    familyId: uuid("family_id").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    replacedByHash: text("replaced_by_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("refresh_tokens_family_idx").on(t.familyId)],
);

/**
 * Материал (Э8.2, §6.1/§6.5 ТЗ) — тонкая обёртка идентичности/владения, БЕЗ
 * содержимого. Содержимое (title/subject/grades/blocks — всё, что описывает
 * `materialSchema` в `packages/shared`) живёт только в `material_versions`,
 * не дублируется здесь: два источника правды для одного и того же поля —
 * готовый рецепт рассинхронизации при правке. Редактора/публикации ещё нет
 * (Э9) — на Э8 материалы заводятся JSON-ом через seed-скрипт/Postman
 * (стоп-лист Э8), поэтому `currentVersionId`-указателя тоже нет: «текущая»
 * версия — последняя по `version` (см. `material_versions` ниже), без
 * циклической связи между двумя таблицами.
 */
/**
 * Библиотека материалов (Э9.1, §7.2 ТЗ: дерево предмет → класс → тема,
 * фильтры, поиск, статусы). `title`/`subject`/`grades`/`topic`/`status` —
 * ДЕНОРМАЛИЗОВАННЫЙ кэш поверх `material_versions.content` (единственный
 * источник правды, `materialSchema` в `packages/shared`) — иначе экран
 * библиотеки сканировал бы jsonb каждой версии каждого материала школы при
 * каждом фильтре/поиске. Синхронизируется при записи версии
 * (`seed-material.ts` — сейчас единственный путь создания, редактора ещё
 * нет, Э9.2/9.3); сам workflow черновик→ревью→публикация — Э9.8, здесь
 * только колонка-атрибут для фильтра статуса.
 */
export const materials = pgTable(
  "materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    /** Э15.3: материал принадлежит пространству; автор — справочное поле, удаление аккаунта материал не трогает. */
    createdBy: uuid("created_by")
      .references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    subject: text("subject").notNull(),
    /** Массив номеров классов (`materialSchema.grades`), jsonb — не native PG array (нет прецедента в схеме, проще фильтровать через `@>`). */
    grades: jsonb("grades").notNull().$type<number[]>(),
    /** `materialSchema.topic` — опционально, `null` = узел «Без темы» в дереве библиотеки. */
    topic: text("topic"),
    status: materialStatusEnum("status").notNull().default("draft"),
    /**
     * Архив методиста (2026-12-12): не `null` — материал убран из библиотеки,
     * учителя его не видят. Через `MATERIAL_ARCHIVE_DAYS` уборка удаляет его,
     * если он ни разу не выдавался на уроках; выданный остаётся скрытым.
     */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * Версия, которую реально видит школа/выдаёт учитель (Э9.8) — НЕ то же,
     * что «последняя версия» (`material_versions`, `ORDER BY version DESC`):
     * после первой публикации методист может копить правку в НОВОЙ версии
     * поверх этой (`updateMaterialDraft` форкает, не мутирует опубликованное),
     * и пока её не опубликуют повторно — школа продолжает видеть СТАРУЮ,
     * уже опубликованную версию, на которую ссылается этот указатель.
     * `null` — материал ещё НИКОГДА не публиковался (черновик/на ревью).
     * Ссылка на `material_versions` — таблицу, объявленную НИЖЕ в этом же
     * файле (forward reference через `() => materialVersions.id`, стандартный
     * приём drizzle для взаимных FK — `material_versions.material_id` уже
     * ссылается на эту таблицу в обратную сторону).
     */
    currentVersionId: uuid("current_version_id").references((): AnyPgColumn => materialVersions.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Обновляется при публикации новой версии (Э9.8) — «последнее изменение ВИДИМОГО школе содержимого», не любой правки черновика/форка. */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("materials_school_status_idx").on(t.schoolId, t.status),
    index("materials_school_subject_idx").on(t.schoolId, t.subject),
  ],
);

/**
 * Версия материала (Э8.2, §6.1 ТЗ) — `content` целиком проверяется
 * `materialSchema` (`packages/shared`) до записи, это ЕДИНСТВЕННОЕ место
 * хранения содержимого (title/subject/grades/blocks/settings — включая
 * ключи ответов, `stripInteractionAnswerKey` их снимает только при отдаче
 * ученику, не здесь). Append-only, без `updatedAt` — правка публикованной
 * версии создаёт НОВУЮ строку с большим `version` (задел на workflow
 * черновик→ревью→публикация, Э9.8), а не мутирует существующую.
 */
export const materialVersions = pgTable(
  "material_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    materialId: uuid("material_id")
      .notNull()
      .references(() => materials.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: jsonb("content").notNull(),
    /** Э15.3: материал принадлежит пространству; автор — справочное поле, удаление аккаунта материал не трогает. */
    createdBy: uuid("created_by")
      .references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("material_versions_material_version_idx").on(t.materialId, t.version)],
);

/**
 * Э12 (§1.3 план-ТЗ) — «домашнее задание» в новой модели: просто список
 * материалов из библиотеки, назначенных уроку. Ученик по ссылке видит их и
 * проходит сам, без сдачи ответов и проверки. Отдельная сущность, не
 * пересекается с `activities` (интерактивные задания на самом уроке).
 */
export const lessonMaterials = pgTable(
  "lesson_materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    materialId: uuid("material_id")
      .notNull()
      .references(() => materials.id, { onDelete: "cascade" }),
    assignedBy: uuid("assigned_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("lesson_materials_lesson_material_idx").on(t.lessonId, t.materialId)],
);

/**
 * Медиатека (Э9.7, §7.2 ТЗ) — переиспользуемые вложения материалов
 * (`ContentBlock.assetId` у `image`/`audio` блоков, `materials.ts`
 * пакета shared). Не привязана к конкретному материалу — один и тот же
 * файл ссылается из `assetId` у любого числа блоков в любом числе
 * материалов школы (как `storageKey` у `decks`, но здесь без "владельца"
 * в виде одного родителя — сам смысл медиатеки в переиспользовании).
 * Удаление файла (когда понадобится) должно будет проверять отсутствие
 * ссылок в `material_versions.content` — не часть этого среза.
 */
export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    /** Э15.3: материал принадлежит пространству; автор — справочное поле, удаление аккаунта материал не трогает. */
    uploadedBy: uuid("uploaded_by")
      .references(() => users.id, { onDelete: "set null" }),
    kind: mediaAssetKindEnum("kind").notNull(),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("media_assets_school_kind_idx").on(t.schoolId, t.kind)],
);

/**
 * Выдача материала классу или ученику (Э8.2/8.6, §8 ТЗ — сам эндпоинт
 * `POST /lessons/:id/activities` ещё не сделан, это только таблица).
 * `lessonId` nullable — «домашняя работа» (Э8.11) не привязана к
 * конкретному уроку. Ссылается на `materialVersions`, не `materials`
 * напрямую — какую именно версию видел ученик, должно быть воспроизводимо
 * даже после того, как методист опубликует новую (Э9.8).
 *
 * Э12.5 (§1.3 план-ТЗ): режим `homework` и группы убраны — задание всегда
 * на уроке (`lessonId` NOT NULL), «домашка» теперь отдельная сущность
 * `lesson_materials`. Прогресс/аналитика/разбор идут по участникам урока
 * (`lesson_participants`), а не по ростеру группы.
 */
export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    materialVersionId: uuid("material_version_id")
      .notNull()
      .references(() => materialVersions.id, { onDelete: "restrict" }),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    assignedBy: uuid("assigned_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    deadline: timestamp("deadline", { withTimezone: true }),
    timerSeconds: integer("timer_seconds"),
    /**
     * Показывать ли ученику баллы и правильность сразу после сдачи. Выключено —
     * ученик видит только «работа сдана»: иначе, зайдя по ссылке под новым
     * именем, он получал бы свежую попытку и подбирал ответы по подсказке.
     */
    revealResults: boolean("reveal_results").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Момент, когда учитель начал разбор (Э8.10, §7.3 ТЗ) — до этого момента полный материал (с ключами ответов) не отдаётся никому, кроме учителя (аналитика, Э8.9). `null` — разбор ещё не начат. */
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [index("activities_lesson_idx").on(t.lessonId)],
);

/**
 * Ответ ученика на один вопрос одной попытки (Э8.2, §6.5 ТЗ — колонки
 * взяты дословно из спецификации: `attempt_id, material_id, lesson_id
 * (nullable), user_id, question_id, response, score, max_score,
 * auto_graded, graded_by, graded_at, time_spent_ms, attempt_number,
 * submitted_at`). Отдельной таблицы `attempts` нет — ТЗ не заводит её,
 * `attemptId` здесь просто UUID, сгенерированный при старте попытки
 * (Э8.6, ещё не сделан), группирующий строки одной попытки без отдельной
 * сущности. `activityId`/`materialId` — оба сразу: `materialId` — как в
 * ТЗ (аналитика по материалу вне привязки к конкретной выдаче, Э8.9),
 * `activityId` — необходимое дополнение (в ТЗ не названо явно): один и
 * тот же материал можно выдать дважды (разным урокам или как домашнюю
 * работу), без него ответы разных выдач было бы не различить.
 * `questionId` — `text`, не FK: вопросы живут внутри `material_versions.content`
 * (JSONB), не в отдельной таблице.
 *
 * `response` хранится ВСЕГДА, независимо от `autoGraded` — «чтобы можно
 * было перепроверить после исправления ключа ответа» (§6.5 ТЗ дословно).
 *
 * Э12.5 (§1.3 план-ТЗ): `user_id` из списка выше заменён на `participant_id`
 * (FK `lesson_participants.id`) — у учеников новой модели нет аккаунта,
 * личность отвечающего = строка участника урока (введённое имя + гостевой id).
 */
export const responses = pgTable(
  "responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id").notNull(),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    materialId: uuid("material_id")
      .notNull()
      .references(() => materials.id, { onDelete: "cascade" }),
    lessonId: uuid("lesson_id").references(() => lessons.id, { onDelete: "cascade" }),
    /**
     * Э12.5 (§1.3 план-ТЗ): личность отвечающего — строка участника урока
     * (`lesson_participants`, введённое имя + гостевой id), а не `users.id`.
     * У учеников новой модели нет аккаунта.
     */
    participantId: uuid("participant_id")
      .notNull()
      .references(() => lessonParticipants.id, { onDelete: "cascade" }),
    questionId: text("question_id").notNull(),
    response: jsonb("response").notNull(),
    score: numeric("score", { precision: 10, scale: 4 }),
    maxScore: numeric("max_score", { precision: 10, scale: 4 }),
    autoGraded: boolean("auto_graded").notNull(),
    gradedBy: uuid("graded_by").references(() => users.id, { onDelete: "set null" }),
    gradedAt: timestamp("graded_at", { withTimezone: true }),
    /**
     * По каждому критерию рубрики (Э8.12, `openAnswerInteractionSchema.rubric`)
     * — выполнен он или нет. Заполняется только ручной проверкой
     * (`POST /grading/:responseId`), `null` — для автопроверяемых типов и
     * для ещё не проверенного `open_answer`.
     */
    rubricScores: jsonb("rubric_scores"),
    /** Комментарий учителя к ручной проверке (Э8.12), `null` — не оставлен. */
    comment: text("comment"),
    /**
     * Черновик (`false`) vs финальный ответ попытки (`true`, Э8.12) —
     * выставляется ТОЛЬКО на `POST /activities/:id/submit`. Пока `false`,
     * автосохранение (Э8.7) продолжает перезаписывать строку; `saveResponse`
     * отказывает после сабмита. Очередь ручной проверки (`GET /grading/queue`)
     * читает только `submitted = true` — черновик `open_answer` учителю не виден.
     */
    submitted: boolean("submitted").notNull().default(false),
    timeSpentMs: integer("time_spent_ms").notNull().default(0),
    attemptNumber: integer("attempt_number").notNull().default(1),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Естественный ключ автосохранения (Э8.7) — upsert-цель «этот ответ этой попытки этого вопроса».
    unique("responses_attempt_question_idx").on(t.attemptId, t.questionId),
    index("responses_activity_participant_idx").on(t.activityId, t.participantId),
    // Аналитика по вопросу (Э8.9): «17 из 24 выбрали B» — агрегат по материалу+вопросу вне привязки к конкретной выдаче.
    index("responses_material_question_idx").on(t.materialId, t.questionId),
    // Очередь ручной проверки (Э8.12): `submitted = true AND auto_graded = false AND graded_by IS NULL`.
    index("responses_manual_queue_idx").on(t.submitted, t.autoGraded, t.gradedBy),
  ],
);

/**
 * Э13 — пометки учителя поверх материала конкретного ученика на уроке
 * (карандашом/маркером, чтобы объяснить/поправить). Одна строка = слой
 * пометок для пары (задание, ученик). Одностороннее «учитель рисует —
 * ученик видит с задержкой опроса», не совместный холст, поэтому обычный
 * jsonb, а не Yjs-документ как `canvas_docs`. `participant_id` —
 * «каноническая» строка участника (`lesson_participants.id`), как у
 * `responses` (Э12.5).
 */
export const materialAnnotations = pgTable(
  "material_annotations",
  {
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => lessonParticipants.id, { onDelete: "cascade" }),
    /** `annotationStrokeSchema[]` из packages/shared — форма проверяется схемой на входе. */
    strokes: jsonb("strokes").notNull().default([]),
    /** Кто из персонала правил последним (`null` — строка учителя удалена). */
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.activityId, t.participantId] })],
);

/**
 * Э10 — записи уроков (§6 ТЗ, §10.4). Одна строка = один запуск egress на
 * второй машине. В MVP таблица уже была намечена в §6 ТЗ («заводится, но
 * не наполняется»); Э10 её наполняет.
 */
export const recordings = pgTable(
  "recordings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    /** Кто нажал «Записать» (§10.10 ТЗ: запись только по явному действию). */
    startedBy: uuid("started_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** ID egress в LiveKit — по нему приходят вебхуки и делается stopEgress. */
    egressId: text("egress_id").notNull().unique(),
    status: recordingStatusEnum("status").notNull().default("starting"),
    /**
     * Ключ файла в StorageAdapter. Путь выбираем МЫ при старте egress
     * (`recordings/<school>/<lesson>/<id>.mp4`), не берём из вебхука —
     * недоверенный `filename` из egress тогда не влияет на то, что мы
     * потом читаем/удаляем. `null` только у совсем ранних `starting`
     * строк, если старт упал между insert и записью ключа. Ни одного
     * прямого пути к ФС в бизнес-логике — доступ через StorageAdapter
     * (CLAUDE.md).
     */
    storageKey: text("storage_key"),
    durationSec: integer("duration_sec"),
    sizeBytes: integer("size_bytes"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /**
     * Когда файл подлежит удалению по ретеншну (§10.10 ТЗ). Ставится при
     * переходе в `ready` = endedAt + RECORDING_RETENTION_DAYS. Джоба
     * автоудаления (Э10.4) выбирает `status = 'ready' AND expires_at < now()`.
     */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /**
     * Пережатие готового файла после урока (2026-12-21): egress пишет на лету
     * до 3 Мбит/с (~1 ГБ за 45 мин), CRF 23 после урока — в ~9 раз меньше.
     * `pending` → `running` → `done` | `failed`; `null` — не нужно.
     * Делает воркер сборки (services/raw-recorder, режим render) на ядрах
     * записи; файл заменяется атомарным rename под тем же ключом.
     */
    compressState: text("compress_state"),
    /** Новая запись: пока пережимается, учителю показываем «обрабатывается». */
    compressBlocking: boolean("compress_blocking").notNull().default(false),
    compressAttempts: integer("compress_attempts").notNull().default(0),
    compressLeaseId: text("compress_lease_id"),
    compressHeartbeatAt: timestamp("compress_heartbeat_at", { withTimezone: true }),
    /** Размер до пережатия — для отчёта. */
    originalSizeBytes: bigint("original_size_bytes", { mode: "number" }),
  },
  (t) => [
    // «Идёт ли запись этого урока» + список записей урока (Э10.3/10.4).
    index("recordings_lesson_idx").on(t.lessonId),
    // Джоба ретеншна (Э10.4): `status = 'ready' AND expires_at < now()`.
    index("recordings_retention_idx").on(t.status, t.expiresAt),
  ],
);

// ─── Экспериментальная запись (docs/experimental-recording.md) ─────────────
// Отдельные таблицы: состояние нового метода не смешивается с `recordings`
// (основная запись Egress). Совпадают со схемами packages/shared/raw-recordings.ts.

export const lessonRecordingModeEnum = pgEnum("lesson_recording_mode", ["egress", "experimental", "both"]);

export const rawRecordingStatusEnum = pgEnum("raw_recording_status", [
  "requested",
  "recording",
  "finalizing",
  "queued_for_render",
  "rendering",
  "verifying",
  "ready",
  "failed",
  "aborted",
  "deleted",
]);

/**
 * Метод записи конкретного урока. Нет строки — `egress`. Строка действует
 * только для школ из `RECORDING_EXPERIMENTAL_SCHOOL_IDS` (env) — случайная
 * запись сюда не включит новый метод на чужой школе.
 */
export const lessonRecordingModes = pgTable("lesson_recording_modes", {
  lessonId: uuid("lesson_id")
    .primaryKey()
    .references(() => lessons.id, { onDelete: "cascade" }),
  schoolId: uuid("school_id")
    .notNull()
    .references(() => schools.id, { onDelete: "cascade" }),
  mode: lessonRecordingModeEnum("mode").notNull(),
  setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Один запуск экспериментальной записи урока: дорожки, журнал, рендер. */
export const rawRecordings = pgTable(
  "raw_recordings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    startedBy: uuid("started_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    livekitRoom: text("livekit_room").notNull(),
    status: rawRecordingStatusEnum("status").notNull().default("requested"),
    /** Попытка записи: растёт, когда упавший рекордер сменяется новым. */
    attempt: integer("attempt").notNull().default(0),
    recorderLeaseId: uuid("recorder_lease_id"),
    recorderWorker: text("recorder_worker"),
    recorderHeartbeatAt: timestamp("recorder_heartbeat_at", { withTimezone: true }),
    recorderStats: jsonb("recorder_stats"),
    stopRequestedAt: timestamp("stop_requested_at", { withTimezone: true }),
    /**
     * Когда запись впервые попала в очередь сборки (ставит триггер БД при
     * переходе в `queued_for_render`, повторная постановка не сбрасывает).
     * Очередь берётся по возрасту: старые задания первыми.
     */
    queuedAt: timestamp("queued_at", { withTimezone: true }),
    renderAttempts: integer("render_attempts").notNull().default(0),
    renderLeaseId: uuid("render_lease_id"),
    renderWorker: text("render_worker"),
    renderHeartbeatAt: timestamp("render_heartbeat_at", { withTimezone: true }),
    renderStep: text("render_step"),
    renderMetrics: jsonb("render_metrics"),
    /** Каталог записи в хранилище: `raw-recordings/<school>/<lesson>/<id>`. */
    recordingDir: text("recording_dir").notNull(),
    /** Готовый MP4: `recordings/<school>/<lesson>/<id>.mp4` — рядом с записями Egress. */
    outputKey: text("output_key").notNull(),
    /** id записи Egress, шедшей параллельно (режим `both`) — для сравнения. */
    compareRecordingId: uuid("compare_recording_id").references(() => recordings.id, { onDelete: "set null" }),
    lastError: text("last_error"),
    durationSec: doublePrecision("duration_sec"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Когда удалить исходные дорожки (только после `ready`, или через срок после `failed`). */
    rawExpiresAt: timestamp("raw_expires_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [
    index("raw_recordings_lesson_idx").on(t.lessonId),
    index("raw_recordings_status_idx").on(t.status),
    index("raw_recordings_queue_idx").on(t.status, t.queuedAt),
    // Одна идущая экспериментальная запись на урок — защита от двойного старта.
    uniqueIndex("raw_recordings_one_active_per_lesson")
      .on(t.lessonId)
      .where(sql`status IN ('requested', 'recording')`),
  ],
);

/**
 * Журнал урока на время экспериментальной записи. `seq` — порядок записи
 * событий в процессе API (единственный писатель), `tsMs` — серверное время
 * (часы хоста, та же шкала, что метки RTP у рекордера). Повтор той же пары
 * (recording, seq) игнорируется — запись идемпотентна.
 */
export const rawRecordingJournal = pgTable(
  "raw_recording_journal",
  {
    recordingId: uuid("recording_id")
      .notNull()
      .references(() => rawRecordings.id, { onDelete: "cascade" }),
    seq: bigint("seq", { mode: "number" }).notNull(),
    tsMs: bigint("ts_ms", { mode: "number" }).notNull(),
    kind: text("kind").notNull(),
    payload: jsonb("payload"),
    data: bytea("data"),
  },
  (t) => [primaryKey({ columns: [t.recordingId, t.seq] })],
);

/**
 * Платежи за тариф (Platega, 2026-10-25). Строка создаётся до перехода на
 * платёжную форму; статус меняет только callback Platega. Сумма — по каталогу
 * тарифов на сервере, не из запроса клиента.
 */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    plan: text("plan").notNull(),
    period: text("period").notNull(),
    amountRub: integer("amount_rub").notNull(),
    status: paymentStatusEnum("status").notNull().default("pending"),
    provider: text("provider").notNull().default("platega"),
    providerTxId: text("provider_tx_id").unique(),
    /** Списание по подписке с автопродлением; null — разовый платёж. */
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [index("payments_school_idx").on(t.schoolId, t.createdAt)],
);

/**
 * Подписки с автосписанием через СБП (Platega, 2026-10-25). Списания делает
 * Platega по расписанию и присылает callback на каждое; статус подписки мы
 * берём из API Platega, а не из тела callback (его могут прислать без ключей).
 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    plan: text("plan").notNull(),
    period: text("period").notNull(),
    amountRub: integer("amount_rub").notNull(),
    status: subscriptionStatusEnum("status").notNull().default("pending"),
    providerSubId: text("provider_sub_id").unique(),
    nextChargeAt: timestamp("next_charge_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("subscriptions_school_idx").on(t.schoolId, t.createdAt)],
);

/**
 * Э15.1 — членство пользователя в пространстве (docs/roles). Один аккаунт
 * (почта и пароль) состоит в нескольких пространствах: личное пространство
 * репетитора и школы. Роли — набором на каждое пространство (учитель и
 * методист совмещаются). `users.school_id/role` остаются домашним
 * пространством до полного перехода; права в запросе — только из членства.
 * Прекращение членства — `removed_at`, аккаунт и данные пространства целы.
 */
export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    roles: roleEnum("roles").array().notNull(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("memberships_user_school_uq").on(t.userId, t.schoolId),
    index("memberships_school_idx").on(t.schoolId),
  ],
);
