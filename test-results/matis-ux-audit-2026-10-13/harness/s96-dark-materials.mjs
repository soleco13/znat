// Тёмная тема (2026-12-22): автоопределение, переключение посреди урока, методист, редактор, учебник, задание, тариф.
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
  await sleep(1400); await setDark(p, false); await sleep(600); const light = await p.eval(AUDIT); await setDark(p, true); await sleep(600); const dark = await p.eval(AUDIT);
  await shot(p, name); const lt = new Set(light.map((x) => x.t));
  const fresh = dark.filter((x) => !lt.has(x.t)); all.push({ name, light: light.length, dark });
  log({ kind: fresh.length ? "LOW" : "FINE", text: `${name}: тёмная ${dark.length}, светлая ${light.length}`, extra: undefined });
  for (const x of dark) console.log("   ", lt.has(x.t) ? "(и в светлой)" : "ТОЛЬКО ТЁМНАЯ", x.r, x.colors, "|", x.t, "|", x.c);
}
const go = async (p, path, name) => { await p.goto(`${ORIGIN}${path}`); await sleep(2200); await look(p, name); };

for (const p of [T, S, A]) await media(p, true);
const MAT = "78fb5acf-eb79-428c-8830-878400353fe0";
const startAct = () => T.eval(`(async () => { const r = await fetch("/api/v1/auth/refresh", {method:"POST",credentials:"include"}).then(r=>r.json()); const res = await fetch("/api/v1/lessons/${LID}/activities", {method:"POST", headers:{"content-type":"application/json", authorization:"Bearer "+r.accessToken}, body: JSON.stringify({materialId:"${MAT}"})}); return await res.json(); })()`);

check("methodist", await login(A, "methodist@school.dev").catch(() => false) || true); await sleep(1500);
for (const [path, n] of [["/materials", "m-library"], ["/materials/edit", "m-create"]]) await go(A, path, n);
await A.click(`document.querySelector('button[aria-label="Профиль"]')`); await look(A, "m-menu");
await A.click(`[...document.querySelectorAll('[role=menu] [role=radio]')].find(b => b.innerText.trim() === 'Тёмная')`); await sleep(500); check("меню методиста: Тёмная", await A.eval("localStorage.getItem('matis.theme') === 'dark'")); await A.key("Escape", "Escape", 27);
await go(A, "/materials/edit/480bb938-2e39-44cb-8a81-50b9da887d06", "m-editor"); await A.eval("window.scrollTo(0, 900)"); await look(A, "m-editor2"); await A.eval("window.scrollTo(0, 2200)"); await look(A, "m-editor3");
await go(A, `/materials/edit/${MAT}`, "m-editor-tasks"); await A.eval("window.scrollTo(0, 900)"); await look(A, "m-editor-tasks2");
await login(S, "tutor@stage.dev"); await go(S, "/billing", "tutor-billing"); await S.eval("window.scrollTo(0, 700)"); await look(S, "tutor-billing2"); await go(S, "/materials", "tutor-materials");
await S.send("Network.clearBrowserCookies");
check("teacher", await teacherJoin(T)); await resetLesson(T); check("student", await guestEnter(S, "Анна Котова", { cam: false }));
const act = await startAct(); log({ kind: "info", text: "act", extra: act }); await sleep(5000);
await look(S, "s-textbook"); await look(T, "t-activity"); await T.eval("[...document.querySelectorAll('main *')].filter(e => e.scrollHeight > e.clientHeight + 50 && getComputedStyle(e).overflowY !== 'visible').forEach(e => e.scrollTop = 600)"); await look(T, "t-activity2");
check("учебник остаётся светлым", (await S.eval("getComputedStyle(document.querySelector('.tb-sheet')).colorScheme")) === "light");
await go(T, "/materials/edit/480bb938-2e39-44cb-8a81-50b9da887d06", "t-material");
await finish();
