/**
 * Вкладка в уроке как ученик по ссылке: учительский Bearer не отправляется
 * ни с запросами (`api-client.ts`), ни с телеметрией (`telemetry.ts`), даже
 * если в этом браузере выполнен вход в аккаунт персонала. Отдельный модуль —
 * чтобы оба файла читали флаг без циклического импорта.
 */
let guestMode = false;

export function isGuestMode(): boolean {
  return guestMode;
}

export function setGuestModeFlag(on: boolean): void {
  guestMode = on;
}
