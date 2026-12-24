// Карточки участников «Вокруг логотипа» (2026-12-24): цвета без повторов, одинаковые у всех, знак целиком в плитке.
import { openBrowsers, P, teacherJoin, guestEnter, check, waitFor, finish, sleep, shot, byLabel, ORIGIN } from "./lib.mjs";
await openBrowsers(["teacher", "s1", "s2"]);
const { teacher: T, s1: A, s2: B } = P;
const off = { cam: false, mic: false };
check("вошли", (await Promise.all([teacherJoin(T, off), guestEnter(A, "Соня Белова", off), guestEnter(B, "Марк Юдин", off)])).every(Boolean));
// Плитка = закрашенный слой со знаком; роль отличаем по числу фигур, цвет — вычисленный.
const TILES = `[...document.querySelectorAll('span[aria-hidden]')].filter(e => e.classList.contains('absolute') && e.style.backgroundColor && e.querySelector('svg')).map(e => { const r = e.getBoundingClientRect(), s = e.querySelector('svg').getBoundingClientRect(); const box = e.parentElement; return { name: box.innerText.trim().split('\\n')[0], bg: getComputedStyle(e).backgroundColor, w: Math.round(r.width), h: Math.round(r.height), fits: s.width > 10 && s.left >= r.left - 1 && s.right <= r.right + 1 && s.top >= r.top - 1 && s.bottom <= r.bottom + 1, dx: +(s.left + s.width / 2 - r.left - r.width / 2).toFixed(1), dy: +(s.top + s.height / 2 - r.top - r.height / 2).toFixed(1) }; }).filter(t => t.w > 0)`;
const seen = {};
for (const p of [T, A, B]) {
  await waitFor(async () => (await p.eval(TILES)).length === 3, 15000, 200);
  const t = (seen[p.name] = await p.eval(TILES));
  check(`${p.name}: три плитки, цвета разные`, t.length === 3 && new Set(t.map((x) => x.bg)).size === 3, t);
  check(`${p.name}: знак целиком в плитке и по центру`, t.every((x) => x.fits && Math.abs(x.dx) < 2 && Math.abs(x.dy) < 2));
}
const colors = (l) => l.map((x) => x.bg).sort().join();
check("набор цветов у всех один", colors(seen.teacher) === colors(seen.s1) && colors(seen.s1) === colors(seen.s2));
await shot(T, "1-light"); await shot(A, "1-light");
await T.click(byLabel("Участники")); await sleep(700); await shot(T, "2-people");
await T.eval("document.documentElement.classList.add('dark')"); await sleep(400); await shot(T, "3-dark");
await A.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(900); await shot(A, "4-phone");
check("телефон: знак целиком в плитке", (await A.eval(TILES)).every((x) => x.fits)); check("телефон: нет горизонтальной прокрутки", await A.eval("document.documentElement.scrollWidth <= innerWidth"));
await A.send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 2, mobile: true }); await sleep(900); await shot(A, "5-landscape");
check("телефон боком: знак целиком в плитке", (await A.eval(TILES)).every((x) => x.fits));
await T.eval("document.documentElement.classList.remove('dark')"); await T.goto(`${ORIGIN}/account`); await sleep(2500); await shot(T, "6-account");
await finish();
