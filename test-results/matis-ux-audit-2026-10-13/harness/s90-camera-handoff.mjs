// Камера с экрана проверки переходит в урок без повторного открытия; зависшая камера (2026-12-20).
import { openBrowsers, P, teacherJoin, guestEnter, passDeviceCheck, check, waitFor, finish, sleep, shot, press, CAM, ctlState, flow, sql, text, JOIN, ORIGIN, mark } from "./lib.mjs";
const SPY = `(() => {
  if (!window.MediaDevices || window.__cam) return;
  const s = window.__cam = { opens: [], tracks: [], failNext: 0 };
  const native = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = async function (c) {
    if (c && c.video) {
      s.opens.push({ t: Math.round(performance.now()), path: location.pathname, video: c.video, audio: !!c.audio });
      if (s.failNext > 0) { s.failNext--; throw new DOMException('Timeout starting video source', 'AbortError'); }
    }
    const st = await native.call(this, c);
    s.tracks.push(...st.getVideoTracks());
    return st;
  };
})()`;
await openBrowsers(["teacher", "s1", "s2"]);
for (const p of Object.values(P)) await p.send("Page.addScriptToEvaluateOnNewDocument", { source: SPY });
const st = (p) => p.eval(`({ opens: window.__cam.opens, live: window.__cam.tracks.filter(t => t.readyState === 'live').map(t => { const s = t.getSettings(); return [s.width, s.height, Math.round(s.frameRate)]; }) })`);
const T = P.teacher, S = P.s1, S2 = P.s2;

mark("1. Учитель входит с камерой");
check("teacher joins", await teacherJoin(T, { cam: true }));
check("teacher camera on", (await waitFor(() => ctlState(T, CAM), 15000)).ok);
await sleep(1500);
let a = await st(T);
console.log("TEACHER", JSON.stringify(a));
check("teacher: no reopen on join", a.opens.length === 1, a);
check("teacher: one live camera 16:9", a.live.length === 1 && Math.abs(a.live[0][0] / a.live[0][1] - 16 / 9) < 0.01, a.live);

mark("2. Ученик по ссылке входит с камерой");
check("s1 joins", await guestEnter(S, "Ученик Один", { cam: true }));
check("s1 camera on", (await waitFor(() => ctlState(S, CAM), 15000)).ok);
await sleep(3000);
a = await st(S);
console.log("S1", JSON.stringify(a));
const afterJoinClick = a.opens.filter((o) => o.path.includes("/room"));
check("s1: lesson does not reopen camera", afterJoinClick.length === 0, a.opens);
check("s1: one live camera", a.live.length === 1, a.live);
const f = await flow(T);
check("teacher receives s1 video", f.inVideoFrames > 20, f);
await shot(T, "teacher"); await shot(S, "s1");

mark("3. Выключить и включить камеру кнопкой");
await press(S, CAM.on); await sleep(1500);
check("s1: camera light off", (await st(S)).live.length === 0, (await st(S)).live);
await press(S, CAM.off);
check("s1: camera back on", (await waitFor(async () => (await st(S)).live.length === 1, 15000)).ok);

mark("4. Камера зависла: режим урока не отвечает, другой — отвечает");
await press(S, CAM.on); await sleep(1500);
await S.eval("window.__cam.failNext = 1");
await press(S, CAM.off);
const resc = await waitFor(async () => (await st(S)).live.length === 1, 20000);
a = await st(S);
check("s1: rescued in another mode", resc.ok, { ms: resc.ms, last: a.opens.slice(-2), live: a.live });
await sleep(1500);
check("s1: button shows camera on", await ctlState(S, CAM));

mark("5. Зависла совсем, потом переподключили");
await press(S, CAM.on); await sleep(1500);
await S.eval("window.__cam.failNext = 99");
await press(S, CAM.off);
check("s1: honest message", (await waitFor(async () => (await text(S)).includes("Камера не отвечает"), 20000)).ok);
check("s1: no false 'занята'", !(await text(S)).includes("занята другой"));
await shot(S, "s1-dead");
await S.eval("window.__cam.failNext = 0; navigator.mediaDevices.dispatchEvent(new Event('devicechange'))");
check("s1: camera returns by itself after reconnect", (await waitFor(async () => (await st(S)).live.length === 1 && (await ctlState(S, CAM)), 20000)).ok, await st(S));

mark("6. Ученик входит без камеры");
check("s2 joins", await guestEnter(S2, "Ученик Два", { cam: false }));
await sleep(2000);
a = await st(S2);
check("s2: camera closed", a.live.length === 0, a);
await press(S2, CAM.off);
check("s2: button opens camera", (await waitFor(async () => (await st(S2)).live.length === 1, 15000)).ok);

await sleep(6000);
await finish();
