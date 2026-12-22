// Окно «Настройки урока» (2026-12-22): устройства, предпросмотр, шумоподавление, вид, сигналы, класс.
import { openBrowsers, P, teacherJoin, guestEnter, passDeviceCheck, check, waitFor, finish, sleep, shot, press, CAM, MIC, ctlState, flow, text, sendChat, resetLesson, mark, byText, log } from "./lib.mjs";
const SPY = `(() => {
  if (!window.MediaDevices || window.__cam) return;
  const s = window.__cam = { opens: [], tracks: [] }; window.__plays = []; window.__errs = [];
  addEventListener('error', e => window.__errs.push(String(e.message)));
  const native = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = async function (c) {
    s.opens.push({ video: c && c.video, audio: c && c.audio });
    const st = await native.call(this, c); s.tracks.push(...st.getTracks()); return st;
  };
  const clone = MediaStreamTrack.prototype.clone;
  MediaStreamTrack.prototype.clone = function () { const t = clone.call(this); s.tracks.push(t); return t; };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { if (this.src) window.__plays.push({ src: this.src.replace(/^.*\\//, ''), v: this.volume, t: Date.now() }); return play.call(this); };
})()`;
const SIZE = process.env.PHONE === "1";
await openBrowsers(["teacher", "s1"]);
for (const p of Object.values(P)) await p.send("Page.addScriptToEvaluateOnNewDocument", { source: SPY });
const T = P.teacher, S = P.s1;
const live = (p, kind) => p.eval(`window.__cam.tracks.filter(t => t.readyState === 'live' && t.kind === '${kind}').map(t => t.label)`);
const dlg = (p) => p.eval(`(() => { const d = document.querySelector('[role=dialog][data-state=open]'); return d ? d.innerText : null; })()`);
const inDlg = (sel) => `[...document.querySelectorAll('[role=dialog][data-state=open] ${sel}')].find(e => e.getBoundingClientRect().width > 0)`;
const btn = (t) => `[...document.querySelectorAll('[role=dialog][data-state=open] button')].find(b => b.innerText.trim() === ${JSON.stringify(t)})`;
const tab = async (p, t) => { await p.click(btn(t)); await sleep(500); };
const picker = (p, label) => p.eval(`(() => { const b = ${inDlg(`[role=combobox][aria-label="${label}"]`)}; return b ? b.innerText.trim().replace(/\\s*\\n\\s*/g, ' | ') : null; })()`);
const choose = async (p, label, i) => {
  await p.click(inDlg(`[role=combobox][aria-label="${label}"]`)); await sleep(500);
  const names = await p.eval(`[...document.querySelectorAll('[role=option]')].map(o => o.innerText.trim().replace(/\\s*\\n\\s*/g, ' | '))`);
  await p.click(`document.querySelectorAll('[role=option]')[${i}]`); await sleep(1500);
  return names;
};
const sw = (p, title) => p.eval(`(() => { const b = ${inDlg(`[role=switch][aria-label="${title}"]`)}; return b ? b.getAttribute('aria-checked') : null; })()`);
const flip = async (p, title) => { await p.click(inDlg(`[role=switch][aria-label="${title}"]`)); await sleep(900); };
const close = async (p) => { await press(p, "Закрыть настройки"); await sleep(600); };
const dialogVideo = (p) => p.eval(`(() => { const v = ${inDlg("video")}; return v ? { w: v.videoWidth, t: v.currentTime, tr: getComputedStyle(v).transform } : null; })()`);

mark("1. Вход");
check("teacher joins, camera on", await teacherJoin(T, { cam: true }));
await resetLesson(T);
check("student joins, camera off, mic off", await guestEnter(S, "Анна Котова", { cam: false, mic: false }));
await sleep(3000);
const micLive0 = (await live(S, "audio")).length;

mark("2. Ученик: предпросмотр при выключенной камере");
await press(S, "Выбрать камеру"); await sleep(2500);
check("camera button opens Камера", ((await dlg(S)) || "").includes("Зеркальный вид"));
let v = await dialogVideo(S);
check("preview plays", v && v.w > 0 && v.t > 0, v);
check("says only you", ((await dlg(S)) || "").includes("Видите только вы"));
const f0 = await flow(S);
check("preview is not sent", f0.outVideoBytes === 0, f0);
await shot(S, "camera-preview");
log({ kind: "info", text: "cam picker", extra: await picker(S, "Камера") });
const cams = await choose(S, "Камера", 2);
log({ kind: "info", text: "cams", extra: cams });
const cam2 = await picker(S, "Камера");
check("second camera shown", cam2 && cam2.startsWith(cams[2]), cam2);
check("one camera open, the chosen one", (await live(S, "video")).length === 1, await live(S, "video"));
await flip(S, "Зеркальный вид");
v = await dialogVideo(S);
check("mirror off applies", v && v.tr === "none", v);
await flip(S, "Зеркальный вид");

mark("3. Показать всем / выключить");
const opensBefore = await S.eval("window.__cam.opens.length");
await S.click(btn("Показать всем"));
check("camera on", (await waitFor(async () => ((await dlg(S)) || "").includes("Вас видят на уроке"), 15000)).ok, await dlg(S));
await sleep(2500);
check("camera handed over, not reopened", (await S.eval("window.__cam.opens.length")) === opensBefore, { opensBefore, now: await S.eval("window.__cam.opens.length") });
const f1 = await flow(T);
check("teacher gets the video", f1.inVideoFrames > 20, f1);
check("still the chosen camera", (await picker(S, "Камера")) === cam2, await picker(S, "Камера"));
await choose(S, "Камера", 0);
check("switch while live", (await picker(S, "Камера"))?.startsWith(cams[0].split(" | ")[0]) && (await live(S, "video")).length === 1, [await picker(S, "Камера"), await live(S, "video")]);
await choose(S, "Камера", 2);
await S.click(btn("Выключить")); await sleep(2500);
check("back to private preview", ((await dlg(S)) || "").includes("Видите только вы") && (await live(S, "video")).length === 1, await live(S, "video"));
await close(S);
check("camera closed with dialog", (await live(S, "video")).length === 0, await live(S, "video"));
await press(S, CAM.off); await waitFor(() => ctlState(S, CAM), 10000); await sleep(1500);
check("camera button uses the chosen camera", (await live(S, "video"))[0] === (cams[2].split(" | ")[0]), [await live(S, "video"), cams]);

mark("4. Ученик: звук");
await press(S, "Выбрать микрофон"); await sleep(2000);
const mics = await choose(S, "Микрофон", 1);
log({ kind: "info", text: "mics", extra: mics });
check("chosen mic shown", (await picker(S, "Микрофон"))?.startsWith(mics[1].split(" | ")[0]), await picker(S, "Микрофон"));
check("muted hint", ((await dlg(S)) || "").includes("вас не слышат"));
check("meter moves with mic off", (await waitFor(() => S.eval(`document.querySelectorAll('[role=dialog] i[data-on]').length > 1`), 12000)).ok);
const fs = await flow(S);
check("nothing sent while muted", fs.outAudioBytes < 3000, fs);
await shot(S, "sound");
await S.click(btn("Послушать себя")); await sleep(1200);
check("recording shown", /Говорите/.test((await dlg(S)) || ""));
check("plays the recording", (await waitFor(() => S.eval("window.__plays.some(p => !p.src.includes('.mp3'))"), 9000)).ok);
check("returns to idle", (await waitFor(async () => !!(await S.eval(`!!${btn("Послушать себя")}`)), 9000)).ok);
await S.click(btn("Проверить")); await sleep(500);
check("speaker test plays", await S.eval("window.__plays.some(p => p.src.includes('participant-joined') && p.v === 1)"));
await S.click(btn("Выключено")); await sleep(800);
check("noise off text", ((await dlg(S)) || "").includes("Остальные слышат всё"));
await shot(S, "noise-off");
await close(S); await sleep(400);
check("mic copies closed", (await live(S, "audio")).length <= micLive0 + 1, [micLive0, await live(S, "audio")]);
await press(S, MIC.off); await waitFor(() => ctlState(S, MIC), 8000); await sleep(1500);
const fm = await flow(S);
check("mic on sends sound", fm.outAudioBytes > 3000, fm);
await press(S, "Настройки"); await sleep(1500);
check("reopened: mic kept", (await picker(S, "Микрофон"))?.startsWith(mics[1].split(" | ")[0]), await picker(S, "Микрофон"));
check("reopened: noise kept", await S.eval(`${btn("Выключено")}.getAttribute('aria-checked') === 'true'`));
check("student has no Класс", !(await S.eval(`!!${btn("Класс")}`)));

mark("5. Вид: спрятать свою камеру");
await tab(S, "Камера"); await flip(S, "Показывать мне мою камеру"); await tab(S, "Вид");
await S.click(`[...document.querySelectorAll('[role=dialog] [role=radio]')].find(b => b.innerText.includes('Крупно'))`); await sleep(400);
await shot(S, "view"); await close(S);
const selfTiles = await S.eval(`[...document.querySelectorAll('main video')].filter(v => v.getBoundingClientRect().width > 0 && v.dataset.lkLocalParticipant === 'true').length`);
check("own tile hidden", selfTiles === 0 && !(await text(S)).includes("(вы)"), selfTiles);
await shot(S, "room-no-self");

mark("6. После F5 и нового входа всё на месте");
await S.send("Page.reload"); await sleep(1500);
check("back in the room", await passDeviceCheck(S, { cam: true, mic: true }));
await sleep(4000);
await press(S, "Настройки"); await sleep(1800);
check("after F5: mic kept", (await picker(S, "Микрофон"))?.startsWith(mics[1].split(" | ")[0]), await picker(S, "Микрофон"));
check("after F5: noise kept", await S.eval(`${btn("Выключено")}.getAttribute('aria-checked') === 'true'`));
await tab(S, "Камера"); await sleep(800);
check("after F5: camera kept", (await picker(S, "Камера")) === cam2, await picker(S, "Камера"));
check("after F5: self view kept", (await sw(S, "Показывать мне мою камеру")) === "false");
await flip(S, "Показывать мне мою камеру"); await close(S);

mark("7. Учитель: класс и сигналы");
await press(T, "Настройки"); await sleep(1500);
await shot(T, "teacher-sound");
await tab(T, "Класс");
check("entry open", (await sw(T, "Свободный вход по ссылке")) === "true");
await flip(T, "Чат для учеников"); await sleep(2500);
check("chat closed for real", (await sw(T, "Чат для учеников")) === "false");
await flip(T, "Чат для учеников"); await sleep(2500);
check("chat open again", (await sw(T, "Чат для учеников")) === "true");
await flip(T, "Свободный вход по ссылке"); await sleep(2500);
check("entry closed", (await sw(T, "Свободный вход по ссылке")) === "false" && (await dlg(T)).includes("Ученики просят войти"));
await flip(T, "Свободный вход по ссылке");
const d0 = await sw(T, "Рисование на доске"); await flip(T, "Рисование на доске"); await sleep(2500);
check("draw toggles", (await sw(T, "Рисование на доске")) !== d0, d0);
await flip(T, "Рисование на доске");
await shot(T, "class");
await tab(T, "Сигналы"); await shot(T, "signals"); await close(T);
await T.eval("window.__plays.length = 0");
await press(S, "Поднять руку"); await sleep(1500);
check("hand sound", await T.eval("window.__plays.some(p => p.src.includes('hand-raised'))"));
await sendChat(S, "Здравствуйте!"); await sleep(1500);
check("chat sound", await T.eval("window.__plays.some(p => p.src.includes('chat-message'))"));
await press(T, "Настройки"); await sleep(800); await tab(T, "Сигналы"); await flip(T, "Ученик поднял руку"); await close(T);
await press(S, "Опустить руку"); await sleep(3500); await T.eval("window.__plays.length = 0");
await press(S, "Поднять руку"); await sleep(1500);
check("hand sound off", !(await T.eval("window.__plays.some(p => p.src.includes('hand-raised'))")));
await press(S, "Опустить руку");

mark("8. Клавиши");
await T.eval("document.activeElement && document.activeElement.blur()");
const key = async (p, code, k) => { await p.send("Input.dispatchKeyEvent", { type: "keyDown", code, key: k, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }); await p.send("Input.dispatchKeyEvent", { type: "keyUp", code, key: k }); await sleep(1200); };
const m0 = await ctlState(T, MIC); await key(T, "KeyM", "m");
check("M toggles", (await ctlState(T, MIC)) !== m0); await key(T, "KeyM", "m");
await press(T, "Настройки"); await sleep(800); await key(T, "KeyM", "m"); await sleep(300);
await tab(T, "Вид"); await flip(T, "Быстрые клавиши"); await shot(T, "teacher-view"); await close(T);
check("M ignored under dialog", (await ctlState(T, MIC)) === m0);
await T.eval("document.activeElement && document.activeElement.blur()"); await key(T, "KeyM", "m");
check("M ignored when off", (await ctlState(T, MIC)) === m0);

mark("9. Телефон");
await press(S, "Чат"); await sleep(800);
for (const [w, h, n] of [[390, 844, "phone"], [844, 390, "phone-land"], [768, 1024, "tablet"], [1280, 640, "low"]]) {
  await S.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 900 && h < 900 });
  await sleep(1200);
  if (!(await dlg(S))) {
    if (!(await press(S, "Настройки"))) {
      await S.click(`[...document.querySelectorAll('header button[aria-haspopup=menu]')].find(b => b.getBoundingClientRect().width > 0)`); await sleep(500);
      const has = await S.click(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.innerText.trim() === 'Настройки')`);
      log({ kind: "info", text: n + " menu", extra: has });
    }
    await sleep(1200);
  }
  if (!(await dlg(S))) { check(n + ": dialog opens", false); await shot(S, n + "-none"); continue; }
  for (const t of ["Звук", "Камера", "Вид", "Сигналы"]) {
    await tab(S, t); await sleep(t === "Камера" ? 1200 : 300);
    const o = await S.eval(`(() => { const d = document.querySelector('[role=dialog][data-state=open]'); const a = d && d.querySelector('[role=tabpanel][data-state=active]'); if (!a) return { x: -1, none: d ? d.outerHTML.slice(0, 300) : 'no dialog', tabs: false }; const p = a.parentElement; return { x: p.scrollWidth - p.clientWidth, tabs: [...d.querySelectorAll('[role=tab]')].every(b => { const r = b.getBoundingClientRect(); return r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }) }; })()`);
    check(`${n} ${t}: fits`, o.x <= 0 && o.tabs, o);
    await shot(S, `${n}-${t}`);
  }
}
check("no page errors", (await S.eval("window.__errs.length")) + (await T.eval("window.__errs.length")) === 0, [await S.eval("window.__errs"), await T.eval("window.__errs")]);
await finish();
