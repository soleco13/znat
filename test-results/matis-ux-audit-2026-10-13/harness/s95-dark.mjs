// Тёмная тема (2026-12-22): автоопределение, переключение посреди урока, контраст текста на экранах в обеих темах.
import fs from "node:fs";
import { openBrowsers, P, login, guestEnter, teacherJoin, resetLesson, teacherApi, check, finish, sleep, waitFor, press, shot, flow, byText, openDrawer, sendChat, ORIGIN, JOIN, LID, OUT, log, sql } from "./lib.mjs";
await openBrowsers(["teacher", "s1", "s2"]);
const T = P.teacher, S = P.s1, A = P.s2;
const media = (p, dark) => p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
const AUDIT = `(() => {
  const parse = (c) => { const m = c.match(/[\\d.]+/g); return m ? [+m[0], +m[1], +m[2], m[3] === undefined ? 1 : +m[3]] : [0,0,0,0]; };
  const over = (a, b) => [0,1,2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const L = (c) => { const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const out = new Map(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const t = w.currentNode.textContent.trim(); const el = w.currentNode.parentElement; if (!t || !el) continue;
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || el.closest('.sr-only, script, style, [aria-hidden=true] > svg, [data-state=closed]')) continue;
    const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, r.y + r.height / 2)); if (!top || !(el.contains(top) || top.contains(el))) continue;
    let op = 1, skip = false; const layers = [];
    for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); op *= +s.opacity; const b = parse(s.backgroundColor); if (s.backgroundImage !== 'none' && b[3] < 1) skip = true; if (b[3] > 0) { layers.push(b); if (b[3] === 1) break; } }
    if (skip || op < .9 || el.closest(':disabled,[data-disabled],[aria-disabled=true]')) continue;
    let bg = [255,255,255,1]; for (const l of layers.reverse()) bg = over(l, bg);
    const fg = over(parse(cs.color), bg); const a = L(fg), b = L(bg); const ratio = (Math.max(a,b) + .05) / (Math.min(a,b) + .05);
    const big = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.6 && +cs.fontWeight >= 700);
    if (ratio < (big ? 3 : 4.5)) { const k = fg.slice(0,3).map(Math.round) + ' / ' + bg.slice(0,3).map(Math.round); if (!out.has(k)) out.set(k, { r: +ratio.toFixed(2), t: t.slice(0, 40), c: (typeof el.className === 'string' ? el.className : '').slice(0, 90) }); }
  }
  return [...out].map(([k, v]) => ({ colors: k, ...v }));
})()`;
const all = [];
const setDark = (p, on) => p.eval(`document.documentElement.classList.toggle('dark', ${on})`);
async function look(p, name) {
  await sleep(1400); await setDark(p, false); await sleep(600); const light = await p.eval(AUDIT); if (process.env.LIGHT) await shot(p, 'light-' + name); await setDark(p, true); await sleep(600); const dark = await p.eval(AUDIT);
  await shot(p, name); const lt = new Set(light.map((x) => x.t));
  const fresh = dark.filter((x) => !lt.has(x.t)); all.push({ name, light: light.length, dark });
  log({ kind: fresh.length ? "LOW" : "FINE", text: `${name}: тёмная ${dark.length}, светлая ${light.length}`, extra: undefined });
  for (const x of dark) console.log("   ", lt.has(x.t) ? "(и в светлой)" : "ТОЛЬКО ТЁМНАЯ", x.r, x.colors, "|", x.t, "|", x.c);
}
const go = async (p, path, name) => { await p.goto(`${ORIGIN}${path}`); await sleep(2200); await look(p, name); };

for (const p of [T, S, A]) await media(p, true);
await S.goto(`${ORIGIN}/login`); await sleep(1500);
check("авто: система тёмная — сразу тёмная", await S.eval("document.documentElement.classList.contains('dark')"));
await media(S, false); await sleep(500); check("авто: система стала светлой", !(await S.eval("document.documentElement.classList.contains('dark')")));
await media(S, true); await sleep(400);
await S.goto(`${ORIGIN}/recording-replay`); await sleep(1200); check("кадры записи всегда светлые", !(await S.eval("document.documentElement.classList.contains('dark')")));
for (const [path, n] of [["/login", "login"], ["/register", "register"], ["/register/individual", "register-ind"], ["/forgot-password", "forgot"], ["/privacy", "privacy"]]) await go(S, path, n);

check("admin", await login(A, "admin@school.dev"));
for (const [path, n] of [["/lessons", "a-lessons"], ["/admin/recordings", "a-recordings"], ["/materials", "a-materials"], ["/materials/edit", "a-edit"], ["/admin/settings", "a-settings"], ["/billing", "a-billing"], ["/admin/members", "a-members"], ["/admin/invites", "a-invites"], ["/platform", "a-platform"], ["/account", "a-account"], ["/account/password", "a-password"]]) await go(A, path, n);
await A.goto(`${ORIGIN}/lessons`); await sleep(2000); await A.click(byText("button", "Создать урок")); await look(A, "a-create-dialog");
const mat = (await sql("select id from materials order by updated_at desc limit 1"))[0]; const mid = Array.isArray(mat) ? mat[0] : mat?.id ?? mat;
if (mid) await go(A, `/materials/edit/${mid}`, "a-material");

check("teacher", await login(T));
for (const [path, n] of [["/lessons", "t-lessons"], ["/recordings", "t-recordings"], ["/materials", "t-materials"], ["/account", "t-account"]]) await go(T, path, n);
await T.goto(`${ORIGIN}/account`); await sleep(2500);
await T.click(byText("button", "Светлая")); await sleep(700); check("кабинет: Светлая", !(await T.eval("document.documentElement.classList.contains('dark')")));
await T.reload(); await sleep(2000); check("выбор пережил F5", !(await T.eval("document.documentElement.classList.contains('dark')")));
await T.eval("localStorage.removeItem('matis.theme')");

check("teacher in room", await teacherJoin(T, { cam: true })); await resetLesson(T); await sleep(1500); await look(T, "r-solo");
await S.goto(`${ORIGIN}${JOIN}`); await sleep(2500); await look(S, "join-name");
await S.click(`document.querySelector('input[placeholder="Имя и фамилия"]')`); await S.type("Анна Котова"); await S.click(`document.querySelector('[role=checkbox]')`); await sleep(300); await S.click("document.querySelector('button[type=submit]')");
await waitFor(() => S.eval(`!!${byText("button", "Присоединиться")}`), 20000); await look(S, "device-check"); check("student in room", await guestEnter(S, "Анна Котова", { cam: false }));
await sleep(3000); await press(S, "Поднять руку"); await sleep(700); await look(T, "r-hand");
await openDrawer(T, "Участники"); await look(T, "r-people"); await openDrawer(T, "Материалы урока"); await look(T, "r-tools"); await sendChat(T, "Здравствуйте, это проверка"); await look(T, "r-chat");
await press(T, "Чат"); await press(T, "Ещё"); await look(T, "r-menu"); await T.key("Escape", "Escape", 27);
await press(T, "Настройки"); for (const t of ["Звук", "Камера", "Сигналы", "Класс", "Вид"]) { await T.click(`[...document.querySelectorAll('[role=tab]')].find(b => b.innerText.trim() === '${t}')`); await look(T, "r-set-" + t); }
// Переключение посреди урока: видео и звук идут.
const before = await T.eval("performance.getEntriesByType('longtask').length");
await T.click(byText("button", "Светлая")); await sleep(600); check("в уроке: Светлая", !(await T.eval("document.documentElement.classList.contains('dark')")));
await T.click(byText("button", "Тёмная")); const f = await flow(S); check("в уроке: Тёмная, видео учителя не прервалось", (await T.eval("document.documentElement.classList.contains('dark')")) && f.inVideoFrames > 50 && f.inAudioBytes > 300, f);
await press(T, "Закрыть настройки"); await sleep(600);
await teacherApi(T, "PATCH", `/lessons/${LID}/stage`, { stage: "board" }); await sleep(1500);
// От других сценариев на стенде могло остаться задание — оно держит сцену у того, кто вошёл.
if (!(await T.eval("!!document.querySelector('.canvas-board')"))) await T.click(byText("button", "Свернуть")); await sleep(5000); await look(T, "r-board");
check("доска остаётся белой", (await T.eval("getComputedStyle(document.querySelector('.canvas-board')).backgroundColor")) === "rgb(255, 255, 255)");
await teacherApi(T, "PATCH", `/lessons/${LID}/stage`, { stage: "people" });
for (const [w, h, n] of [[390, 844, "phone"]]) { await S.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true }); await sleep(800); await look(S, n); }
fs.writeFileSync(`${OUT}/contrast.json`, JSON.stringify(all, null, 1)); await finish();
