import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * Свежий код после выкатки (2026-12-12). Одностраничное приложение живёт на
 * коде, с которым вкладку открыли: методист после выкатки ещё часами видел
 * старый редактор. Список файлов текущей сборки уже лежит в
 * `/sw-assets.json` — если нашего главного файла там нет, вышла новая версия.
 * Тогда при следующем переходе по страницам грузим страницу заново (тихо,
 * без кнопок). Урок и вход ученика не трогаем — перезагрузка его оборвала бы.
 */

const CHECK_EVERY_MS = 5 * 60 * 1000;
let updateReady = false;

function currentEntry(): string | null {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]');
  return s ? new URL(s.src).pathname : null;
}

async function check(): Promise<void> {
  if (updateReady) return;
  const entry = currentEntry();
  if (!entry) return;
  try {
    const r = await fetch("/sw-assets.json", { cache: "no-store" });
    if (!r.ok) return;
    const { assets } = (await r.json()) as { assets?: unknown };
    if (Array.isArray(assets) && assets.length > 0 && !assets.includes(entry)) updateReady = true;
  } catch {
    // нет сети — проверим в следующий раз
  }
}

/** Страницы, где перезагрузка безопасна: кабинеты, библиотека, редактор. Не урок и не вход по ссылке. */
function safeToReload(pathname: string): boolean {
  if (/\/room(\/|$)/.test(pathname)) return false;
  return /^\/(materials|lessons|account|billing|recordings|admin|platform)(\/|$)/.test(pathname);
}

/** Следит за выходом новой версии; ставится один раз внутри роутера. */
export function AppUpdateWatcher() {
  const { pathname } = useLocation();

  useEffect(() => {
    void check();
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void check().then(() => {
        // Вернулись на вкладку библиотеки или кабинета — обновим сразу (лист
        // материала не трогаем: правка могла ещё не уйти на сервер).
        const path = window.location.pathname;
        if (updateReady && safeToReload(path) && !/^\/materials\/edit\/.+/.test(path)) window.location.reload();
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    // Переход на другую страницу — момент, когда ничего не теряется.
    if (updateReady && safeToReload(pathname)) window.location.reload();
  }, [pathname]);

  return null;
}
