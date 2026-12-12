/**
 * Модуль `materials` (Э8) — по правилу CLAUDE.md наружу торчит только этот
 * файл, реализация движка проверки (Э8.3, читать построчно) — в `grading.ts`.
 */
import {
  MATERIAL_ARCHIVE_DAYS,
  materialSchema,
  type AccessTokenPayload,
  type ListMaterialsQuery,
  type Material,
  type MaterialSourcesResponse,
  type MaterialStatus,
  type MaterialValidationIssue,
} from "@school/shared";
import { hasRole } from "../../plugins/roles.js";
import { AppError } from "../../plugins/errors.js";
import { logTaskFailure } from "../../plugins/logger.js";
import * as billingService from "../billing/service.js";
import * as membershipsService from "../memberships/service.js";
import * as schoolSettingsService from "../school-settings/service.js";
import * as repo from "./repo.js";
import { validateMaterial } from "./validation.js";

export { gradeResponse } from "./grading.js";
export { uploadMediaAsset, uploadMediaVideo, listMediaAssets } from "./media-library.js";
import * as mediaLibrary from "./media-library.js";

/** Ссылка на файл материала: свой, «Матиса», другой организации учителя или уже выданный на уроке этой школы. */
export async function getMediaAssetUrl(actor: { schoolId: string; staffUserId?: string }, assetId: string): Promise<string> {
  const extra = actor.staffUserId ? (await otherSpaces(actor.staffUserId, actor.schoolId)).map((s) => s.schoolId) : [];
  return mediaLibrary.getMediaAssetUrl(actor.schoolId, assetId, extra);
}
export { importQuestionsFromDocument } from "./document-import.js";

/** Версия материала с уже разобранным (`materialSchema`) содержимым. */
export interface LoadedMaterial {
  materialId: string;
  versionId: string;
  version: number;
  material: Material;
}

/**
 * Содержимое `material_versions.content` — `jsonb`, на запись валидируется
 * (seed-скрипт), но на чтение это внешняя по отношению к коду граница:
 * разбираем `materialSchema` здесь, а не доверяем форме из БД. `.parse`
 * заодно применяет `.default()` (shuffle/showFeedback/attemptsAllowed).
 */
function parseVersion(row: repo.MaterialVersionRow): LoadedMaterial {
  const parsed = materialSchema.safeParse(row.content);
  if (!parsed.success) {
    throw new AppError(
      500,
      "material_content_invalid",
      "Содержимое версии материала не соответствует формату",
    );
  }
  return {
    materialId: row.materialId,
    versionId: row.versionId,
    version: row.version,
    material: parsed.data,
  };
}

// ─── Материалы сервиса «Матис» ────────────────────────────────────────────────
//
// Служебное пространство (`schools.kind = 'platform'`) — обычная школа, в
// которой наша команда готовит материалы тем же редактором. Его
// ОПУБЛИКОВАННЫЕ материалы доступны на ЧТЕНИЕ любому пространству: в
// библиотеке (вкладка «Матис»), на просмотр, для назначения на урок и
// запуска задания. Черновики, ревью, форки правок, история версий и любая
// запись остаются только у самого служебного пространства — все пути записи
// ниже по-прежнему ищут материал строго в `user.schoolId`. Область прав
// доступа (CLAUDE.md, «не делегировать вслепую») — читано построчно.
//
// Э15.5: служебное пространство — библиотека «Матиса», им управляет только
// супер-админ (входит из «Платформы»). Читать её материалы пространство
// может, пока это даёт оплаченный тариф (`billingService.hasMatisLibrary`).
// Уже выданные на урок версии читаются по id версии и не отзываются.

/**
 * Э15.3 (docs/roles §4): создавать и править материалы школы может
 * администратор или методист — в том числе учитель, совмещающий роль
 * методиста. Только учитель — читатель опубликованных.
 */
function canAuthor(user: AccessTokenPayload): boolean {
  return hasRole(user, "admin") || hasRole(user, "methodist");
}

/** id библиотеки «Матиса», если она заведена, это не сама школа и тариф школы её открывает. */
async function foreignPlatformSchoolId(schoolId: string): Promise<string | null> {
  const platform = await schoolSettingsService.getPlatformSchool();
  if (!platform || platform.id === schoolId) return null;
  return (await billingService.hasMatisLibrary(schoolId)) ? platform.id : null;
}

/**
 * Опубликованная версия материала школы — то, что учитель запускает в
 * уроке (Э8.6). До Э9.8 это была буквально «последняя версия»; теперь —
 * версия по `materials.currentVersionId`, потому что поверх уже
 * опубликованного может копиться непубличный форк правок
 * (`updateMaterialDraft`/`publish` ниже) — учитель не должен получить
 * возможность выдать классу непроверенный черновик только потому, что у
 * него оказался БОЛЬШИЙ номер версии. Материал, который вообще никогда
 * не публиковался, — 404, как и отсутствующий: `findPublishedMaterialVersion`
 * не даст строк без `currentVersionId`.
 */
export async function getLatestMaterial(schoolId: string, materialId: string, userId?: string): Promise<LoadedMaterial> {
  let row = await repo.findPublishedMaterialVersion(schoolId, materialId);
  if (!row) {
    // Материал Матиса: `findPublishedMaterialVersion` и так отдаёт только
    // опубликованную версию, черновик сервиса сюда не попадёт.
    const platformId = await foreignPlatformSchoolId(schoolId);
    if (platformId) row = await repo.findPublishedMaterialVersion(platformId, materialId);
  }
  if (!row && userId) {
    // Материал другой организации, где учитель тоже состоит, — только опубликованный.
    for (const sp of await otherSpaces(userId, schoolId)) {
      row = await repo.findPublishedMaterialVersion(sp.schoolId, materialId);
      if (row) break;
    }
  }
  if (!row) {
    // Черновик своей школы выдать нельзя (его правят автосохранением — у
    // учеников менялось бы задание прямо на уроке), но и «не найден» тут
    // неправда: человек видел его в библиотеке и не понимал, что делать.
    if (await repo.findLatestMaterialVersionForEdit(schoolId, materialId)) {
      throw new AppError(409, "material_not_published", "Материал ещё не опубликован — опубликуйте его в редакторе, затем выдайте");
    }
    throw new AppError(404, "material_not_found", "Материал не найден");
  }
  return parseVersion(row);
}

/** Конкретная закреплённая версия — то, что реально видел ученик (Э8.6/8.10). */
const VERSION_CACHE_LIMIT = 200;
/**
 * Разобранные версии материала, LRU в памяти процесса. Задание на уроке
 * перечитывало и заново валидировало Zod-ом одну и ту же версию на каждом
 * тике опросов учителя (прогресс раз в 4 с, работа ученика раз в 5 с) и
 * каждом автосохранении ученика. Версию меняет только автосохранение
 * черновика в редакторе — оно и сбрасывает запись (`updateMaterialDraft`).
 */
const versionCache = new Map<string, LoadedMaterial>();

export async function getMaterialVersion(versionId: string): Promise<LoadedMaterial> {
  const cached = versionCache.get(versionId);
  if (cached) {
    versionCache.delete(versionId);
    versionCache.set(versionId, cached);
    return structuredClone(cached);
  }
  const row = await repo.findMaterialVersionById(versionId);
  if (!row) throw new AppError(404, "material_not_found", "Версия материала не найдена");
  const loaded = parseVersion(row);
  versionCache.set(versionId, loaded);
  if (versionCache.size > VERSION_CACHE_LIMIT) {
    versionCache.delete(versionCache.keys().next().value!);
  }
  return structuredClone(loaded);
}

/** Полное содержимое версии + владение/статус — то, что грузит редактор (Э9.2). */
export interface EditableMaterial extends LoadedMaterial {
  status: MaterialStatus;
  createdBy: string | null;
  /** Это версия, которую сейчас видит школа (Э9.8, `materials.currentVersionId`)? См. `materialDetailSchema.isCurrent`, `packages/shared`. */
  isCurrent: boolean;
  /** Э15.5: материал библиотеки «Матиса» из другого пространства. */
  fromPlatform?: boolean;
}

/**
 * Материал для редактора (Э9.2, §7.2 ТЗ «Редактор материала»). Видимость —
 * «личная папка» учителя (§4.2 ТЗ): свой материал — ЛЮБОЙ статус, ВСЕГДА
 * последняя версия (в т.ч. непубличный форк поверх публикации, который
 * сам ещё редактирует). Чужой материал — ТОЛЬКО опубликованная версия,
 * даже если у автора сейчас копится следующий форк (Э9.8: не важно, что
 * `findLatestMaterialVersionForEdit` для него уже вернула бы более новую
 * строку — чужому читателю её показывать нельзя, это чужая непроверенная
 * правка). admin/methodist — без ограничения, всегда последняя версия, им
 * и достаётся публикация/ревью. Отказ — 404, а не 403 (не подтверждаем
 * чужому учителю сам факт существования материала другого учителя).
 */
export async function getMaterialForEdit(
  user: AccessTokenPayload,
  materialId: string,
): Promise<EditableMaterial> {
  const latest = await repo.findLatestMaterialVersionForEdit(user.schoolId, materialId);
  if (!latest) {
    // Не своей школы — может быть материалом Матиса: любой роли только
    // опубликованная версия, только чтение (правка/публикация/версии ищут
    // материал строго в своей школе и получат 404).
    const platformId = await foreignPlatformSchoolId(user.schoolId);
    let published = platformId ? await repo.findPublishedMaterialVersionForEdit(platformId, materialId) : null;
    // Материал другой организации учителя — тоже только опубликованный и только чтение.
    if (!published) {
      for (const sp of await otherSpaces(user.sub, user.schoolId)) {
        published = await repo.findPublishedMaterialVersionForEdit(sp.schoolId, materialId);
        if (published) break;
      }
    }
    if (!published) throw new AppError(404, "material_not_found", "Материал не найден");
    return { ...parseVersion(published), status: "published", createdBy: published.createdBy, isCurrent: true, fromPlatform: true };
  }

  // Ревизия Э12.7: учитель видит ТОЛЬКО опубликованную версию (просмотр),
  // непроверенные черновики/форки — не его дело. admin/methodist — последнюю.
  if (canAuthor(user)) {
    return { ...parseVersion(latest), status: latest.status, createdBy: latest.createdBy, isCurrent: latest.versionId === latest.currentVersionId };
  }

  const published = await repo.findPublishedMaterialVersionForEdit(user.schoolId, materialId);
  if (!published) throw new AppError(404, "material_not_found", "Материал не найден");
  return { ...parseVersion(published), status: "published", createdBy: published.createdBy, isCurrent: true };
}

/**
 * Правка материала (Э9.3 — автосохранение черновика; Э9.8 — распространено
 * на любой статус). Видимость на ЗАПИСЬ строже, чем на чтение
 * (`getMaterialForEdit`): учителю доступен только СВОЙ материал вне
 * зависимости от статуса (в отличие от чтения, где чужой опубликованный
 * виден) — «личная папка» (§4.2 ТЗ) это в первую очередь про запись, право
 * читать чужой опубликованный не даёт права его менять. admin/methodist —
 * без ограничения по владению, как и на чтение. Отказ по владению — 404
 * (тот же принцип, что и в `getMaterialForEdit`, не 403).
 *
 * Три ветки по статусу/наличию форка (§8 ТЗ «правка опубликованного
 * создаёт новую версию»):
 * 1. `draft`/`review` (никогда не публиковался) — мутируем единственную
 *    версию на месте, СИНХРОНИЗИРУЕМ кэш `materials` (библиотека сразу
 *    видит новый заголовок черновика).
 * 2. `published`, и `latest.versionId === currentVersionId` (это ПЕРВАЯ
 *    правка после публикации, форка ещё нет) — форкаем новую версию
 *    (`insertNewVersion`), кэш НЕ трогаем: школа продолжает видеть старое
 *    опубликованное содержимое, пока форк не опубликуют повторно.
 * 3. `published`, и версии РАЗНЫЕ (форк уже существует, правят его дальше
 *    — иначе каждый keystroke автосохранения плодил бы новую версию) —
 *    мутируем ЕГО на месте, кэш всё ещё не трогаем.
 */
export async function updateMaterialDraft(
  user: AccessTokenPayload,
  materialId: string,
  content: Material,
): Promise<void> {
  // Ревизия Э12.7: правит материалы только admin/methodist.
  if (!canAuthor(user)) {
    throw new AppError(403, "forbidden", "Редактировать материалы может методист или администратор");
  }
  const row = await repo.findLatestMaterialVersionForEdit(user.schoolId, materialId);
  if (!row) throw new AppError(404, "material_not_found", "Материал не найден");

  if (row.status !== "published") {
    await repo.updateDraftVersionContent(row.materialId, row.versionId, content, true);
    versionCache.delete(row.versionId);
    return;
  }
  if (row.versionId === row.currentVersionId) {
    await repo.insertNewVersion(row.materialId, content, user.sub);
    return;
  }
  await repo.updateDraftVersionContent(row.materialId, row.versionId, content, false);
  versionCache.delete(row.versionId);
}

/**
 * draft → review (Э9.8, задел под §8 ТЗ — сам ТЗ называет только
 * `POST /materials/:id/publish`, но без явного шага «отправить на ревью»
 * статус `review` был бы недостижим: `materialStatusSchema` описывает его
 * как «отдан на ревью методисту/админу», значит нужно действие, которое
 * туда переводит). Права — как у `updateMaterialDraft` (владение), не как
 * у `publish` ниже: отправить свой черновик на ревью может и сам автор.
 */
export async function submitForReview(user: AccessTokenPayload, materialId: string): Promise<MaterialStatus> {
  if (!canAuthor(user)) {
    throw new AppError(403, "forbidden", "Отправить материал на ревью может методист или администратор");
  }
  const row = await repo.findLatestMaterialVersionForEdit(user.schoolId, materialId);
  if (!row) throw new AppError(404, "material_not_found", "Материал не найден");
  if (row.status !== "draft") {
    throw new AppError(409, "material_not_draft", "На ревью можно отправить только черновик");
  }
  await repo.setMaterialStatus(row.materialId, "review");
  return "review";
}

/**
 * review → draft (Э9.8) — решение РЕВЬЮЕРА (методист/админ), не самого
 * автора: в отличие от `submitForReview`, здесь роль жёстко ограничена —
 * учитель не может сам себе «одобрить» возврат, только тот, кто и
 * публикует. 404 на чужой/несуществующий материал (та же видимость, что у
 * `publish` ниже), 403 — отдельно, если это ВООБЩЕ учитель (не про
 * конкретный материал, про роль целиком, как в `createHomeworkActivity`
 * у activities).
 */
export async function returnToDraft(user: AccessTokenPayload, materialId: string): Promise<MaterialStatus> {
  if (!canAuthor(user)) {
    throw new AppError(403, "forbidden", "Вернуть материал из ревью может только методист/администратор");
  }
  const row = await repo.findLatestMaterialVersionForEdit(user.schoolId, materialId);
  if (!row) throw new AppError(404, "material_not_found", "Материал не найден");
  if (row.status !== "review") {
    throw new AppError(409, "material_not_in_review", "Материал не на ревью");
  }
  await repo.setMaterialStatus(row.materialId, "draft");
  return "draft";
}

/**
 * Публикация (Э9.8, §8 ТЗ `POST /materials/:id/publish` → «новая версия» —
 * в ответе, не обязательно новая СТРОКА: если версия уже была форкнута
 * предыдущей правкой (`updateMaterialDraft`), публикация просто
 * переставляет указатель на неё). ОДНА и та же операция для первой
 * публикации черновика И для повторной публикации форка поверх уже
 * опубликованного — различий в коде между этими случаями нет, кроме
 * проверки «есть ли вообще что публиковать» (`versionId === currentVersionId`
 * → 409, нечего). Роль — ТОЛЬКО admin/methodist (§4.2 ТЗ: учитель никогда
 * не публикует, даже свой материал) — 403 на учителя целиком, не 404: это
 * не вопрос видимости конкретного материала.
 *
 * Валидатор (Э9.9, §7.2 ТЗ «Валидация: перед публикацией…») запускается
 * ЗДЕСЬ, на сервере, не только в UI редактора — это defense in depth
 * (CLAUDE.md, «правь корень, а не обходи»): фронт может (и должен) не
 * дать нажать «Опубликовать» при известных проблемах, но именно этот
 * вызов — граница, которую нельзя обойти прямым запросом к API.
 */
export async function publish(
  user: AccessTokenPayload,
  materialId: string,
): Promise<{ version: number; versionId: string }> {
  if (!canAuthor(user)) {
    throw new AppError(403, "forbidden", "Публиковать материалы может только методист/администратор");
  }
  const row = await repo.findLatestMaterialVersionForEdit(user.schoolId, materialId);
  if (!row) throw new AppError(404, "material_not_found", "Материал не найден");
  if (row.versionId === row.currentVersionId) {
    throw new AppError(409, "nothing_to_publish", "Нет новых изменений для публикации");
  }
  const { material } = parseVersion(row);
  const issues = await validateMaterial(user.schoolId, material);
  if (issues.length > 0) {
    throw new AppError(
      409,
      "material_invalid",
      `Материал не прошёл валидацию (проблем: ${issues.length}) — откройте вкладку «Валидация»`,
    );
  }
  await repo.publishVersion(row.materialId, row.versionId, material);
  return { version: row.version, versionId: row.versionId };
}

/**
 * Отдельный запрос списка проблем (Э9.9, §7.2 ТЗ, экран «Валидация») —
 * чтобы редактор мог показать их ДО попытки публикации, не только через
 * отказ `publish` выше. Видимость — ТА ЖЕ, что у чтения материала для
 * редактора (`getMaterialForEdit`): валидность — атрибут содержимого,
 * которое пользователь и так имеет право видеть, отдельного ограничения
 * не требует.
 */
export async function validateMaterialForEdit(
  user: AccessTokenPayload,
  materialId: string,
): Promise<MaterialValidationIssue[]> {
  const loaded = await getMaterialForEdit(user, materialId);
  return validateMaterial(user.schoolId, loaded.material);
}

/**
 * История версий (Э9.8, §8 ТЗ `GET /materials/:id/versions`). Видимость —
 * ТА ЖЕ, что у права РЕДАКТИРОВАТЬ (`updateMaterialDraft`), не у права
 * читать текущее содержимое (`getMaterialForEdit`): версии — рабочий
 * инструмент того, кто материалом управляет (свой автор или admin/
 * methodist), а не то, что нужно стороннему читателю чужого опубликованного.
 */
export async function listMaterialVersions(
  user: AccessTokenPayload,
  materialId: string,
): Promise<repo.MaterialVersionSummaryRow[]> {
  const row = await repo.findLatestMaterialVersionForEdit(user.schoolId, materialId);
  if (!row) throw new AppError(404, "material_not_found", "Материал не найден");
  if (!canAuthor(user) && row.createdBy !== user.sub) {
    throw new AppError(404, "material_not_found", "Материал не найден");
  }
  return repo.listMaterialVersions(user.schoolId, materialId);
}

/**
 * Создание нового материала (Э9.10, §8 ТЗ `POST /materials`) — задел на
 * шаблоны/пустой материал (§7.1 ТЗ п.5 «методист не начинает с чистого
 * листа»): фронт уже присылает валидный `Material` целиком (шаблон
 * собран на клиенте, `material-templates.ts`), здесь только владение —
 * `createdBy = user.sub` ВСЕГДА, роль не влияет на то, чьим он станет
 * (учитель, admin, methodist — каждый заводит материал в СВОЕЙ личной
 * папке, §4.2 ТЗ). Статус всегда `draft`, что бы ни было в присланном
 * содержимом — `materialSchema` вообще не несёт поля статуса, оно
 * атрибут таблицы `materials`, не JSON-содержимого версии.
 */
export async function createMaterial(
  user: AccessTokenPayload,
  content: Material,
): Promise<{ materialId: string; versionId: string }> {
  // Ревизия Э12.7: материалы создают только admin/methodist. Учитель —
  // читатель (выбирает готовый на урок / смотрит в ЛК).
  if (!canAuthor(user)) {
    throw new AppError(403, "forbidden", "Материалы создаёт методист или администратор");
  }
  return repo.insertMaterial(user.schoolId, user.sub, content);
}

/**
 * Э15.5 (docs/roles/spec §6.1): копия материала «Матиса» в библиотеку своей
 * школы — черновиком, автор копии — тот, кто копировал. Оригинал не
 * меняется; дальше копия живёт как любой материал школы. Картинки и аудио
 * остаются файлами библиотеки «Матиса» (`media-library.ts` их отдаёт).
 */
export async function copyPlatformMaterial(
  user: AccessTokenPayload,
  materialId: string,
): Promise<{ materialId: string; versionId: string }> {
  if (!canAuthor(user)) {
    throw new AppError(403, "forbidden", "Копировать в библиотеку школы может методист или администратор");
  }
  const platformId = await foreignPlatformSchoolId(user.schoolId);
  const row = platformId ? await repo.findPublishedMaterialVersion(platformId, materialId) : null;
  if (!row) throw new AppError(404, "material_not_found", "Материал не найден");
  return repo.insertMaterial(user.schoolId, user.sub, parseVersion(row).material);
}

/**
 * Библиотека материалов (Э9.1, §7.2 ТЗ). Видимость по роли — «личная папка»
 * учителя (§4.2 ТЗ, «учитель создаёт материалы только в личной папке, без
 * публикации в общую библиотеку»): учитель видит свои материалы ЛЮБОГО
 * статуса + чужие ТОЛЬКО опубликованные; admin/methodist видят всё —
 * именно им и достаётся публикация/ревью (Э9.8). Область прав доступа
 * (CLAUDE.md, «не делегировать вслепую») — решение читано и написано
 * построчно, а не сгенерировано.
 */
/** Сводки материалов по id (Э12: список «домашки» урока). Молча пропускает id не из этой школы. */
export async function getMaterialSummaries(
  schoolId: string,
  ids: string[],
): Promise<repo.MaterialSummaryRow[]> {
  const unique = [...new Set(ids)];
  const own = await repo.findMaterialSummariesByIds(schoolId, unique);
  const rest = unique.filter((id) => !own.some((m) => m.id === id));
  const platformId = rest.length > 0 ? await foreignPlatformSchoolId(schoolId) : null;
  if (!platformId) return own;
  // Материалы Матиса — только опубликованные.
  const platform = await repo.findMaterialSummariesByIds(platformId, rest);
  return [...own, ...platform.filter((m) => m.status === "published")];
}

/**
 * Материал доступен школе? (Э12: перед назначением материала уроку.) Свой —
 * любой статус, как было; материал Матиса — только опубликованный.
 */
export async function assertMaterialInSchool(schoolId: string, materialId: string): Promise<void> {
  const [row] = await getMaterialSummaries(schoolId, [materialId]);
  if (!row) throw new AppError(404, "material_not_found", "Материал не найден");
  if (row.archivedAt) throw new AppError(404, "material_archived", "Материал убран в архив");
}

/**
 * Другие пространства, где состоит пользователь (не текущее и не «Матис»):
 * учитель школы может выдать на своём уроке опубликованный материал
 * организации, где он тоже работает (решение владельца 2026-12-12).
 */
export async function otherSpaces(userId: string, schoolId: string): Promise<{ schoolId: string; name: string }[]> {
  const platform = await schoolSettingsService.getPlatformSchool();
  const spaces = await membershipsService.listSpaces(userId, schoolId);
  return spaces
    .filter((s) => !s.active && s.kind !== "platform" && s.schoolId !== platform?.id)
    .map((s) => ({ schoolId: s.schoolId, name: s.name }));
}

export async function listMaterials(
  user: AccessTokenPayload,
  query: ListMaterialsQuery,
): Promise<repo.MaterialSummaryRow[]> {
  if (query.source === "space") {
    // Только опубликованное и только из пространства, где пользователь состоит.
    if (!query.spaceId) return [];
    const spaces = await otherSpaces(user.sub, user.schoolId);
    if (!spaces.some((sp) => sp.schoolId === query.spaceId)) {
      throw new AppError(403, "forbidden", "Нет доступа к материалам этого пространства");
    }
    return repo.listMaterials(query.spaceId, {
      subject: query.subject,
      grade: query.grade,
      topic: query.topic,
      q: query.q,
      status: "published",
      restrictToOwnerOrPublished: undefined,
      archived: false,
    });
  }
  if (query.source === "platform") {
    // Вкладка «Матис»: только опубликованное, для любой роли, если тариф открывает библиотеку.
    const platformId = await foreignPlatformSchoolId(user.schoolId);
    if (!platformId) return [];
    return repo.listMaterials(platformId, {
      subject: query.subject,
      grade: query.grade,
      topic: query.topic,
      q: query.q,
      status: "published",
      restrictToOwnerOrPublished: undefined,
      archived: false,
    });
  }
  // Ревизия Э12.7: учитель видит в библиотеке только ОПУБЛИКОВАННЫЕ
  // материалы (выбирает готовый на урок / открывает на просмотр).
  const teacher = !canAuthor(user);
  return repo.listMaterials(user.schoolId, {
    subject: query.subject,
    grade: query.grade,
    topic: query.topic,
    q: query.q,
    status: teacher ? "published" : query.status,
    restrictToOwnerOrPublished: undefined,
    // Архив видят только авторы.
    archived: teacher ? false : (query.archived ?? false),
  });
}

/** Убрать материал своего пространства в архив (автор). Учителя его больше не видят. */
export async function archiveMaterial(user: AccessTokenPayload, materialId: string): Promise<Date> {
  if (!canAuthor(user)) throw new AppError(403, "forbidden", "Убирать материалы в архив может методист или администратор");
  const at = new Date();
  if (!(await repo.setMaterialArchived(user.schoolId, materialId, at))) {
    throw new AppError(404, "material_not_found", "Материал не найден");
  }
  return at;
}

/** Вернуть материал из архива в библиотеку (автор). */
export async function restoreMaterial(user: AccessTokenPayload, materialId: string): Promise<void> {
  if (!canAuthor(user)) throw new AppError(403, "forbidden", "Возвращать материалы из архива может методист или администратор");
  if (!(await repo.setMaterialArchived(user.schoolId, materialId, null))) {
    throw new AppError(404, "material_not_found", "Материал не найден");
  }
}

const ARCHIVE_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
let archiveCleanupTimer: ReturnType<typeof setInterval> | null = null;

/** Удалить материалы, пролежавшие в архиве `MATERIAL_ARCHIVE_DAYS` дней и ни разу не выданные. */
export async function runMaterialArchiveCleanupOnce(now = new Date()): Promise<number> {
  return repo.purgeArchivedMaterials(new Date(now.getTime() - MATERIAL_ARCHIVE_DAYS * 24 * 60 * 60 * 1000));
}

export function startMaterialArchiveCleanup(): void {
  if (archiveCleanupTimer) return;
  archiveCleanupTimer = setInterval(() => {
    runMaterialArchiveCleanupOnce().catch((err) => logTaskFailure("materials.archive_cleanup", err));
  }, ARCHIVE_CLEANUP_INTERVAL_MS);
  archiveCleanupTimer.unref?.();
}

export function stopMaterialArchiveCleanup(): void {
  if (archiveCleanupTimer) {
    clearInterval(archiveCleanupTimer);
    archiveCleanupTimer = null;
  }
}

/**
 * Вкладки библиотеки (`GET /materials/sources`): «Матис» — если служебное
 * пространство заведено (для него самого это его же вкладка `school`,
 * со всеми статусами по его роли); своё пространство — если в нём есть
 * материалы, видимые этому пользователю (та же видимость, что у
 * `listMaterials`).
 */
export async function listMaterialSources(user: AccessTokenPayload): Promise<MaterialSourcesResponse> {
  const platform = await schoolSettingsService.getPlatformSchool();
  const items: MaterialSourcesResponse["items"] = [];
  if (platform && platform.id === user.schoolId) {
    const own = await listMaterials(user, { source: "school" });
    items.push({ source: "school", label: "Матис", count: own.length });
    return { items };
  }
  if (platform && (await foreignPlatformSchoolId(user.schoolId))) {
    const rows = await listMaterials(user, { source: "platform" });
    items.push({ source: "platform", label: "Матис", count: rows.length });
  }
  const own = await listMaterials(user, { source: "school" });
  if (own.length > 0) {
    const name = await schoolSettingsService.getSchoolName(user.schoolId);
    items.push({ source: "school", label: name ?? "Материалы пространства", count: own.length });
  }
  for (const sp of await otherSpaces(user.sub, user.schoolId)) {
    const rows = await listMaterials(user, { source: "space", spaceId: sp.schoolId });
    if (rows.length > 0) items.push({ source: "space", label: sp.name, count: rows.length, schoolId: sp.schoolId });
  }
  return { items };
}
