// Длинный обрыв ученика: через сколько после возврата сети снова слышно учителя и обратно
// (Бурая 2026-12-12 — доска ожила, а медиа ждало ещё 1–2 мин). CUTS=20,45,70 PROFILE=<netctl>
import fs from "node:fs";
import { ctl, resetLesson, openBrowsers, P, teacherJoin, guestEnter, check, finish, sleep, mark, cut, profile, log } from "./lib.mjs";
await openBrowsers(["teacher", "s1"]);
const T = P.teacher, S = P.s1;
await teacherJoin(T); await resetLesson(T);
check("s1 joins", await guestEnter(S, "Ученик Обрыв"));
await sleep(8000);
if (process.env.PROFILE) { await profile("s1", process.env.PROFILE); await sleep(5000); }
const inAudio = (p) => p.eval(`(async () => { const s = await window.__collect(); return s.filter(x => x.conn !== 'closed').flatMap(x => x.inbound || []).filter(x => x.kind === 'audio').reduce((a, x) => a + (x.bytesReceived || 0), 0); })()`, 5000).catch(() => null);
/** Байт звука за полсекунды: на очень узком канале поток рваный. */
const MIN = Number(process.env.MIN_BYTES || 500);
const rows = [];
for (const sec of (process.env.CUTS || "20,45,70").split(",").map(Number)) {
  mark(`обрыв ${sec} с`);
  await cut("s1", true); await sleep(sec * 1000);
  // WORST=16 — самый неудачный момент: SYN на 15-й секунде попытки потерян, следующий после её срока.
  if (process.env.WORST) {
    const from = Date.now(); let at = 0;
    while (!at && Date.now() - from < 60000) {
      await sleep(200);
      const l = fs.readFileSync(`${process.env.OUT || "/out"}/events.jsonl`, "utf8").split("\n").filter((x) => x.includes('"ws.created"') && x.includes("/rtc") && x.includes('"s1"')).map((x) => JSON.parse(x)).at(-1);
      if (l && l.t >= from) at = l.t;
    }
    await sleep(Math.max(0, at + Number(process.env.WORST) * 1000 - Date.now()));
  }
  if (process.env.PIN) log({ kind: "info", text: "pin", extra: await ctl({ cmd: "pin_stuck", who: "s1" }) });
  await cut("s1", false);
  const back = Date.now();
  let prevS = await inAudio(S), prevT = await inAudio(T), s = null, t = null;
  while (Date.now() - back < 150000 && (s === null || t === null)) {
    await sleep(500);
    const a = await inAudio(S), b = await inAudio(T);
    if (s === null && a - prevS > MIN) s = Date.now() - back;
    if (t === null && b - prevT > MIN) t = Date.now() - back;
    prevS = a; prevT = b;
  }
  rows.push({ sec, studentHearsMs: s, teacherHearsMs: t });
  log({ kind: "info", text: `cut ${sec}`, extra: rows.at(-1) });
  check(`cut ${sec}: media is back`, s !== null && t !== null, rows.at(-1));
  await sleep(12000);
}
await finish({ rows });
