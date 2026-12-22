// Камера включена из «Настроек урока»: доходит ли видео до учителя — обе камеры, передача предпросмотра и кнопка.
import { openBrowsers, P, teacherJoin, guestEnter, finish, sleep, shot, press, CAM, flow, check } from "./lib.mjs";
await openBrowsers(["teacher", "s1"]);
const T = P.teacher, S = P.s1;
await teacherJoin(T, { cam: true }); await guestEnter(S, "Анна Котова", { cam: false, mic: false }); await sleep(4000);
const btn = (t) => `[...document.querySelectorAll('[role=dialog][data-state=open] button')].find(b => b.innerText.trim() === ${JSON.stringify(t)})`;
const pub = () => S.eval(`JSON.stringify([...document.querySelectorAll('video')].map(v => { const t = v.srcObject?.getVideoTracks()[0]; return t && [t.label, t.enabled, t.readyState, t.getSettings().width, t.getSettings().frameRate, t.muted]; }))`);
const m = async (n) => { for (let i = 0; i < 3; i++) { const f = await flow(T), g = await flow(S); console.log("F", n, JSON.stringify({ tIn: f.inVideoFrames, sOut: g.outVideoBytes })); if (i === 2) check(n, f.inVideoFrames > 20); } console.log("P", n, await pub()); };
const pickCam = async (i) => { await S.click(`document.querySelector('[role=dialog] [role=combobox][aria-label="Камера"]')`); await sleep(500); await S.click(`document.querySelectorAll('[role=option]')[${i}]`); await sleep(2000); };
await press(S, "Выбрать камеру"); await sleep(2500);
await S.click(btn("Показать всем")); await sleep(1500); await m("handover cam0");
await pickCam(2); await m("live switch cam2");
await pickCam(0); await m("live switch cam0");
await S.click(btn("Выключить")); await sleep(2500);
await S.click(btn("Показать всем")); await sleep(1500); await m("second handover cam0");
await S.click(btn("Выключить")); await sleep(2500); await pickCam(2);
await S.click(btn("Показать всем")); await sleep(1500); await m("handover cam2");
await finish();
