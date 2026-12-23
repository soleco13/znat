import { useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw, convertToExcalidrawElements, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import type { BinaryFileData, DataURL } from "@excalidraw/excalidraw/types";
import type { FileId, OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider";
import { ExcalidrawBinding } from "y-excalidraw";
import * as Y from "yjs";
import {
  ImagePlus,
  Maximize2,
  MoreHorizontal,
  Navigation,
  Plus,
  Presentation,
  Redo2,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { CANVAS_AUTH_RETRYABLE_REASONS, CANVAS_IMAGE_MAX_BYTES, GUEST_CANVAS_TOKEN_MARKER } from "@school/shared";
import type { CanvasImageUploadResponse, Deck } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAuthStore } from "@/shared/auth-store";
import { useGuestSessionStore } from "@/features/guest/guest-session-store";
import { apiFetch, getFreshAccessToken } from "@/shared/api-client";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Separator } from "@/shared/ui/separator";
import { SimpleTooltip } from "@/shared/ui/tooltip";
import {
  BACKGROUND_KIND_LABELS,
  PageBackground,
  SlideThumb,
  type BackgroundKind,
  type SlidePageRef,
} from "./PageBackground.js";
import { getPdfPageSizes } from "./pdf.js";
import { MobileToolRail, type RailTool } from "./MobileToolRail.js";
import { SlideSearch } from "./SlideSearch.js";
import { MediaLoader } from "@/shared/ui/media-loader";
import type { BoardViewportState } from "./board-lead.js";
import { useBoardFollow } from "./use-board-follow.js";
import { createCoalescingApi, paceUpstream, throttleWhen, useBoardLinkPoor } from "./board-link.js";
import { acquireBoardSession, recalledViewport, releaseBoardSession, rememberViewport, type BoardViewport } from "./board-session.js";
import { undoManagerFor } from "./board-undo.js";
import "@excalidraw/excalidraw/index.css";
import "./Board.css";
import { clientSessionId, track } from "../../shared/telemetry.js";

/** Наибольшая сторона изображения при первой вставке на холст (мировые
 *  единицы, не зависят от zoom) — сервер уже прислал ресайз до 2000px
 *  (Э3.10), это отдельное ограничение под удобный начальный размер на
 *  экране; дальше учитель/ученик масштабирует вручную как обычный элемент. */
const PLACED_IMAGE_MAX_SIDE = 480;

/** Разрешённые для загрузки на доску типы (Э3.10, §3.3 ТЗ) — зеркалит `canvasImageMimeTypeSchema` из packages/shared. */
const ACCEPTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** Сторона, до которой ужимаем фото в браузере, если перекодируем его сами (сервер всё равно режет до 2000). */
const CLIENT_REENCODE_MAX_SIDE = 2000;

/** Картинка ли это. У HEIC тип бывает пустым — тогда смотрим на расширение. */
function isImageFile(f: File): boolean {
  return f.type.startsWith("image/") || (!f.type && /\.(heic|heif)$/i.test(f.name));
}

/**
 * Фото, которое сервер не примет как есть: HEIC/HEIF с iPhone (при вставке и
 * перетаскивании Safari не перекодирует его сам), пустой тип файла или
 * снимок больше предела. Браузер, который умеет его показать, перекодирует
 * в JPEG до 2000 px — так фото с телефона ложится на доску, а не
 * отклоняется. Не смог раскодировать — `null`, покажем понятную ошибку.
 */
async function toUploadableImage(file: File): Promise<File | null> {
  if (ACCEPTED_IMAGE_TYPES.has(file.type) && file.size <= CANVAS_IMAGE_MAX_BYTES) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.max(img.naturalWidth, img.naturalHeight);
    if (!side) return null;
    const scale = Math.min(1, CLIENT_REENCODE_MAX_SIDE / side);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob || blob.size > CANVAS_IMAGE_MAX_BYTES) return null;
    return new File([blob], "photo.jpg", { type: "image/jpeg" });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Э3.12, §3.4 ТЗ: «максимум элементов на страницу, предупреждение при
 * приближении. Доска не деградирует». Было 500; с 2026-12-16 — 1000: каждый
 * штрих пера — отдельный объект, и репетитор упёрся в предел за один урок. Это перформанс-ограничитель, не
 * граница доступа — enforcement клиентский (у всех клиентов одинаковый, а
 * рисование и так под `canDraw`); при достижении лимита локальные новые
 * элементы откатываются, удаление/правка существующих остаются доступны,
 * чтобы можно было разгрузить страницу.
 */
const PAGE_ELEMENT_LIMIT = 1000;
const PAGE_ELEMENT_WARN_AT = 900;

/**
 * Э12.7 — фиксированный id первой страницы доски. Если два клиента откроют
 * ещё пустой холст одновременно, оба вызовут `pagesMap.set(FIRST_PAGE_ID, …)`
 * — Yjs сольёт их в ОДНУ запись (та же ключевая строка), а не создаст две
 * копии листа. Инициализация к тому же отложена до синхронизации с сервером
 * (см. эффект ниже), так что в норме гонки нет вовсе.
 */
const FIRST_PAGE_ID = "board-page-1";
/** §6.5: не больше 3 листов доски (слайды презентации — отдельно, не в счёт). */
const MAX_BOARD_PAGES = 3;
/** Сколько правки могут ждать подтверждения сервера без единого ack, прежде чем считаем синхронизацию сломанной. */
const SYNC_STALL_MS = 5000;
/** Потолок паузы перед повторной авторизацией доски после временного отказа. */
const AUTH_RETRY_MAX_MS = 15_000;
/**
 * Сколько отказов «нет токена» подряд терпим, прежде чем перестать стучаться.
 * Без потолка вкладка без доступа (кука гостя пропала, сессия кончилась)
 * переподключалась к доске раз в ~30 с часами: 8.12 — 1 843 раза за вечер.
 * Возвращение на вкладку пробует снова.
 */
const AUTH_MISSING_TOKEN_MAX = 6;
/** Сервер закрыл доску, потому что участника удалили из урока (canvas/hocuspocus.ts). */
const REMOVED_CLOSE_CODE = 4403;

/** Стабильный цвет курсора участника — из userId, без похода на сервер (Э3.9). */
function cursorColorFor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return `hsl(${hash % 360}, 70%, 45%)`;
}

/** Ширина слайда в координатах доски — как `SLIDE_WORLD_WIDTH` в PageBackground.tsx. */
const SLIDE_FIT_WIDTH = 1000;

/** Диапазон зума самого Excalidraw — за его пределами `updateScene` молча не применится. */
function clampZoom(value: number): number {
  return Math.min(30, Math.max(0.1, value));
}

/** Границы слайда или записей листа в координатах холста. */
function contentBounds(api: ExcalidrawImperativeAPI, slide: SlidePageRef | null) {
  return slide
    ? ([0, 0, SLIDE_FIT_WIDTH, SLIDE_FIT_WIDTH * (slide.width > 0 ? slide.height / slide.width : 0.75)] as const)
    : getCommonBounds(api.getSceneElements());
}

/** Строка инструментов снизу (телефон горизонтально) вместе с отступами. */
const TOOL_ROW_H = 60;
/** Вид ведущего — не чаще 20 раз в секунду, последнее положение доходит всегда. */
const VIEWPORT_SEND_MS = 50;
const STROKES_SEND_MS = 400;

/** Вписать слайд или записи листа между окнами камер и инструментами. Крупнее 100 % не делаем. */
function fitBetween(
  api: ExcalidrawImperativeAPI,
  size: { width: number; height: number },
  inset: { top: number; bottom: number },
  [x1, y1, x2, y2]: readonly [number, number, number, number],
) {
  const h = Math.max(1, size.height - inset.top - inset.bottom);
  const zoom = clampZoom(Math.min(1, Math.min(size.width / Math.max(1, x2 - x1), h / Math.max(1, y2 - y1)) * 0.94));
  const view = {
    scrollX: size.width / 2 / zoom - (x1 + x2) / 2,
    scrollY: (inset.top + h / 2) / zoom - (y1 + y2) / 2,
    zoom,
  };
  api.updateScene({
    appState: { scrollX: view.scrollX, scrollY: view.scrollY, zoom: { value: zoom as NormalizedZoomValue } },
  });
  return view;
}
const NO_LEADS: readonly string[] = [];
type UserAwarenessState = { id: string; name: string; color: string; role: string };

/**
 * Метаданные страницы холста (Э3.6/Э3.7, §3.4/§4.3 ТЗ:
 * `Y.Map "pages"` → `pageId → { backgroundAssetId, order, kind }`).
 * `backgroundAssetId` (фон-изображение, загруженное вручную) остаётся
 * зарезервированным полем без своего UI. `slide` (Э4.6) заполняется при
 * импорте презентации: страница с `kind: "image"` показывает отрендеренный
 * слайд как фон, поверх которого можно рисовать.
 */
type PageMeta = {
  order: number;
  backgroundAssetId: string | null;
  kind: BackgroundKind;
  slide?: SlidePageRef | null;
};

function sortedPageEntries(pagesMap: Y.Map<PageMeta>): Array<[string, PageMeta]> {
  return [...pagesMap.entries()].sort((a, b) => a[1].order - b[1].order);
}

/**
 * Доска урока (Э3.4–Э3.6, §3.4/§4.3 ТЗ). Один общий `Y.Doc` на урок, с
 * Э3.6 — бесконечная лента страниц: элементы каждой страницы лежат в
 * СВОЁМ `Y.Array "elements:{pageId}"` (было единое `"elements"` без
 * разбивки в Э3.5 — миграции нет и не нужно, реальных уроков в БД ещё
 * не существует, проект ещё не запущен).
 *
 * Жизненный цикл разделён на три независимых `useEffect`, каждый со
 * своей парой create/destroy (область Y.Doc — «не делегировать вслепую»
 * CLAUDE.md, ошибка здесь означает утечку сети/памяти на каждом
 * переключении страницы или перерендере):
 * 1. Подключение (`Y.Doc` + `HocuspocusProvider`) — зависит только от
 *    `lessonId` и наличия токена, не пересоздаётся при листании страниц.
 * 2. Синхронизация списка страниц и `activePageId` из `Y.Map`ов
 *    `"pages"`/`"meta"` — зависит от `ydoc` (готовности подключения №1).
 * 3. `ExcalidrawBinding` — привязывается к `Y.Array` ИМЕННО активной
 *    страницы, пересоздаётся при каждой смене `activePageId` (у
 *    `y-excalidraw` одна привязка = один массив элементов = одна сцена,
 *    отдельного API «переключить сцену на лету» у пакета нет — смена
 *    страницы технически и есть destroy+create новой привязки).
 *
 * `canDraw` (Э3.8, §5.2 ТЗ) переключает Excalidraw в `viewModeEnabled` —
 * это UX-слой, не единственная защита: авторитетное решение уже принято
 * сервером на уровне `connectionConfig.readOnly` в `canvas/hocuspocus.ts`
 * (Yjs-обновления от read-only подключения молча отбрасываются вне
 * зависимости от того, что показывает клиентский UI).
 *
 * Э3.9 добавляет курсоры (через `awareness` + `binding.onPointerUpdate`,
 * см. проп `onPointerUpdate` у `<Excalidraw>`) и «следовать за учителем»
 * (свой awareness-канал `viewport`, отдельный от того, что использует сам
 * `y-excalidraw`).
 */
export function Board({
  lessonId,
  canDraw,
  decks = [],
  onClose,
  connectionToken,
  readOnlyChrome = false,
  leadIds = NO_LEADS,
  teacher,
  keepAlive = false,
  invisible = false,
  deckRequest = null,
  onDeckRequestDone,
  onImportedDecksChange,
  cams,
}: {
  lessonId: string;
  canDraw: boolean;
  /** Ведёт урок (в т.ч. гость с правами учителя). Не задано — по роли аккаунта. */
  teacher?: boolean;
  /** В уроке: подключение к доске живёт после размонтирования (board-session.ts). */
  keepAlive?: boolean;
  /** Э4.6: готовые презентации урока — учитель импортирует их слайды как страницы. */
  decks?: Deck[];
  /** Э12.7 §6.5: «Скрыть доску» в шапке доски (у учителя) — возврат к плиткам. */
  onClose?: () => void;
  /** Невидимый админ: ни курсора, ни имени, ни viewport в awareness — его не видно и на доске. */
  invisible?: boolean;
  /**
   * Э10.6 — шаблон записи (`/egress`) вне `RequireAuth`: там нет ни
   * `useAuthStore`, ни гостевой сессии, подключаться нечем. Recorder-токен
   * приходит извне и идёт в Hocuspocus вместо access-токена/гостевого
   * маркера. Для обычного урока не передаётся — поведение не меняется.
   */
  connectionToken?: string;
  /**
   * Э10.6 — шаблон записи: без панели страниц/меню «Ещё»/кнопки «Скрыть
   * доску» (recorder ни с чем из этого не взаимодействует, а в кадр записи
   * чужая UI-хром попадать не должна). Сам Excalidraw уже read-only через
   * `canDraw={false}` → `viewModeEnabled`; это только про наш тулбар поверх.
   */
  readOnlyChrome?: boolean;
  /**
   * Кто может вести доску: персонал и внешние участники с правами учителя, id
   * из состава урока (сервер). За ведущим следуют ученики и запись — см.
   * board-lead.ts и use-board-follow.ts.
   */
  leadIds?: readonly string[];
  /**
   * Боковая панель урока (2026-12-11): `show` — показать презентацию на
   * доске (не на холсте — импортировать слайды, как пункт меню доски; уже
   * на холсте — перейти к её первому слайду); `remove` — убрать её слайды
   * с доски. `nonce` — повторное нажатие той же презентации тоже срабатывает.
   */
  deckRequest?: { deckId: string; nonce: number; action: "show" | "remove" } | null;
  onDeckRequestDone?: () => void;
  /** Какие презентации сейчас на холсте — для отметки «На доске» в панели. */
  onImportedDecksChange?: (deckIds: string[]) => void;
  /**
   * Телефон горизонтально: левый верхний угол доски занят окнами камер такого
   * размера. Задано — инструменты строкой снизу, а содержимое вписывается мимо камер.
   */
  cams?: { w: number; h: number };
}) {
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null);
  /**
   * Excalidraw закончил запуск (`isLoading` снят). До этого он асинхронно
   * подставляет начальную сцену из `initialData` — пустую. Привязка, созданная
   * раньше, видит эту пустую сцену как «удалили всё» и стирает элементы из
   * общего документа. Пока документ при открытии доски был пустым (до
   * синхронизации), это было незаметно; с сохранённой между сменами стейджа
   * доской (board-session.ts) — стирало доску у всех (UX-аудит 2026-10-13).
   */
  const [excalidrawReady, setExcalidrawReady] = useState(false);
  useEffect(() => {
    setExcalidrawReady(false);
    if (!excalidrawAPI) return;
    let raf = 0;
    const wait = () => {
      if (!excalidrawAPI.getAppState().isLoading) {
        setExcalidrawReady(true);
        return;
      }
      raf = requestAnimationFrame(wait);
    };
    wait();
    return () => cancelAnimationFrame(raf);
  }, [excalidrawAPI]);
  // Для MobileToolRail (телефон/планшет, §см. Board.css `.App-toolbar--mobile`) —
  // какой инструмент активен сейчас, чтобы подсвечивать нужную кнопку.
  // Источник истины один: `AppState.activeTool` самого Excalidraw, синка —
  // через `onChange` (он же используется для лимита элементов страницы).
  const [railActiveTool, setRailActiveTool] = useState<RailTool>("selection");
  const [railLocked, setRailLocked] = useState(false);
  const hasAccessToken = useAuthStore((s) => !!s.accessToken);
  const me = useAuthStore((s) => s.user);
  const guestSession = useGuestSessionStore((s) => s.session);
  // Ученик по ссылке этого урока — гость, даже если в этом браузере выполнен
  // вход в учительский аккаунт (как `useRoomIdentity`). Раньше доска шла с
  // учительским токеном, сервер не находил урок в его школе — у ученика с
  // телефона доска не открывалась (2026-12-11).
  const isGuest = !!guestSession && (guestSession.lessonId === lessonId || !me);
  const asStaff = hasAccessToken && !isGuest;
  const role = me?.role;
  const isTeacher = teacher ?? (role === "teacher" || role === "admin");
  /** Ведёт доску: его вид видят остальные. Невидимый администратор — зритель. */
  const isLead = isTeacher && !invisible && !readOnlyChrome;
  const boardContainerRef = useRef<HTMLDivElement>(null);
  /** Колонка миниатюр слайдов — прокрутить к текущему слайду. */
  const slideRailRef = useRef<HTMLDivElement>(null);
  // Обёртка непосредственно вокруг <Excalidraw> — нужна `y-excalidraw` для
  // перехвата Ctrl+Z/Ctrl+Shift+Z (capture-слушатель keydown) и для поиска
  // кнопок «Undo»/«Redo» в тулбаре по `[aria-label]` (Э3.11).
  const excalidrawWrapperRef = useRef<HTMLDivElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Э4.6: выбранная в селекторе презентация для импорта + короткая заметка.
  const [importDeckId, setImportDeckId] = useState<string>("");
  const [importNote, setImportNote] = useState<string | null>(null);

  // Храним `provider`, а не голый `Y.Doc` — `ExcalidrawBinding` реально
  // требует живой `Awareness` (см. комментарий у binding-эффекта ниже), а
  // `provider.awareness` создаётся и живёт вместе с провайдером. `Y.Doc`
  // при этом создаём и уничтожаем САМИ явно, а не полагаемся на
  // провайдер: `HocuspocusProvider.destroy()` **не** вызывает
  // `document.destroy()`, даже для документа, который он сам же создал
  // бы по умолчанию (не передай мы `document` в конфиг) — проверено
  // чтением исходника `HocuspocusProvider.ts#destroy()`. Раз ответственность
  // за уничтожение документа провайдер на себя не берёт ни в каком случае,
  // документ должен создаваться и уничтожаться на нашей стороне явно.
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null);
  const [pages, setPages] = useState<Array<[string, PageMeta]>>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  useEffect(() => {
    slideRailRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activePageId]);
  const ydoc = provider?.document ?? null;

  // Слабая связь у ЭТОГО участника — доска переходит в экономный режим
  // (см. board-link.ts). Объявлено до эффекта создания провайдера: при
  // размонтировании React снимает эффекты по порядку, и штатная отправка
  // возвращается провайдеру раньше, чем он уничтожается.
  const linkPoor = useBoardLinkPoor(provider);

  // Первая синхронизация доски: до неё холст пустой, на плохой связи — долго.
  // Показываем лоадер, чтобы пустота не выглядела поломкой. После
  // переподключений не показываем — содержимое на экране уже есть.
  const [boardSynced, setBoardSynced] = useState(false);
  useEffect(() => {
    setBoardSynced(provider?.isSynced ?? false);
    if (!provider) return;
    const onSynced = () => setBoardSynced(true);
    provider.on("synced", onSynced);
    return () => {
      provider.off("synced", onSynced);
    };
  }, [provider]);
  const linkPoorRef = useRef(false);
  useEffect(() => {
    linkPoorRef.current = linkPoor;
  }, [linkPoor]);
  useEffect(() => {
    if (!provider || !linkPoor) return;
    return paceUpstream(provider);
  }, [provider, linkPoor]);

  useEffect(() => {
    // Э12.6: персонал подключается с access-токеном; гость-ученик — с
    // литералом-маркером (`HocuspocusProvider` не шлёт auth-сообщение при
    // пустом токене), доступ проверяется по httpOnly-куке `guest_session`
    // в `canvas/hocuspocus.ts#resolveCanvasConnectionActor`.
    // Персонал — функцией: провайдер зовёт её на каждом (пере)подключении, и
    // после обрыва или перезапуска сервера уходит свежий токен, а не истёкший
    // из памяти. Поэтому и зависимость эффекта — наличие токена, а не его
    // значение: плановое обновление токена больше не пересоздаёт Y.Doc посреди урока.
    const token =
      connectionToken ??
      (asStaff
        ? async () => (await getFreshAccessToken()) ?? ""
        : isGuest
          ? GUEST_CANVAS_TOKEN_MARKER
          : null);
    if (!token) return;

    // Подключение берём из сессии доски (board-session.ts): в уроке оно
    // переживает смену стейджа — вместе с историей «Отменить» и без новой
    // синхронизации; создаётся здесь один раз на урок и вид входа.
    const sessionKey = `${lessonId}|${connectionToken ? "recorder" : asStaff ? "staff" : "guest"}`;
    const sessionProvider = acquireBoardSession(sessionKey, () => {
    const doc = new Y.Doc();
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    // События доски — в серверный лог (shared/telemetry.ts); сессия вкладки
    // в `cs` связывает их с серверными строками этого подключения.
    let syncStartedAt = Date.now();
    let connects = 0;
    let authFailures = 0;
    let authRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let destroyed = false;
    // Доступа к доске нет и повтор не поможет: закрываем сокет без
    // автопереподключения провайдера. `parked` — остановились из-за
    // «нет токена»; такую доску будит возвращение на вкладку.
    let parked = false;
    const stopReconnecting = () => {
      if (authRetryTimer) clearTimeout(authRetryTimer);
      authRetryTimer = null;
      nextProvider.configuration.websocketProvider.disconnect();
    };
    const onVisible = () => {
      if (destroyed || !parked || document.visibilityState !== "visible") return;
      parked = false;
      authFailures = 0;
      void nextProvider.configuration.websocketProvider.connect();
    };
    document.addEventListener("visibilitychange", onVisible);
    // Hocuspocus после отказа в авторизации оставляет сокет открытым и сам
    // не повторяет: доска висела на «Загружаем доску…» или, хуже, после
    // переподключения посреди урока молча переставала синхронизироваться.
    // Новый токен уходит только при открытии сокета — переоткрываем его.
    const reopenSocket = () => {
      authRetryTimer = null;
      if (destroyed) return;
      const socket = nextProvider.configuration.websocketProvider;
      if (socket.status !== WebSocketStatus.Connected) {
        void socket.connect();
        return;
      }
      const onDisconnect = () => {
        socket.off("disconnect", onDisconnect);
        if (!destroyed) void socket.connect();
      };
      socket.on("disconnect", onDisconnect);
      socket.disconnect();
    };
    track("whiteboard_sync_started", { lessonId });
    const nextProvider = new HocuspocusProvider({
      url: `${protocol}//${location.host}/collab?cs=${encodeURIComponent(clientSessionId)}`,
      name: lessonId,
      document: doc,
      token,
      onConnect: () => {
        connects += 1;
        if (connects > 1) syncStartedAt = Date.now();
      },
      onSynced: ({ state }) => {
        if (state) track("whiteboard_synced", { lessonId, durationMs: Date.now() - syncStartedAt, connects });
      },
      onAuthenticated: () => {
        authFailures = 0;
      },
      onAuthenticationFailed: ({ reason }) => {
        track("whiteboard_sync_failed", { lessonId, stage: "auth", reason, attempt: authFailures });
        if (!CANVAS_AUTH_RETRYABLE_REASONS.includes(reason)) {
          stopReconnecting();
          return;
        }
        if (reason === "missing_token" && authFailures >= AUTH_MISSING_TOKEN_MAX) {
          parked = true;
          stopReconnecting();
          return;
        }
        if (authRetryTimer) return;
        const delay = Math.min(1000 * 2 ** authFailures, AUTH_RETRY_MAX_MS);
        authFailures += 1;
        authRetryTimer = setTimeout(reopenSocket, delay);
      },
      onClose: ({ event }) => {
        track("whiteboard_disconnected", { lessonId, closeCode: event.code, online: navigator.onLine });
        if (event.code === REMOVED_CLOSE_CODE) stopReconnecting();
      },
    });
    return {
      provider: nextProvider,
      // Единственное место, где уничтожаются провайдер и документ доски.
      dispose: () => {
        destroyed = true;
        document.removeEventListener("visibilitychange", onVisible);
        if (authRetryTimer) clearTimeout(authRetryTimer);
        nextProvider.destroy();
        doc.destroy();
      },
    };
    });
    setProvider(sessionProvider);

    return () => {
      setProvider(null);
      setPages([]);
      setActivePageId(null);
      releaseBoardSession(sessionKey, keepAlive);
    };
  }, [lessonId, asStaff, isGuest, connectionToken, keepAlive]);

  // Пока клиент read-only, y-excalidraw всё равно пишет в Y.Doc (например,
  // зеркалит загруженные картинки в `assets`), и сервер эти правки отбрасывает.
  // После выдачи права Yjs держит все следующие правки клиента в pending — им
  // не хватает отброшенного начала, — и до учителя ничего не доходит. Повторный
  // SyncStep1 заставляет сервер запросить у клиента всё недостающее, дыра
  // закрывается (проверено на живом Hocuspocus 4.6).
  useEffect(() => {
    if (canDraw && provider?.isSynced) provider.forceSync();
  }, [provider, canDraw]);

  // Сторож синхронизации: правки ждут подтверждения, а подтверждений нет
  // `SYNC_STALL_MS` подряд (сервер отбрасывает их или сокет умер без close,
  // как бывает на мобильной сети) — молча повторяем SyncStep1, пока не
  // пройдёт. Надписи ученику не показываем: на уроке она только отвлекает.
  useEffect(() => {
    // Без права рисовать сервер отбрасывает любую локальную правку, ждать
    // подтверждения нечего.
    if (!provider || !canDraw) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = provider.unsyncedChanges;
    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const arm = () => {
      stop();
      timer = setTimeout(() => {
        timer = null;
        track("whiteboard_sync_failed", { lessonId, stage: "stall", unsyncedChanges: provider.unsyncedChanges });
        provider.forceSync();
      }, SYNC_STALL_MS);
    };
    const onUnsyncedChanges = ({ number }: { number: number }) => {
      if (number === 0) {
        stop();
      } else if (number < last || !timer) {
        arm();
      }
      last = number;
    };
    provider.on("unsyncedChanges", onUnsyncedChanges);
    return () => {
      stop();
      provider.off("unsyncedChanges", onUnsyncedChanges);
    };
  }, [provider, canDraw, lessonId]);

  useEffect(() => {
    if (!ydoc || !provider) return;
    const pagesMap = ydoc.getMap<PageMeta>("pages");
    const metaMap = ydoc.getMap<unknown>("meta");

    const syncPages = () => setPages(sortedPageEntries(pagesMap));
    // Активная страница: если её id пропал из `pagesMap` (пришла
    // синхронизация с сервером и локально созданная временная страница
    // затёрлась, или лист удалили) — показываем первую существующую, а не
    // пустоту. Именно это чинит «ученик не видит лист учителя».
    const syncActivePage = () => {
      const id = metaMap.get("activePageId") as string | undefined;
      if (id && pagesMap.has(id)) setActivePageId(id);
      else setActivePageId(sortedPageEntries(pagesMap)[0]?.[0] ?? null);
    };

    // Первую страницу создаём ТОЛЬКО после синхронизации с сервером: до неё
    // локально пустой (ещё не загруженный) документ выглядит как «страниц
    // нет», и каждый вошедший плодил бы свою копию листа. Фиксированный
    // `FIRST_PAGE_ID` — страховка от остаточной гонки.
    let initialized = false;
    const initFirstPage = () => {
      if (initialized) return;
      initialized = true;
      ydoc.transact(() => {
        if (pagesMap.size === 0) {
          pagesMap.set(FIRST_PAGE_ID, { order: 0, backgroundAssetId: null, kind: "blank" });
        }
        const active = metaMap.get("activePageId") as string | undefined;
        if (!active || !pagesMap.has(active)) {
          metaMap.set("activePageId", sortedPageEntries(pagesMap)[0]![0]);
        }
      });
      syncPages();
      syncActivePage();
    };

    if (provider.isSynced) initFirstPage();
    else provider.on("synced", initFirstPage);

    syncPages();
    syncActivePage();
    pagesMap.observe(syncPages);
    pagesMap.observe(syncActivePage);
    metaMap.observe(syncActivePage);
    return () => {
      provider.off("synced", initFirstPage);
      pagesMap.unobserve(syncPages);
      pagesMap.unobserve(syncActivePage);
      metaMap.unobserve(syncActivePage);
    };
  }, [ydoc, provider]);

  // Экземпляр привязки в состоянии (не только внутри эффекта) — нужен
  // снаружи, чтобы прокинуть `binding.onPointerUpdate` в проп `<Excalidraw
  // onPointerUpdate>` (Э3.9, курсоры собеседников: см. эффект ниже).
  const [binding, setBinding] = useState<ExcalidrawBinding | null>(null);
  // Свой курсор при слабой связи — не чаще раза в 100 мс (последнее положение).
  const pointerUpdate = useMemo(
    () => (binding && !invisible ? throttleWhen(binding.onPointerUpdate, () => linkPoorRef.current) : undefined),
    [binding, invisible],
  );

  // Э3.11: `Y.UndoManager` активной страницы + его текущее состояние для
  // наших кнопок Undo/Redo (штатные кнопки Excalidraw спрятаны — см. ниже).
  const [undoState, setUndoState] = useState<{
    manager: Y.UndoManager;
    canUndo: boolean;
    canRedo: boolean;
  } | null>(null);

  // Э3.12: число элементов активной страницы (из её `Y.Array`) — источник
  // истины для предупреждения и отката. `revertingRef` гасит рекурсию
  // `onChange` → `updateScene` → `onChange` при обрезке.
  const [pageElementCount, setPageElementCount] = useState(0);
  const revertingRef = useRef(false);

  useEffect(() => {
    if (!excalidrawAPI || !excalidrawReady || !ydoc || !provider?.awareness || !activePageId) return;
    const yElements = ydoc.getArray<Y.Map<unknown>>(`elements:${activePageId}`);
    const yAssets = ydoc.getMap<unknown>("assets");

    // Защита от повреждённых записей: если запись `Y.Map` осталась без
    // ключа `el` (замечено на реальном уроке — клиент прервался между
    // добавлением `pos` и самого элемента, писавшего их не одной
    // Y-транзакцией; точный триггер внутри `y-excalidraw` не установлен, но
    // сам паттерн повторяем), безусловное `x.get("el").id` внутри
    // `ExcalidrawBinding` (`y-excalidraw`, не наш код) падает — И в
    // конструкторе (роняет ErrorBoundary всей страницы урока, не только
    // доску — пользователь не мог войти), И в его собственном обработчике
    // чужих правок `_remoteElementsChangeHandler` (тихо валит именно
    // ПРИМЕНЕНИЕ локальной правки ДО отправки в `yElements` — отсюда «с
    // одного клиента рисую, у других не появляется»).
    //
    // Разовой чистки при монтировании (было раньше) достаточно только на
    // открытии уже испорченной доски. Чтобы порча не долетела до чужого
    // клиента, ПОКА доска у него уже открыта, нужен постоянный наблюдатель:
    // регистрируем его ДО создания `ExcalidrawBinding` — `y-excalidraw`
    // вешает СВОЙ `observeDeep` внутри своего конструктора (ниже), то есть
    // ПОСЛЕ нашего `.observe()`. Yjs вызывает наблюдателей одного и того же
    // массива в порядке регистрации, а наша чистка внутри `ydoc.transact`
    // применяется синхронно — к моменту, когда очередь дойдёт до
    // обработчика `y-excalidraw` для того же события, битой записи в
    // `yElements` уже нет. Сам вызов `sanitize()` из своего же `.observe()`
    // не зацикливается: после удаления повторный проход находит 0 битых
    // записей и не трогает документ.
    const sanitize = () => {
      const corruptIndexes: number[] = [];
      yElements.forEach((entry, i) => {
        // Запись без элемента или элемент без id/типа — битая. Такие роняли
        // доску у всех (UX-аудит 2026-10-13); y-excalidraw (патч) их ещё и
        // пропускает при чтении, а тут — убираем из документа.
        const el = entry instanceof Y.Map ? (entry.get("el") as { id?: unknown; type?: unknown } | undefined) : undefined;
        if (!el || typeof el !== "object" || typeof el.id !== "string" || typeof el.type !== "string") corruptIndexes.push(i);
      });
      if (corruptIndexes.length === 0) return;
      ydoc.transact(() => {
        for (let i = corruptIndexes.length - 1; i >= 0; i--) {
          yElements.delete(corruptIndexes[i]!, 1);
        }
      });
    };
    sanitize();
    yElements.observe(sanitize);

    // Э3.11, §3.4 ТЗ: undo/redo в мультиплеере через `Y.UndoManager` со
    // scope по клиенту. Scope — `Y.Array` ИМЕННО активной страницы (у
    // каждой страницы свой массив с Э3.6), менеджер — свой у каждой
    // страницы и живёт вместе с документом (`undoManagerFor`, board-undo.ts),
    // а не с привязкой: смена стейджа и права рисовать историю не теряют.
    //
    // «Scope по клиенту» получается сам: `trackedOrigins: new Set()`
    // (пусто) + `y-excalidraw` внутри `setupUndoRedo` добавляет саму
    // привязку через `undoManager.addTrackedOrigin(binding)`. Локальные
    // правки этого клиента применяются к `yElements` с origin === привязка
    // (проверено чтением бандла `y-excalidraw`: `applyElementOperations(...,
    // this)`), а удалённые правки `HocuspocusProvider` применяет с
    // origin === сам провайдер (проверено чтением бандла провайдера:
    // `readSyncMessage(decoder, encoder, provider.document, provider)` —
    // 4-й аргумент это `transactionOrigin`). Значит менеджер захватывает
    // ровно свои изменения и никогда — чужие: Ctrl+Z не откатывает работу
    // соседа.
    //
    // `undoConfig` заводится только при `canDraw`: в `viewModeEnabled`
    // (ученик без права рисовать, Э3.8) само рисование недоступно, undo не
    // нужен. `excalidrawDom` — обёртка вокруг <Excalidraw>: `y-excalidraw`
    // вешает на неё capture-слушатель keydown (Ctrl+Z/Ctrl+Shift+Z) и
    // `stopPropagation`, чтобы родная история Excalidraw не конфликтовала с
    // `Y.UndoManager`. `canDraw` в зависимостях эффекта — смена права
    // пересоздаёт привязку.
    const undoConfig =
      canDraw && excalidrawWrapperRef.current
        ? {
            excalidrawDom: excalidrawWrapperRef.current,
            // Один менеджер на страницу на всю сессию доски: история «Отменить»
            // переживает смену стейджа и права рисовать (board-undo.ts).
            undoManager: undoManagerFor(yElements),
          }
        : undefined;

    // `awareness` формально помечен опциональным в типах `y-excalidraw`, но
    // это не так на практике: без него конструктор падает с
    // `TypeError: Cannot read properties of undefined (reading 'getStates')`
    // на безусловном (не под `if (this.awareness)`) обращении в конце
    // конструктора — поймано живой проверкой в браузере (Playwright), не
    // по докам/типам пакета.
    // При слабой связи входящие правки и курсоры перерисовываются раз в кадр.
    // Обёртка живёт вместе с привязкой; режим читается на каждом вызове, так
    // что смена режима не пересоздаёт привязку (и не теряет историю undo).
    let bindingRef: ExcalidrawBinding | null = null;
    const coalescing = createCoalescingApi(
      excalidrawAPI,
      () => linkPoorRef.current,
      (fileIds) => {
        for (const id of fileIds) bindingRef?.lastKnownFileIds.add(id);
      },
    );
    const nextBinding = new ExcalidrawBinding(
      yElements,
      yAssets,
      coalescing.api,
      provider.awareness,
      undoConfig,
    );
    // Конструктор привязки заливает все ассеты документа в Excalidraw
    // (`addFiles`), но `lastKnownFileIds` оставляет пустым — первый же
    // `onChange` считает их «новыми» и пишет обратно в `yAssets`. У
    // read-only ученика сервер отбрасывает эту правку, `unsyncedChanges`
    // не падает до нуля, и через `SYNC_STALL_MS` вылезает «Доска не
    // синхронизирована» сразу после входа (если на доске есть картинки).
    // Рисующим это лишний перезапис каждого ассета при каждом входе.
    nextBinding.lastKnownFileIds = new Set(yAssets.keys());
    bindingRef = nextBinding;
    setBinding(nextBinding);

    // Штатные кнопки Undo/Redo Excalidraw `y-excalidraw` перехватывает по
    // клику, но их доступность (`disabled`) остаётся завязана на РОДНУЮ
    // историю Excalidraw, а не на `Y.UndoManager` — из-за `stopPropagation`
    // в его же keydown-хендлере родной redo-стек никогда не наполняется, и
    // кнопка Redo всегда серая (поймано живой проверкой). Поэтому штатные
    // кнопки спрятаны (Board.css), а рисуем свои — от состояния менеджера.
    const undoManager = undoConfig?.undoManager ?? null;
    let syncUndo: (() => void) | null = null;
    if (undoManager) {
      syncUndo = () =>
        setUndoState({ manager: undoManager, canUndo: undoManager.canUndo(), canRedo: undoManager.canRedo() });
      syncUndo();
      undoManager.on("stack-item-added", syncUndo);
      undoManager.on("stack-item-popped", syncUndo);
      undoManager.on("stack-item-updated", syncUndo);
    }

    return () => {
      setBinding(null);
      setUndoState(null);
      yElements.unobserve(sanitize);
      nextBinding.destroy();
      coalescing.dispose();
      // `nextBinding.destroy()` снимает свои подписи и `removeTrackedOrigin`,
      // но НЕ трогает `Y.UndoManager`. Сам менеджер живёт с документом
      // (история нужна следующей привязке) — снимаем только наши подписки.
      if (undoManager && syncUndo) {
        undoManager.off("stack-item-added", syncUndo);
        undoManager.off("stack-item-popped", syncUndo);
        undoManager.off("stack-item-updated", syncUndo);
      }
    };
  }, [excalidrawAPI, excalidrawReady, ydoc, provider, activePageId, canDraw]);

  /**
   * Э3.12: следим за числом элементов активной страницы прямо по её
   * `Y.Array` (а не по сцене Excalidraw) — это то же число у всех
   * участников, независимо от локального состояния рендера.
   */
  useEffect(() => {
    if (!ydoc || !activePageId) return;
    const yElements = ydoc.getArray(`elements:${activePageId}`);
    const sync = () => setPageElementCount(yElements.length);
    sync();
    yElements.observe(sync);
    return () => yElements.unobserve(sync);
  }, [ydoc, activePageId]);

  /**
   * Доска у каждого прокручивается сама по себе: 2026-10-13 ученица рисовала
   * за краем экрана учителя, и он не видел её фигур, хотя они были на доске.
   * Чужая правка вне видимой области — подсказка «Показать» на 8 с;
   * в меню «Ещё» — «Показать всё на доске».
   */
  const [offscreenEdit, setOffscreenEdit] = useState(false);
  useEffect(() => {
    if (!ydoc || !activePageId || !excalidrawAPI) return;
    const yElements = ydoc.getArray(`elements:${activePageId}`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChange = (events: Y.YEvent<Y.AbstractType<unknown>>[], tx: Y.Transaction) => {
      if (tx.local) return;
      const app = excalidrawAPI.getAppState();
      const zoom = app.zoom.value || 1;
      const left = -app.scrollX;
      const top = -app.scrollY;
      const right = left + app.width / zoom;
      const bottom = top + app.height / zoom;
      const changed: { x: number; y: number; width: number; height: number }[] = [];
      const take = (item: unknown) => {
        const el = item instanceof Y.Map ? (item.get("el") as typeof changed[number] | undefined) : undefined;
        if (el && typeof el.x === "number") changed.push(el);
      };
      for (const ev of events) {
        if (ev.target instanceof Y.Map) take(ev.target);
        else for (const it of ev.changes.added) for (const c of it.content.getContent()) take(c);
      }
      const outside = changed.some((el) => {
        const x1 = Math.min(el.x, el.x + el.width);
        const y1 = Math.min(el.y, el.y + el.height);
        const x2 = Math.max(el.x, el.x + el.width);
        const y2 = Math.max(el.y, el.y + el.height);
        return x2 < left || x1 > right || y2 < top || y1 > bottom;
      });
      if (!outside) return;
      setOffscreenEdit(true);
      clearTimeout(timer);
      timer = setTimeout(() => setOffscreenEdit(false), 8_000);
    };
    yElements.observeDeep(onChange);
    return () => {
      yElements.unobserveDeep(onChange);
      clearTimeout(timer);
    };
  }, [ydoc, activePageId, excalidrawAPI]);
  const phoneInset = cams ? { top: cams.h, bottom: canDraw ? TOOL_ROW_H : 0 } : null;
  const phoneInsetRef = useRef(phoneInset);
  phoneInsetRef.current = phoneInset;
  const showAll = () => {
    setOffscreenEdit(false);
    follow.release();
    excalidrawAPI?.scrollToContent(undefined, {
      fitToViewport: true,
      viewportZoomFactor: 0.9,
      animate: true,
      ...(phoneInset ? { canvasOffsets: phoneInset } : {}),
    });
  };

  /**
   * Э3.9, §3.4 ТЗ: awareness → курсоры собеседников. `y-excalidraw` сам
   * строит `Collaborator`-ов из `state.user?.name`/`color` (см. заметку в
   * Э3.5/Э3.8 про безусловный `getStates()`), но не публикует его САМ —
   * локальное поле `user` в awareness должны выставить мы, иначе
   * собеседники увидят анонимный курсор без имени/цвета.
   */
  // Внешний учитель — гость: аккаунта нет, личность из гостевой сессии. Без
  // `user` его никто не мог найти на доске (2026-12-23). Ученик остаётся
  // безымянным, даже если в этом браузере открыт учительский аккаунт.
  const ownId = isGuest ? (isLead ? guestSession?.guestId : undefined) : me?.id;
  const ownName = isGuest ? guestSession?.name : me?.fullName;
  const ownRole = isGuest ? "teacher" : me?.role;
  useEffect(() => {
    const awareness = provider?.awareness;
    if (!awareness) return;
    if (invisible) {
      awareness.setLocalState(null);
      return;
    }
    // Был невидимым и стал видимым: пустое состояние поля не принимает.
    if (awareness.getLocalState() === null) awareness.setLocalState({});
    if (!ownId || !ownRole) {
      if (awareness.getLocalState()?.user) awareness.setLocalStateField("user", null);
      return;
    }
    const userState: UserAwarenessState = { id: ownId, name: ownName ?? "", color: cursorColorFor(ownId), role: ownRole };
    awareness.setLocalStateField("user", userState);
  }, [provider, ownId, ownName, ownRole, invisible]);

  /**
   * Мобильная/планшетная адаптация (жалоба пользователя, 2026-09-12): на
   * телефоне/планшете доска после поворота экрана или открытия/закрытия
   * клавиатуры оставалась «заземлена» — Excalidraw не перерисовывался под
   * новый размер контейнера, и содержимое выглядело обрезанным. У
   * Excalidraw есть собственный ResizeObserver на свой контейнер, но он
   * реагирует на реальное изменение РАЗМЕРА бокса; на iOS/Android при
   * появлении клавиатуры или повороте (особенно вместе с нашим `overflow-
   * y-auto` на `<main>` в RoomPage) браузер не всегда шлёт то самое
   * событие, на которое Excalidraw подписан, и его внутренний кеш
   * `document.getBoundingClientRect()` устаревает. Публичный метод
   * `excalidrawAPI.refresh()` для этого и существует (см. типы пакета —
   * "Recalculates the position of the excalidraw component on screen") —
   * дергаем его сами по `ResizeObserver` на НАШЕМ контейнере (более
   * надёжный сигнал, чем `window resize`) и по `visualViewport`/
   * `orientationchange` (клавиатура на iOS Safari не всегда шлёт `resize`
   * окна, но всегда шлёт `visualViewport.resize`).
   */
  useEffect(() => {
    if (!excalidrawAPI) return;
    const container = boardContainerRef.current;
    if (!container) return;

    const refresh = () => excalidrawAPI.refresh();

    const observer = new ResizeObserver(refresh);
    observer.observe(container);

    window.visualViewport?.addEventListener("resize", refresh);
    window.addEventListener("orientationchange", refresh);

    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener("resize", refresh);
      window.removeEventListener("orientationchange", refresh);
    };
  }, [excalidrawAPI]);

  const follow = useBoardFollow({
    api: excalidrawReady ? excalidrawAPI : null,
    provider,
    leadIds,
    mode: readOnlyChrome ? "always" : isLead ? "manual" : "auto",
    canDraw,
    pageId: activePageId,
    wrapperRef: excalidrawWrapperRef,
    inset: phoneInset,
  });

  /**
   * Ведущий сообщает, какую часть доски видит. Только он: пока вид слали все,
   * каждая прокрутка следующего ученика уходила бы всему классу. Размер — у
   * самого холста, без колонки слайдов. Кто сам следует за другим ведущим, вид
   * не сообщает — иначе двое гоняли бы доску друг за другом.
   */
  const leadsView = isLead && !follow.active;
  useEffect(() => {
    const awareness = provider?.awareness;
    if (!excalidrawAPI || !excalidrawReady || !awareness) return;
    if (!leadsView) {
      if (awareness.getLocalState()?.viewport) awareness.setLocalStateField("viewport", null);
      return;
    }
    let disposed = false;
    const send = throttleWhen<void>(
      () => {
        const wrapper = excalidrawWrapperRef.current;
        if (disposed || !wrapper?.clientWidth) return;
        const { scrollX, scrollY, zoom } = excalidrawAPI.getAppState();
        const viewport: BoardViewportState = {
          scrollX,
          scrollY,
          zoom: zoom.value,
          containerWidth: wrapper.clientWidth,
          containerHeight: wrapper.clientHeight,
        };
        awareness.setLocalStateField("viewport", viewport);
      },
      () => true,
      VIEWPORT_SEND_MS,
    );
    send();
    const off = excalidrawAPI.onScrollChange(() => send());
    const ro = new ResizeObserver(() => send());
    if (excalidrawWrapperRef.current) ro.observe(excalidrawWrapperRef.current);
    return () => {
      disposed = true;
      off();
      ro.disconnect();
    };
  }, [excalidrawAPI, excalidrawReady, provider, leadsView]);

  // Счётчик своих правок ведущего: по нему остальные понимают, кто из двух
  // ведущих сейчас пишет (board-lead.ts).
  useEffect(() => {
    const awareness = provider?.awareness;
    if (!ydoc || !awareness || !activePageId || !isLead) return;
    const yElements = ydoc.getArray(`elements:${activePageId}`);
    let lastAt = -Infinity;
    const onEdit = (_: unknown, tx: Y.Transaction) => {
      // Без origin — служебная чистка битых записей, это не рука учителя.
      if (!tx.local || tx.origin === null || performance.now() - lastAt < STROKES_SEND_MS) return;
      lastAt = performance.now();
      const strokes = awareness.getLocalState()?.strokes;
      awareness.setLocalStateField("strokes", (typeof strokes === "number" ? strokes : 0) + 1);
    };
    yElements.observeDeep(onEdit);
    return () => yElements.unobserveDeep(onEdit);
  }, [ydoc, provider, activePageId, isLead]);

  /**
   * Записи есть, а в окне пусто (доска постоянного урока, вчерашние записи в
   * стороне) — показать их целиком, а не белый лист. Запись урока без ведущего
   * на доске делает так при каждой правке, остальные — один раз при открытии.
   */
  const showContentIfBlank = () => {
    const wrapper = excalidrawWrapperRef.current;
    if (!excalidrawAPI || !ydoc || !activePageId || !wrapper?.clientWidth) return;
    const elements = ydoc
      .getArray<Y.Map<unknown>>(`elements:${activePageId}`)
      .map((m) => (m instanceof Y.Map ? (m.get("el") as OrderedExcalidrawElement | undefined) : undefined))
      .filter((el): el is OrderedExcalidrawElement => !!el && !el.isDeleted && typeof el.x === "number");
    if (elements.length === 0) return;
    const { scrollX, scrollY, zoom } = excalidrawAPI.getAppState();
    const seen = (el: OrderedExcalidrawElement) => {
      const x = (el.x + scrollX) * zoom.value;
      const y = (el.y + scrollY) * zoom.value;
      return (
        x < wrapper.clientWidth && y < wrapper.clientHeight && x + el.width * zoom.value > 0 && y + el.height * zoom.value > 0
      );
    };
    if (readOnlyChrome ? elements.every(seen) : elements.some(seen)) return;
    fitBetween(
      excalidrawAPI,
      { width: wrapper.clientWidth, height: wrapper.clientHeight },
      phoneInsetRef.current ?? { top: 0, bottom: 0 },
      getCommonBounds(elements),
    );
  };
  const showContentRef = useRef(showContentIfBlank);
  showContentRef.current = showContentIfBlank;
  const hasSlide = Boolean(pages.find(([id]) => id === activePageId)?.[1].slide);
  /** Лист, на котором запись уже шла за ведущим. */
  const ledPageRef = useRef<string | null>(null);
  useEffect(() => {
    if (follow.active) ledPageRef.current = activePageId;
    if (!excalidrawReady || !boardSynced || !ydoc || !activePageId || follow.active || hasSlide) return;
    if (readOnlyChrome) {
      const yElements = ydoc.getArray(`elements:${activePageId}`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const later = () => {
        timer ??= setTimeout(() => {
          timer = undefined;
          showContentRef.current();
        }, 500);
      };
      // Учитель вышел или у него оборвалась связь — кадр остаётся, где был.
      if (ledPageRef.current !== activePageId) later();
      yElements.observeDeep(later);
      return () => {
        clearTimeout(timer);
        yElements.unobserveDeep(later);
      };
    }
    if (!recalledViewport(lessonId, activePageId) && !cams) showContentRef.current();
    // `follow.active` и `cams` намеренно не в зависимостях: только при открытии
    // листа, а не когда человек сам отошёл от учителя.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excalidrawReady, boardSynced, ydoc, activePageId, lessonId, readOnlyChrome, readOnlyChrome && follow.active, hasSlide]);

  const onPhoneLandscape = Boolean(cams);
  const refitRef = useRef<(() => void) | null>(null);
  const wasLandscapeRef = useRef(false);
  const followedPageRef = useRef<string | null>(null);
  // Масштаб и положение — свои у каждой страницы и переживают пересоздание
  // доски (board-session.ts). Новый слайд без сохранённого вида — целиком в
  // окне. Кто следует за чужим видом (ученик, запись), тот не запоминает.
  useEffect(() => {
    if (!excalidrawAPI || !excalidrawReady || !ydoc || !activePageId || readOnlyChrome) return;
    const pageId = activePageId;
    // Горизонтальный экран телефона помнит свой вид: вертикальный ему не подходит.
    const viewKey = onPhoneLandscape ? `${pageId}|landscape` : pageId;
    if (follow.active) {
      followedPageRef.current = pageId;
      return;
    }
    const remember = () =>
      excalidrawAPI.onScrollChange((scrollX, scrollY, zoom) =>
        rememberViewport(lessonId, viewKey, { scrollX, scrollY, zoom: zoom.value }),
      );
    // Только что следовал за учителем и отошёл (или учитель вышел) — остаёмся
    // там, где были, а не прыгаем к старому сохранённому виду.
    if (followedPageRef.current === pageId) {
      followedPageRef.current = null;
      return remember();
    }
    followedPageRef.current = null;
    const saved = recalledViewport(lessonId, viewKey);
    const container = boardContainerRef.current;
    const slide = ydoc.getMap<PageMeta>("pages").get(pageId)?.slide;
    const wrapper = excalidrawWrapperRef.current;
    if (!saved && onPhoneLandscape && wrapper) {
      wasLandscapeRef.current = true;
      // Страница впервые открыта — всё содержимое видно целиком. Пока человек
      // не подвинул вид сам, вписываем заново при каждой смене размера доски:
      // поворот, панели браузера, свёрнутые камеры, колонка слайдов.
      let fitted: BoardViewport | null = null;
      const refit = () => {
        const inset = phoneInsetRef.current;
        if (!inset || wrapper.clientWidth === 0 || wrapper.clientHeight === 0) return;
        if (!slide && excalidrawAPI.getSceneElements().length === 0) return;
        fitted = fitBetween(excalidrawAPI, { width: wrapper.clientWidth, height: wrapper.clientHeight }, inset, contentBounds(excalidrawAPI, slide ?? null));
      };
      refit();
      const untouched = (x: number, y: number, zoom: number) =>
        fitted !== null && Math.abs(x - fitted.scrollX) < 1 && Math.abs(y - fitted.scrollY) < 1 && Math.abs(zoom - fitted.zoom) < 0.001;
      refitRef.current = () => {
        const view = excalidrawAPI.getAppState();
        if (untouched(view.scrollX, view.scrollY, view.zoom.value)) refit();
      };
      const ro = new ResizeObserver(() => refitRef.current?.());
      ro.observe(wrapper);
      const off = excalidrawAPI.onScrollChange((scrollX, scrollY, zoom) => {
        if (!untouched(scrollX, scrollY, zoom.value)) rememberViewport(lessonId, viewKey, { scrollX, scrollY, zoom: zoom.value });
      });
      return () => {
        refitRef.current = null;
        ro.disconnect();
        off();
      };
    }
    const turnedUpright = wasLandscapeRef.current && !onPhoneLandscape;
    wasLandscapeRef.current = onPhoneLandscape;
    if (turnedUpright && !saved && !slide) {
      // Вернули телефон вертикально: вид, подогнанный под низкий экран, не нужен.
      excalidrawAPI.updateScene({ appState: { scrollX: 0, scrollY: 0, zoom: { value: 1 as NormalizedZoomValue } } });
    } else if (saved) {
      excalidrawAPI.updateScene({
        appState: { scrollX: saved.scrollX, scrollY: saved.scrollY, zoom: { value: saved.zoom as NormalizedZoomValue } },
      });
    } else if (slide && container && container.clientWidth > 0 && container.clientHeight > 0) {
      const w = SLIDE_FIT_WIDTH;
      const h = SLIDE_FIT_WIDTH * (slide.width > 0 ? slide.height / slide.width : 0.75);
      const zoom = clampZoom(Math.min(container.clientWidth / w, container.clientHeight / h) * 0.92);
      excalidrawAPI.updateScene({
        appState: {
          scrollX: (container.clientWidth / zoom - w) / 2,
          scrollY: (container.clientHeight / zoom - h) / 2,
          zoom: { value: zoom as NormalizedZoomValue },
        },
      });
    }
    return remember();
  }, [excalidrawAPI, excalidrawReady, ydoc, activePageId, follow.active, readOnlyChrome, lessonId, onPhoneLandscape]);
  // Камеры свернули или развернули — размер доски тот же, а место под ними другое.
  const insetTop = phoneInset?.top;
  useEffect(() => refitRef.current?.(), [insetTop]);

  function switchPage(pageId: string) {
    ydoc?.getMap("meta").set("activePageId", pageId);
  }

  function addPage() {
    if (!ydoc) return;
    // §6.5: не больше `MAX_BOARD_PAGES` листов доски (слайды презентации не в счёт).
    const boardPages = pages.filter(([, m]) => m.kind !== "image" || !m.slide);
    if (boardPages.length >= MAX_BOARD_PAGES) return;
    const pagesMap = ydoc.getMap<PageMeta>("pages");
    const newId = crypto.randomUUID();
    const nextOrder = pages.reduce((max, [, meta]) => Math.max(max, meta.order), -1) + 1;
    ydoc.transact(() => {
      pagesMap.set(newId, { order: nextOrder, backgroundAssetId: null, kind: "blank" });
      ydoc.getMap("meta").set("activePageId", newId);
    });
  }

  function setPageBackgroundKind(pageId: string, kind: BackgroundKind) {
    if (!ydoc) return;
    const pagesMap = ydoc.getMap<PageMeta>("pages");
    const current = pagesMap.get(pageId);
    if (!current) return;
    pagesMap.set(pageId, { ...current, kind });
  }

  /** Последнюю страницу удалить нельзя — у урока всегда есть хотя бы одна. */
  function deletePage(pageId: string) {
    if (!ydoc || pages.length <= 1) return;
    const pagesMap = ydoc.getMap<PageMeta>("pages");
    const metaMap = ydoc.getMap<unknown>("meta");
    ydoc.transact(() => {
      pagesMap.delete(pageId);
      // Сам именованный Y.Array в реестре типов документа не удаляется —
      // у Yjs нет официального API «убрать shared-тип по имени» (проверено
      // чтением index.d.ts пакета yjs — Y.Doc.share только пополняется).
      // Чистим содержимое, чтобы удалённая страница не тащила за собой
      // мегабайты элементов в бинарном состоянии документа навсегда —
      // единственное, что реально доступно и реально экономит место.
      const orphanedElements = ydoc.getArray(`elements:${pageId}`);
      orphanedElements.delete(0, orphanedElements.length);
      if (metaMap.get("activePageId") === pageId) {
        const remaining = sortedPageEntries(pagesMap);
        if (remaining[0]) metaMap.set("activePageId", remaining[0][0]);
      }
    });
  }

  /**
   * Э4.6/Э4.7, §3.5 ТЗ: импорт слайдов презентации как страниц холста. Каждый
   * слайд → новая страница с `kind: "image"` и фоном-слайдом; поверх можно
   * рисовать как на обычной странице. Навигация синхронная (тот же
   * `activePageId` в `Y.Map "meta"`, что и у обычных страниц) — учитель
   * листает, у всех листается. Повторный импорт той же презентации
   * блокируется: страницы уже на холсте.
   *
   * `renderMode: "pdf"` (Э4.7) — серверных PNG нет, страницу рендерит pdf.js;
   * размеры страниц читаем из самого PDF перед записью в холст (нужны для
   * пропорций мирового прямоугольника слайда).
   */
  async function importDeckSlides(deck: Deck) {
    if (!ydoc) return;
    const pagesMap = ydoc.getMap<PageMeta>("pages");
    if ([...pagesMap.values()].some((m) => m.slide?.deckId === deck.id)) {
      setImportNote(`«${deck.title}» уже на холсте`);
      return;
    }

    let slideRefs: SlidePageRef[];
    if (deck.renderMode === "pdf" && deck.pdfUrl) {
      const pdfUrl = deck.pdfUrl;
      setImportNote(`Открываю «${deck.title}»…`);
      try {
        const sizes = await getPdfPageSizes(pdfUrl);
        slideRefs = sizes.map((sz, i) => ({
          deckId: deck.id,
          index: i,
          width: sz.width,
          height: sz.height,
          pdfUrl,
        }));
      } catch {
        setImportNote(`Не удалось открыть PDF «${deck.title}»`);
        return;
      }
    } else {
      slideRefs = [...deck.slides]
        .sort((a, b) => a.index - b.index)
        .map((s) => ({
          deckId: deck.id,
          index: s.index,
          imageUrl: s.imageUrl,
          thumbUrl: s.thumbUrl,
          width: s.width,
          height: s.height,
        }));
    }
    if (slideRefs.length === 0) return;

    let order = pages.reduce((max, [, meta]) => Math.max(max, meta.order), -1) + 1;
    let firstNewId: string | null = null;
    ydoc.transact(() => {
      for (const slide of slideRefs) {
        const id = crypto.randomUUID();
        if (!firstNewId) firstNewId = id;
        pagesMap.set(id, { order: order++, backgroundAssetId: null, kind: "image", slide });
      }
      if (firstNewId) ydoc.getMap("meta").set("activePageId", firstNewId);
    });
    setImportNote(null);
  }

  /**
   * Э4.6: убрать с холста все страницы одной презентации. Если после этого
   * не осталось ни одной страницы — заводим пустую (у урока всегда минимум
   * одна, как и в `deletePage`).
   */
  function removeDeckSlides(deckId: string) {
    if (!ydoc) return;
    const pagesMap = ydoc.getMap<PageMeta>("pages");
    const metaMap = ydoc.getMap<unknown>("meta");
    const toRemove = [...pagesMap.entries()].filter(([, m]) => m.slide?.deckId === deckId);
    if (toRemove.length === 0) return;
    ydoc.transact(() => {
      for (const [pageId] of toRemove) {
        pagesMap.delete(pageId);
        const orphaned = ydoc.getArray(`elements:${pageId}`);
        orphaned.delete(0, orphaned.length);
      }
      if (pagesMap.size === 0) {
        const blankId = crypto.randomUUID();
        pagesMap.set(blankId, { order: 0, backgroundAssetId: null, kind: "blank" });
      }
      const active = metaMap.get("activePageId");
      if (typeof active === "string" && !pagesMap.has(active)) {
        const remaining = sortedPageEntries(pagesMap);
        if (remaining[0]) metaMap.set("activePageId", remaining[0][0]);
      }
    });
  }

  // Запрос из боковой панели — после первой синхронизации (иначе холст ещё
  // пуст и проверка «уже на холсте» ошиблась бы, задвоив слайды).
  const handledDeckNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!deckRequest || !ydoc || !boardSynced) return;
    if (handledDeckNonce.current === deckRequest.nonce) return;
    if (deckRequest.action === "remove") {
      handledDeckNonce.current = deckRequest.nonce;
      removeDeckSlides(deckRequest.deckId);
      onDeckRequestDone?.();
      return;
    }
    const pagesMap = ydoc.getMap<PageMeta>("pages");
    const existing = sortedPageEntries(pagesMap).find(([, m]) => m.slide?.deckId === deckRequest.deckId);
    if (existing) {
      handledDeckNonce.current = deckRequest.nonce;
      ydoc.getMap("meta").set("activePageId", existing[0]);
      onDeckRequestDone?.();
      return;
    }
    // Презентация только что готова, а её слайды ещё грузятся в список —
    // ждём следующего `decks`, а не теряем нажатие.
    const deck = decks.find((d) => d.id === deckRequest.deckId);
    if (!deck) {
      // Удалили, пока ждали, — запрос больше не нужен (иначе очередь встанет).
      handledDeckNonce.current = deckRequest.nonce;
      onDeckRequestDone?.();
      return;
    }
    if (deck.status !== "ready" || (deck.slides.length === 0 && !(deck.renderMode === "pdf" && deck.pdfUrl))) return;
    handledDeckNonce.current = deckRequest.nonce;
    void importDeckSlides(deck).finally(() => onDeckRequestDone?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- срабатываем на новый запрос, синхронизацию и подгрузку слайдов
  }, [deckRequest, ydoc, boardSynced, decks]);

  const importedDeckKey = [...new Set(pages.map(([, m]) => m.slide?.deckId).filter((v): v is string => !!v))]
    .sort()
    .join(",");
  useEffect(() => {
    if (!boardSynced) return;
    onImportedDecksChange?.(importedDeckKey ? importedDeckKey.split(",") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- сообщаем только смену набора
  }, [importedDeckKey, boardSynced]);

  /**
   * Э3.10, §3.3 ТЗ: «drag&drop, вставка из буфера, с камеры телефона».
   * Штатная вставка картинок самого Excalidraw (paste/drop) уже отключена
   * настройкой `UIOptions.tools.image: false` из Э3.4 — проверено чтением
   * скомпилированного бандла (`isToolSupported("image")` гейтит и
   * `pasteFromClipboard`, и drop-обработчик изображений одним и тем же
   * флагом), поэтому конфликта двойной вставки нет: нативный путь просто
   * ничего не делает с картинкой. Наши обработчики — на CAPTURE-фазе
   * (`onDropCapture`/`onPasteCapture`), чтобы гарантированно сработать
   * раньше внутренних DOM-слушателей Excalidraw на дочерних узлах (bubble-
   * фаза достигла бы их только ПОСЛЕ target-фазы на вложенном canvas).
   */
  async function insertImageFromFile(file: File) {
    if (!excalidrawAPI || !canDraw) return;
    if (pageElementCount >= PAGE_ELEMENT_LIMIT) {
      setUploadError(`На странице уже ${PAGE_ELEMENT_LIMIT} элементов — создайте новую страницу`);
      return;
    }
    setUploadError(null);
    const uploadable = await toUploadableImage(file);
    if (!uploadable) {
      setUploadError("Не получилось открыть это фото — выберите другое (PNG, JPEG или WebP)");
      return;
    }
    try {
      const formData = new FormData();
      formData.append("file", uploadable);
      const result = await apiFetch<CanvasImageUploadResponse>(`/lessons/${lessonId}/canvas-images`, {
        method: "POST",
        body: formData,
      });

      const fileId = crypto.randomUUID() as FileId;
      excalidrawAPI.addFiles([
        {
          id: fileId,
          // Сервер провалидировал mimeType тем же enum, что и
          // ACCEPTED_IMAGE_TYPES (canvasImageMimeTypeSchema, packages/shared) —
          // приведение типа сужает string до branded-объединения пакета,
          // а не обходит проверку (не any).
          mimeType: result.mimeType as BinaryFileData["mimeType"],
          dataURL: result.url as DataURL,
          created: Date.now(),
        },
      ]);

      // Формула центра видимой области — то же преобразование координат
      // Excalidraw, что уже проверено и используется в PageBackground.tsx
      // (Э3.7): screenX = (sceneX + scrollX) * zoom ⇒ sceneX = screenX/zoom - scrollX.
      const scale = Math.min(1, PLACED_IMAGE_MAX_SIDE / Math.max(result.width, result.height));
      const placedWidth = result.width * scale;
      const placedHeight = result.height * scale;
      const container = boardContainerRef.current;
      const appState = excalidrawAPI.getAppState();
      const centerX = container ? container.clientWidth / 2 / appState.zoom.value - appState.scrollX : 0;
      const centerY = container ? container.clientHeight / 2 / appState.zoom.value - appState.scrollY : 0;

      const [imageElement] = convertToExcalidrawElements([
        {
          type: "image",
          fileId,
          x: centerX - placedWidth / 2,
          y: centerY - placedHeight / 2,
          width: placedWidth,
          height: placedHeight,
        },
      ]);
      if (imageElement) {
        excalidrawAPI.updateScene({ elements: [...excalidrawAPI.getSceneElements(), imageElement] });
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Не удалось загрузить изображение");
    }
  }

  function handleDragOverCapture(e: React.DragEvent<HTMLDivElement>) {
    if (canDraw) e.preventDefault();
  }

  function handleDropCapture(e: React.DragEvent<HTMLDivElement>) {
    if (!canDraw) return;
    const file = Array.from(e.dataTransfer.files).find(isImageFile);
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    void insertImageFromFile(file);
  }

  function handlePasteCapture(e: React.ClipboardEvent<HTMLDivElement>) {
    if (!canDraw) return;
    const file = Array.from(e.clipboardData.files).find(isImageFile);
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    void insertImageFromFile(file);
  }

  /**
   * Э3.12: как только на странице оказывается больше `PAGE_ELEMENT_LIMIT`
   * живых элементов — обрезаем сцену до первых `PAGE_ELEMENT_LIMIT`.
   * Порядок элементов у `y-excalidraw` детерминирован (дробный индекс
   * `pos`, сортировка в `yjsToExcalidraw`), поэтому `slice(0, LIMIT)` даёт
   * один и тот же набор на всех клиентах — обрезка сходится, а не «воюет»:
   * после неё привязка допишет обрезанный список в общий `Y.Array`, и все
   * участники приходят ровно к пределу. `revertingRef` гасит рекурсию
   * `onChange` → `updateScene` → `onChange`. Различать «своё» и «чужое»
   * переполнение не нужно: лимит глобальный, лишние элементы отбрасываются
   * у всех одинаково.
   */
  /** MobileToolRail — активный инструмент/лок берём из `AppState`, а не
   *  дублируем свой источник истины: Excalidraw и так шлёт его в `onChange`
   *  на каждое изменение (включая смену инструмента без единого мазка). */
  function syncRailToolState(appState: { activeTool: { type: string; locked: boolean } }) {
    const type = appState.activeTool.type;
    if (type === "selection" || type === "rectangle" || type === "diamond" || type === "ellipse" ||
        type === "arrow" || type === "line" || type === "freedraw" || type === "text" ||
        type === "eraser" || type === "hand") {
      setRailActiveTool(type);
    }
    setRailLocked(appState.activeTool.locked);
  }

  function handleSceneChange(elements: readonly OrderedExcalidrawElement[]) {
    if (!excalidrawAPI || revertingRef.current) return;
    const live = elements.filter((el) => !el.isDeleted);
    if (live.length <= PAGE_ELEMENT_LIMIT) return;
    revertingRef.current = true;
    excalidrawAPI.updateScene({ elements: live.slice(0, PAGE_ELEMENT_LIMIT) });
    queueMicrotask(() => {
      revertingRef.current = false;
    });
  }

  const activeMeta = pages.find(([id]) => id === activePageId)?.[1] ?? null;
  // Э4.9: заметки докладчика читаем НЕ из Y.Doc (общий документ реплицируется
  // всем участникам целиком, readOnly ограничивает только запись — см.
  // комментарий у toSlideDto в decks/service.ts), а из уже
  // role-gated ответа API (decks проп, GET /lessons/:id/decks): не-учителю
  // сервер всегда отдаёт notes: null, так что доп. проверка isTeacher здесь
  // не для доступа к данным (сервер уже решил), а чтобы не показывать
  // пустой блок остальным.
  const activeSlideNotes =
    isTeacher && activeMeta?.slide
      ? (decks
          .find((d) => d.id === activeMeta.slide!.deckId)
          ?.slides.find((s) => s.index === activeMeta.slide!.index)?.notes ?? null)
      : null;
  // Э4.6: обычные страницы — нумерованными кнопками, страницы-слайды — лентой
  // миниатюр ниже (иначе 40 слайдов дают 40 неразличимых кнопок-номеров).
  const nonSlidePages = pages.filter(([, m]) => m.kind !== "image" || !m.slide);
  const slidePages = pages.filter(([, m]) => m.kind === "image" && m.slide);
  const readyDecks = decks.filter(
    (d) =>
      d.status === "ready" &&
      (d.slides.length > 0 || (d.renderMode === "pdf" && !!d.pdfUrl)),
  );
  const deckPageCount = (d: Deck) => (d.renderMode === "pdf" ? d.slideCount : d.slides.length);
  const importedDeckIds = new Set(
    pages.map(([, m]) => m.slide?.deckId).filter((v): v is string => typeof v === "string"),
  );

  const boardChrome = ydoc ? (
    <div
      className={cn(
        // Лента слайдов — над доской, а не поверх неё (2026-12-11), поэтому
        // шапка всегда на своём месте.
        "board-chrome pointer-events-none absolute right-3 top-3 z-10 flex max-w-[calc(100%-1.5rem-var(--cams-w,0px))] items-center gap-1.5",
      )}
    >
      {/* Страницы — компактная лента */}
      <div className="pointer-events-auto flex min-w-0 items-center gap-1 rounded-xl border border-border bg-card p-1 shadow-sm">
        <div className="flex min-w-0 max-w-[40vw] items-center gap-0.5 overflow-x-auto">
          {nonSlidePages.map(([pageId], index) => (
            <button
              key={pageId}
              onClick={() => isTeacher && switchPage(pageId)}
              disabled={!isTeacher}
              aria-current={pageId === activePageId}
              className={cn(
                // size-8, не size-7 — тач-таргет на телефоне/планшете.
                "flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-medium transition-colors",
                pageId === activePageId
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                !isTeacher && "cursor-default",
              )}
            >
              {index + 1}
            </button>
          ))}
        </div>
        {/* Добавить/удалить лист — на телефоне/планшете спрятаны отсюда
            (`board-chrome-page-admin`, см. Board.css): места в шапке мало,
            те же действия продублированы пунктами в меню «Ещё» ниже. На
            десктопе видны как обычно, прямыми кнопками. */}
        {isTeacher && (
          <SimpleTooltip
            content={
              nonSlidePages.length >= MAX_BOARD_PAGES
                ? `Максимум ${MAX_BOARD_PAGES} листа`
                : "Добавить лист"
            }
          >
            <Button
              variant="ghost"
              size="icon-sm"
              className="board-chrome-page-admin size-9"
              onClick={addPage}
              disabled={nonSlidePages.length >= MAX_BOARD_PAGES}
              aria-label="Добавить лист"
            >
              <Plus />
            </Button>
          </SimpleTooltip>
        )}
        {isTeacher && activePageId && pages.length > 1 && (
          <SimpleTooltip content="Удалить страницу">
            <Button
              variant="ghost"
              size="icon-sm"
              className="board-chrome-page-admin size-9 text-destructive hover:bg-destructive/10"
              onClick={() => deletePage(activePageId)}
              aria-label="Удалить страницу"
            >
              <Trash2 />
            </Button>
          </SimpleTooltip>
        )}
      </div>

      {/* Действия: undo/redo, фото, ⋯ (доп.), скрыть доску */}
      <div className="pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-xl border border-border bg-card p-1 shadow-sm">
        {canDraw && undoState && (
          <>
            <SimpleTooltip content="Отменить (Ctrl+Z)">
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-9"
                onClick={() => undoState.manager.undo()}
                disabled={!undoState.canUndo}
                aria-label="Отменить"
              >
                <Undo2 />
              </Button>
            </SimpleTooltip>
            <SimpleTooltip content="Повторить (Ctrl+Shift+Z)">
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-9"
                onClick={() => undoState.manager.redo()}
                disabled={!undoState.canRedo}
                aria-label="Повторить"
              >
                <Redo2 />
              </Button>
            </SimpleTooltip>
          </>
        )}
        {canDraw && (
          <SimpleTooltip content="Фото на доску">
            <Button asChild variant="ghost" size="icon-sm" className="size-9 cursor-pointer">
              <label aria-label="Фото на доску">
                <ImagePlus aria-hidden />
                <input
                  type="file"
                  // Без `capture`: на iPhone он открывал сразу камеру, и
                  // готовое фото из галереи выбрать было нельзя.
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void insertImageFromFile(file);
                  }}
                />
              </label>
            </Button>
          </SimpleTooltip>
        )}

        {(isTeacher || !isTeacher) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="size-9" aria-label="Ещё">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={showAll}>
                <Maximize2 aria-hidden />
                Показать всё на доске
              </DropdownMenuItem>
              {follow.hasLead && (
                <DropdownMenuItem onSelect={follow.following ? follow.release : follow.follow}>
                  <Navigation aria-hidden />
                  {follow.following ? "Не следовать за учителем" : "Следовать за учителем"}
                </DropdownMenuItem>
              )}
              {/* Дубли `board-chrome-page-admin` кнопок из ленты страниц —
                  на телефоне/планшете те скрыты (мало места), пункты меню
                  их единственный путь. На десктопе тоже доступны, лишним не
                  мешает. */}
              {isTeacher && (
                <DropdownMenuItem
                  onSelect={addPage}
                  disabled={nonSlidePages.length >= MAX_BOARD_PAGES}
                >
                  <Plus aria-hidden />
                  {nonSlidePages.length >= MAX_BOARD_PAGES
                    ? `Максимум ${MAX_BOARD_PAGES} листа`
                    : "Добавить лист"}
                </DropdownMenuItem>
              )}
              {isTeacher && activePageId && pages.length > 1 && (
                <DropdownMenuItem
                  onSelect={() => deletePage(activePageId)}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 aria-hidden />
                  Удалить страницу
                </DropdownMenuItem>
              )}
              {isTeacher && activePageId && activeMeta?.kind !== "image" && (
                <>
                  <DropdownMenuLabel>Фон страницы</DropdownMenuLabel>
                  {Object.entries(BACKGROUND_KIND_LABELS).map(([kind, label]) => (
                    <DropdownMenuItem
                      key={kind}
                      onSelect={() => setPageBackgroundKind(activePageId, kind as BackgroundKind)}
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          (activeMeta?.kind ?? "blank") === kind ? "bg-primary" : "bg-transparent",
                        )}
                        aria-hidden
                      />
                      {label}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {isTeacher && readyDecks.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Импорт слайдов презентации</DropdownMenuLabel>
                  {readyDecks.map((d) => (
                    <DropdownMenuItem
                      key={d.id}
                      onSelect={() => {
                        if (importedDeckIds.has(d.id)) {
                          removeDeckSlides(d.id);
                        } else {
                          void importDeckSlides(d);
                        }
                      }}
                    >
                      <Presentation aria-hidden />
                      <span className="min-w-0 flex-1 truncate">
                        {d.title} · {deckPageCount(d)}
                        {d.renderMode === "pdf" ? " · PDF" : ""}
                      </span>
                      {importedDeckIds.has(d.id) ? (
                        <span className="text-xs text-destructive">убрать</span>
                      ) : null}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {/* Дубль кнопки-крестика справа — на телефоне/планшете та
                  скрыта (`board-chrome-close`), пункт меню — единственный
                  путь туда. */}
              {onClose && isTeacher && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={onClose}>
                    <X aria-hidden />
                    Скрыть доску
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {onClose && isTeacher && (
          <span className="board-chrome-close inline-flex items-center">
            <Separator orientation="vertical" className="mx-0.5 h-5" />
            <SimpleTooltip content="Скрыть доску">
              <Button variant="ghost" size="icon-sm" className="size-9" onClick={onClose} aria-label="Скрыть доску">
                <X />
              </Button>
            </SimpleTooltip>
          </span>
        )}
      </div>
    </div>
  ) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={boardContainerRef}
        className={cn("canvas-board theme-light relative min-h-0 flex-1", ydoc && slidePages.length > 0 && "has-slide-rail", readOnlyChrome && "board-recorder", follow.away && "board-away")}
        style={{ position: "relative" }}
        onDragOverCapture={handleDragOverCapture}
        onDropCapture={handleDropCapture}
        onPasteCapture={handlePasteCapture}
      >
        <PageBackground
          api={excalidrawAPI}
          kind={activeMeta?.kind ?? "blank"}
          slide={activeMeta?.slide ?? null}
        />
        {!readOnlyChrome && boardChrome}
        {/* Слайды — колонкой справа под шапкой доски (2026-12-11, по эскизу
            владельца). Раньше лента лежала поверх доски сверху и закрывала
            шапку страниц и инструменты. Холст Excalidraw ужат справа на
            ширину колонки (`.has-slide-rail` в Board.css) — колонка ничего
            не закрывает, рисовать под ней нельзя. Сверху — поиск по тексту
            слайдов (только учителю). */}
        {ydoc && slidePages.length > 0 && (
          <div className="board-slide-rail pointer-events-auto absolute bottom-3 right-3 top-16 z-10 flex flex-col gap-1.5 rounded-xl border border-border bg-card p-1.5 shadow-sm">
            {isTeacher && (
              <SlideSearch
                className="shrink-0"
                slides={slidePages.map(([pageId, meta], i) => ({
                  pageId,
                  slideNumber: i + 1,
                  ref: {
                    deckId: meta.slide!.deckId,
                    index: meta.slide!.index,
                    pdfUrl: meta.slide!.pdfUrl,
                  },
                }))}
                decks={decks}
                onJump={switchPage}
              />
            )}
            <div ref={slideRailRef} className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain pr-0.5">
              {slidePages.map(([pageId, meta], i) => (
                <button
                  key={pageId}
                  type="button"
                  onClick={() => isTeacher && switchPage(pageId)}
                  disabled={!isTeacher}
                  data-active={pageId === activePageId || undefined}
                  aria-current={pageId === activePageId ? "true" : undefined}
                  title={`Слайд ${i + 1}`}
                  className={cn(
                    "relative shrink-0 overflow-hidden rounded-md border bg-white",
                    pageId === activePageId ? "border-primary ring-2 ring-primary/30" : "border-border hover:border-primary/50",
                    !isTeacher && "cursor-default",
                  )}
                >
                  <SlideThumb slide={meta.slide!} alt={`Слайд ${i + 1}`} fill />
                  <span className="absolute bottom-0.5 left-0.5 rounded bg-card/90 px-1 text-[11px] font-semibold tabular-nums text-foreground">
                    {i + 1}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!boardSynced || !excalidrawAPI ? (
          <MediaLoader label="Загружаем доску…" tone="light" size="lg" className="z-30" />
        ) : null}
        {/* Мобильная/планшетная (тач) панель инструментов — см. MobileToolRail.tsx.
            Только когда можно рисовать: без `canDraw` Excalidraw и так read-only
            (viewModeEnabled), выбирать инструмент нечем. На десктопе (мышь) не
            видна — свой нативный вертикальный тулбар Excalidraw уже слева
            (Board.css), здесь просто не нужна вторая копия того же самого. */}
        {!readOnlyChrome && canDraw && excalidrawAPI && (
          <div className={cn("mobile-tool-rail pointer-events-none absolute left-3 z-10", cams ? "bottom-2" : "top-1/2 -translate-y-1/2")}>
            <MobileToolRail excalidrawAPI={excalidrawAPI} activeTool={railActiveTool} locked={railLocked} horizontal={Boolean(cams)} />
          </div>
        )}
        {follow.away && (
          <div className="pointer-events-none absolute left-3 right-[calc(var(--slide-rail-reserve,0px)+0.75rem)] top-[max(4rem,var(--cams-h,0px))] z-20 flex justify-center">
            <button
              type="button"
              onClick={follow.follow}
              className="pointer-events-auto inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-[0_4px_14px_rgba(16,24,40,.12)] hover:bg-primary/90"
            >
              <Navigation className="size-4" aria-hidden />
              Вернуться к учителю
            </button>
          </div>
        )}
        {/* Кто следует за учителем, тому подсказка не нужна: его ведут или зовёт кнопка выше. */}
        {offscreenEdit && !readOnlyChrome && (isLead || !follow.hasLead) && (
          <div className="absolute left-3 right-[calc(var(--slide-rail-reserve,0px)+0.75rem)] top-[max(4rem,var(--cams-h,0px))] z-20 flex justify-center">
            <button
              type="button"
              onClick={showAll}
              className="inline-flex h-9 items-center gap-2 rounded-full bg-card px-3.5 text-[13px] font-semibold text-foreground shadow-[0_4px_14px_rgba(16,24,40,.12)] hover:bg-surface-2"
            >
              <Maximize2 className="size-4 text-primary" aria-hidden />
              Кто-то рисует за краем экрана — показать
            </button>
          </div>
        )}
        {(importNote || uploadError || pageElementCount >= PAGE_ELEMENT_WARN_AT) && (
          <div className="pointer-events-none absolute left-3 right-[calc(var(--slide-rail-reserve,0px)+0.75rem)] top-[max(4rem,var(--cams-h,0px))] z-10 flex flex-col items-center gap-1 text-center">
            {importNote && (
              <span className="rounded-md bg-card px-2 py-1 text-xs text-muted-foreground shadow-sm">
                {importNote}
              </span>
            )}
            {uploadError && (
              <span className="rounded-md bg-card px-2 py-1 text-xs font-medium text-destructive shadow-sm">
                {uploadError}
              </span>
            )}
            {pageElementCount >= PAGE_ELEMENT_WARN_AT && (
              <span
                className={cn(
                  "rounded-md bg-card px-2 py-1 text-xs shadow-sm",
                  pageElementCount >= PAGE_ELEMENT_LIMIT
                    ? "font-semibold text-destructive"
                    : "text-warning",
                )}
              >
                {pageElementCount >= PAGE_ELEMENT_LIMIT
                  ? `Предел ${PAGE_ELEMENT_LIMIT} объектов — добавьте страницу`
                  : `Объектов: ${pageElementCount} / ${PAGE_ELEMENT_LIMIT}`}
              </span>
            )}
          </div>
        )}
        <div ref={excalidrawWrapperRef} style={{ position: "absolute", top: 0, left: 0, bottom: 0, right: "var(--slide-rail-reserve, 0px)", zIndex: 1 }}>
          {/* Э12.7 §6.5: y-excalidraw 2.0.12 в setupUndoRedo хардкодит
              querySelector('[aria-label="Undo"]') / "Redo" по родным кнопкам
              Excalidraw. С langCode="ru-RU" их подписи локализованы
              («Отменить» / «Повторить») → querySelector даёт null →
              null.addEventListener роняет всю доску. Держим невидимые
              кнопки-якоря с англ. aria-label первыми в контейнере: слушатели
              y-excalidraw цепляются к ним и не падают. Родные кнопки всё
              равно скрыты (Board.css), Undo/Redo рисуем свои в тулбаре. */}
          <button type="button" aria-label="Undo" tabIndex={-1} aria-hidden className="hidden" />
          <button type="button" aria-label="Redo" tabIndex={-1} aria-hidden className="hidden" />
          <Excalidraw
            excalidrawAPI={(api) => setExcalidrawAPI(api)}
            // Э12.7 §6.5 план-ТЗ: весь интерфейс доски — по-русски.
            langCode="ru-RU"
            initialData={{ appState: { viewBackgroundColor: "transparent" } }}
            // Э3.9: без этого собеседники не увидят курсор — ExcalidrawBinding
            // публикует его в awareness только когда сам вызывается, а вызывает
            // его именно Excalidraw через этот проп, не сам пакет.
            onPointerUpdate={pointerUpdate}
            // Э3.12: откат локальных добавлений сверх лимита 500 (handleSceneChange) +
            // синхронизация активного инструмента для MobileToolRail (syncRailToolState).
            onChange={(elements, appState) => {
              handleSceneChange(elements);
              syncRailToolState(appState);
            }}
            // Э3.8, §5.2 ТЗ: без canDraw — доска read-only. `viewModeEnabled`
            // реактивный проп (не только initialData — проверено чтением
            // скомпилированного бандла: сам компонент подхватывает его на
            // каждое изменение через componentDidUpdate), поэтому просто
            // передаём текущее значение без ручного вызова updateScene.
            viewModeEnabled={!canDraw}
            // Э12.7 §6.5 план-ТЗ: доска в уроке — только рисование. Гамбургер-меню
            // (Открыть / Экспорт / Сбросить холст / Справка / ссылки Excalidraw),
            // кнопку «?» и подсказку-hint прячем; часть — здесь, часть — в Board.css
            // (у Excalidraw для них нет опций, только DOM).
            UIOptions={{
              tools: { image: false },
              canvasActions: {
                changeViewBackgroundColor: false,
                clearCanvas: false,
                export: false,
                loadScene: false,
                saveToActiveFile: false,
                saveAsImage: false,
                toggleTheme: false,
              },
            }}
          />
        </div>
      </div>
      {activeSlideNotes && (
        <div className="mt-2 max-h-32 shrink-0 overflow-y-auto rounded-lg border border-warning/25 bg-warning/5 p-3 text-sm">
          <div className="mb-1 text-xs font-semibold text-warning">Заметки докладчика (видно только вам)</div>
          <p className="whitespace-pre-wrap text-foreground">{activeSlideNotes}</p>
        </div>
      )}
    </div>
  );
}
