// 2026-12-23: «сильное» с прошлого раза включается сразу; Mac на процессоре Apple не «слабый» при любом замере; подписи честные.
import { openBrowsers, shot, P, teacherJoin, guestEnter, check, finish, sleep, waitFor, flow, hears, mark, byLabel, byText, resetLesson, press, MIC, ctlState } from "./lib.mjs";
await openBrowsers(["teacher", "s1"]);
const T = P.teacher, S = P.s1;
const V = "159.0.0.0";
const mac = (architecture) => ({ userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${V} Safari/537.36`, userAgentMetadata: { platform: "macOS", platformVersion: "26.0", architecture, model: "", mobile: false, bitness: "64", brands: [{ brand: "Chromium", version: "159" }], fullVersionList: [{ brand: "Chromium", version: V }] } });
const SENDER = `(() => { const s = window.__pcs.filter(pc => pc.connectionState !== 'closed').flatMap(pc => pc.getSenders()).find(x => x.track && x.track.kind === 'audio'); return s ? { processed: s.track.label === 'MediaStreamAudioDestinationNode', ns: s.track.getSettings().noiseSuppression ?? null } : null; })()`;
const strong = async (p) => (await p.eval(SENDER).catch(() => null))?.processed === true;
const noiseText = async (p) => {
  await p.click(byLabel("Настройки")).catch(() => {}); await sleep(500);
  const r = await waitFor(() => p.eval(`!!document.getElementById('noise-label')`), 4000, 100);
  const t = r.ok ? await p.eval(`document.getElementById('noise-label').parentElement.innerText`) : "окно не открылось";
  await p.click(byLabel("Закрыть настройки")).catch(() => {}); await sleep(300); return t.split("\n").pop();
};
const micOn = async (p) => { await waitFor(async () => (await ctlState(p, MIC)) !== null, 10000, 100); if (!(await ctlState(p, MIC))) await press(p, MIC.off); return (await waitFor(() => ctlState(p, MIC), 10000, 100)).ok; };
// Процессор притормаживаем на время входа: замер получается «слабый».
await T.send("Emulation.setUserAgentOverride", mac("arm")); await T.send("Emulation.setCPUThrottlingRate", { rate: 4 });
await S.send("Emulation.setUserAgentOverride", mac("x86")); await S.send("Emulation.setCPUThrottlingRate", { rate: 4 });
const [tj, sj] = await Promise.all([teacherJoin(T), guestEnter(S, "Ника")]); check("вошли", tj && sj); await resetLesson(T); check("микрофон учителя включён", await micOn(T));
await T.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await S.send("Emulation.setCPUThrottlingRate", { rate: 1 });
const tx = await noiseText(T); check("первый раз: «скоро включится»", /Скоро включится сильное/.test(tx), tx);
const sx = await noiseText(S); check("слабый Mac Intel: «бережёт»", /бережёт/.test(sx), sx);
// Тестовый микрофон «говорит» без остановки, паузы нет: переключение — через 3 минуты. Часы страницы переводим вперёд.
const saved = await waitFor(() => T.eval(`(async () => { const f = (await (await fetch('/sw-assets.json')).json()).chunks.rnnoise; return (await Promise.all(f.map(x => caches.match(x)))).every(Boolean); })()`), 120000, 500);
check("модуль скачан и сохранён", saved.ok, { ms: saved.ms }); await sleep(1500); await T.eval("(() => { const n = Date.now.bind(Date); Date.now = () => n() + 185000; })()");
const first = await waitFor(() => strong(T), 15000, 100); check("Mac Apple с низким замером: сильное включилось", first.ok, { ms: first.ms });
check("слабый Mac Intel остался на обычном", !(await strong(S)));
const done = await noiseText(T); check("подпись «выбрал сильное»", /выбрал сильное/.test(done), done);

const t0 = Date.now(); await T.reload(); await sleep(300);
await waitFor(() => T.eval(`!!${byLabel("Чат")} || !!${byText("button", "Присоединиться")}`), 30000, 100);
if (!(await T.eval(`!!${byLabel("Чат")}`))) await T.click(byText("button", "Присоединиться"));
await micOn(T);
const sent = await waitFor(async () => (await T.eval(SENDER).catch(() => null)) !== null, 30000, 50); const micAt = Date.now() - t0;
const again = await waitFor(() => strong(T), 30000, 50);
check("второй раз: сильное сразу", again.ok && again.ms < 4000, { микрофон_мс: micAt, ещё_до_сильного_мс: again.ms });
let f; await waitFor(async () => hears(f = await flow(S, 2000)), 20000, 100); check("ученик слышит учителя", hears(f), f);
await shot(T, "again");
await S.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Safari/605.1.15" });
await S.reload(); await sleep(400); await waitFor(() => S.eval(`!!${byLabel("Чат")} || !!${byText("button", "Присоединиться")}`), 30000);
if (!(await S.eval(`!!${byLabel("Чат")}`))) await S.click(byText("button", "Присоединиться")); await waitFor(() => S.eval(`!!${byLabel("Настройки")}`), 15000);
const sf = await noiseText(S); check("Safari: «в этом браузере»", /В этом браузере/.test(sf), sf);
await finish();
