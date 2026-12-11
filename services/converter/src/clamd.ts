/**
 * Антивирус с базой в памяти (2026-12-11). `clamscan` при каждом файле заново
 * грузит базу (~110 МБ сигнатур) — 10–25 с на презентацию, даже на пустой
 * PDF. `clamd` загружает её один раз при старте конвертера, а `clamdscan`
 * проверяет файл за 1–2 с. Если демон не поднялся или упал — проверка идёт
 * старым путём через `clamscan`: медленнее, но файлы без проверки не проходят.
 *
 * Демон — дочерний процесс конвертера, только локальный unix-сокет в /tmp
 * (tmpfs): rootfs read_only, сети наружу нет. База из образа не обновляется,
 * поэтому самопроверка и перезагрузка базы выключены.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { writeFile } from "node:fs/promises";

export const CLAMD_CONFIG = "/tmp/clamd.conf";
const SOCKET = "/tmp/clamd.sock";
/** Загрузка базы на этом сервере — ~15 с; с запасом. */
const START_TIMEOUT_MS = 120_000;

const execFileAsync = promisify(execFile);

let ready = false;
let child: ChildProcess | null = null;

export function clamdReady(): boolean {
  return ready;
}

/**
 * Запустить демон и дождаться, пока он загрузит базу. Не бросает: при любой
 * неудаче конвертер работает через `clamscan`.
 */
export async function startClamd(log: (level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>) => void): Promise<void> {
  await writeFile(
    CLAMD_CONFIG,
    [
      `LocalSocket ${SOCKET}`,
      "LocalSocketMode 600",
      "DatabaseDirectory /var/lib/clamav",
      "TemporaryDirectory /tmp",
      "Foreground yes",
      "LogTime yes",
      "SelfCheck 0",
      "ConcurrentDatabaseReload no",
      "MaxThreads 2",
      "",
    ].join("\n"),
  );
  const startedAt = Date.now();
  const proc = spawn("clamd", [`--config-file=${CLAMD_CONFIG}`], { stdio: "ignore" });
  child = proc;
  let exited = false;
  proc.on("error", (err) => {
    exited = true;
    log("warn", "clamd не запустился — проверка через clamscan", { err: err.message });
  });
  proc.on("exit", (code, signal) => {
    exited = true;
    if (ready) log("error", "clamd завершился — дальше проверка через clamscan", { code, signal });
    ready = false;
    child = null;
  });
  // Готов, когда отвечает на PING: сокет открывается только после загрузки базы.
  while (!exited && Date.now() - startedAt < START_TIMEOUT_MS) {
    await new Promise((r) => setTimeout(r, 1_000));
    try {
      await execFileAsync("clamdscan", [`--config-file=${CLAMD_CONFIG}`, "--ping", "1"], { timeout: 5_000 });
      ready = true;
      log("info", "clamd ready — база в памяти", { loadMs: Date.now() - startedAt });
      return;
    } catch {
      // ещё грузит базу
    }
  }
  if (!exited) log("warn", "clamd не загрузил базу вовремя — проверка через clamscan");
}

export function stopClamd(): void {
  child?.kill("SIGTERM");
}
