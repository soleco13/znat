// 24.12.2026: у учеников открыто то, что учитель включил последним (материал ↔ демонстрация ↔ доска ↔ камеры).
import { cut, resetLesson, openBrowsers, P, teacherJoin, guestEnter, check, waitFor, finish, sleep, shot, press, openDrawer, SHARE, mark, LID, teacherApi, sql, byText, byLabel } from "./lib.mjs";
const MAT = "78fb5acf-eb79-428c-8830-878400353fe0";
await openBrowsers(["teacher", "s1", "s2"]);
const T = P.teacher, S = P.s1, L = P.s2;
await teacherJoin(T); await resetLesson(T);
check("s1 joins", await guestEnter(S, "Ученик Первый"));
const VIEW = `(() => {
  const vis = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  if (vis(document.querySelector('.tb-bar')) || [...document.querySelectorAll('span')].some(e => e.textContent === 'Задание — класс' && vis(e))) return 'material';
  if (document.body.innerText.includes('Вы показываете') || [...document.querySelectorAll('video')].some(v => vis(v) && v.className.includes('object-contain') && v.closest('.bg-card'))) return 'share';
  if (vis(document.querySelector('.excalidraw'))) return 'board';
  return 'people'; })()`;
const is = async (p, want, name, ms = 15000) => { const r = await waitFor(async () => (await p.eval(VIEW)) === want, ms); await sleep(700); const v = await p.eval(VIEW); return check(name, r.ok && v === want, { ms: r.ms, v }); };
const btn = (t) => byText("button", t);
const radio = (t) => `[...document.querySelectorAll('[role=radio]')].find(e => e.textContent.trim() === '${t}' && e.getBoundingClientRect().width > 0)`;
const start = () => T.eval(`(async () => { const r = await fetch("/api/v1/auth/refresh", {method:"POST",credentials:"include"}).then(r=>r.json()); const res = await fetch("/api/v1/lessons/${LID}/activities", {method:"POST", headers:{"content-type":"application/json", authorization:"Bearer "+r.accessToken}, body: JSON.stringify({materialId:"${MAT}"})}); return await res.json(); })()`);
const chosen = () => S.eval(`(() => { const r = [...document.querySelectorAll('input[type=radio],[role=radio]')].find(x => (x.checked || x.getAttribute('aria-checked') === 'true')); return r ? (r.closest('label')?.textContent || r.parentElement?.textContent).trim().slice(0,20) : null; })()`);
const page = () => S.eval(`document.querySelector('.tb-bar')?.innerText.replace(/\\s+/g,' ').slice(0,60)`);


const act = await start();
await is(S, "material", "материал у ученика");
await S.click(byLabel("Свернуть задание")); await is(S, "people", "ученик свернул материал у себя");
const ws0 = (await sql("select 1")).length;
await cut("s1", true); await sleep(28000); await cut("s1", false);
await waitFor(async () => !(await S.eval("document.body.innerText.includes('Переподключение') || document.body.innerText.includes('Связь прервалась')")), 30000); await sleep(4000);
await is(S, "people", "после обрыва у класса ничего не менялось — личный вид сохранён");
await cut("s1", true); await sleep(3000); await press(T, SHARE.off); await sleep(1000); await teacherApi(T, "PATCH", `/lessons/${LID}/stage`, { stage: "board" }); await sleep(22000); await cut("s1", false);
await is(S, "share", "включили показ, пока связи не было, — после возврата он на экране", 45000);
await press(T, SHARE.on); await is(S, "board", "после показа — доска, которую открыли без него", 20000);
await finish({});
