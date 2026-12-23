// 2026-12-23: показываешь весь экран — на месте показа у себя заглушка, а не бесконечное зеркало. Остальные видят экран.
import { openBrowsers, shot, P, teacherJoin, guestEnter, check, finish, sleep, waitFor, press, SHARE, byText, labelOf, resetLesson } from "./lib.mjs";
await openBrowsers(["teacher", "s1"]);
const T = P.teacher, S = P.s1;
const [a, b] = await Promise.all([teacherJoin(T), guestEnter(S, "Ника")]); check("вошли", a && b); await resetLesson(T);
const stub = (p) => p.eval(`!!document.getElementById('own-screen-title')`);
const bigVideo = (p) => p.eval(`[...document.querySelectorAll('video')].some(v => v.getBoundingClientRect().width > 500 && v.videoWidth > 0)`);
const share = async (p) => { await press(p, SHARE.off); return (await waitFor(async () => (await labelOf(p, [SHARE.on])) === SHARE.on, 15000, 100)).ok; };
check("учитель показывает экран", await share(T));
check("у учителя заглушка", (await waitFor(() => stub(T), 5000, 100)).ok, await T.eval(`window.__pcs.flatMap(p => p.getSenders()).map(s => s.track?.getSettings().displaySurface).filter(Boolean)`));
check("у учителя нет своего видео экрана", !(await bigVideo(T)));
check("ученик видит экран, а не заглушку", (await waitFor(() => bigVideo(S), 15000, 200)).ok && !(await stub(S)));
await waitFor(() => T.eval(`!document.body.innerText.includes("Звук экрана не передаётся")`), 15000, 200); await sleep(500); await shot(T, "light"); await shot(S, "student");
const theme = (v) => T.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: v }] });
await theme("dark"); await sleep(600); await shot(T, "dark"); await theme("light");
for (const [n, width, height] of [["small", 900, 560], ["wide", 1728, 1000]]) {
  await T.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(600);
  check(`${n}: всё помещается`, await T.eval(`(() => { const s = document.getElementById('own-screen-title').closest('section').lastElementChild; return s.scrollHeight <= s.clientHeight + 1 && s.scrollWidth <= s.clientWidth + 1; })()`)); await shot(T, n);
}
await T.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await T.click(byText("button", "Всё равно показать"));
check("«Всё равно показать» — видно экран", (await waitFor(async () => !(await stub(T)) && (await bigVideo(T)), 8000, 100)).ok);
await press(T, SHARE.on); await waitFor(async () => (await labelOf(T, [SHARE.off])) === SHARE.off, 10000, 100); await sleep(1000);
check("новый показ — снова заглушка", (await share(T)) && (await waitFor(() => stub(T), 5000, 100)).ok);
await T.click(byText("button", "Остановить показ"));
check("«Остановить показ» останавливает", (await waitFor(async () => (await labelOf(T, [SHARE.off])) === SHARE.off && !(await stub(T)), 10000, 100)).ok);
check("у ученика показ пропал", (await waitFor(async () => !(await S.eval(`document.body.innerText.includes('Загружаем демонстрацию')`)), 5000, 200)).ok); await sleep(1500);
// Вкладка: браузер отвечает «browser» — всё как раньше.
await T.eval(`(() => { const g = MediaStreamTrack.prototype.getSettings; MediaStreamTrack.prototype.getSettings = function () { const s = g.call(this); if (s.displaySurface) s.displaySurface = "browser"; return s; }; })()`);
check("показ вкладки — без заглушки", (await share(T)) && (await waitFor(() => bigVideo(T), 8000, 100)).ok && !(await stub(T)));
await press(T, SHARE.on); await finish();
