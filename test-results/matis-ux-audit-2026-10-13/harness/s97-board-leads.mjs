// Доска и запись следуют за ведущим (2026-12-23). MODE=staff|guest — кто ведёт урок: штатный учитель или внешний с правами.
import { profile, clearNet, resetLesson, openBrowsers, P, teacherJoin, guestEnter, check, waitFor, finish, sleep, shot, LID, ORIGIN, sql, byText, byLabel } from "./lib.mjs";
const PROV = "/znat/node_modules/.pnpm/@hocuspocus+provider@4.6.0_y-protocols@1.0.7_yjs@13.6.32__yjs@13.6.32/node_modules";
const Y = await import(`${PROV}/yjs/dist/yjs.mjs`);
const { HocuspocusProvider } = await import(`${PROV}/@hocuspocus/provider/dist/hocuspocus-provider.esm.js`);
const tokens = {};
const api = async (email, m, path, body) => {
  tokens[email] ??= (await fetch(`${ORIGIN}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "password123" }) }).then((r) => r.json())).accessToken;
  return (await fetch(`${ORIGIN}/api/v1${path}`, { method: m, headers: { authorization: "Bearer " + tokens[email], ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) })).status;
};
const TE = "teacher@school.dev", stage = (s) => api(TE, "PATCH", `/lessons/${LID}/stage`, { stage: s });
async function onDoc(fn) {
  await api(TE, "GET", "/lessons"); const doc = new Y.Doc();
  const p = new HocuspocusProvider({ url: ORIGIN.replace("http", "ws") + "/collab", name: LID, document: doc, token: tokens[TE] });
  await new Promise((r) => p.on("synced", () => r())); const v = fn(doc); await sleep(700); p.destroy(); return v;
}
// Один пустой лист: лист добавляется, только пока их меньше трёх.
const clear = () => onDoc((doc) => doc.transact(() => { const m = doc.getMap("pages"); for (const k of [...m.keys()]) { const a = doc.getArray("elements:" + k); a.delete(0, a.length); if (k !== "board-page-1") m.delete(k); } doc.getMap("meta").set("activePageId", "board-page-1"); }));
const recUrl = `${ORIGIN}/egress?url=ws://127.0.0.1:9&token=x&lessonId=${LID}&recorderToken=${process.env.RTOKEN}`;
const ready = (p) => waitFor(() => p.eval("!!document.querySelector('.excalidraw canvas')"), 30000);
const box = (p) => p.eval("(() => { const b = (document.querySelector('.excalidraw canvas.interactive')||document.querySelector('.excalidraw canvas')).getBoundingClientRect(); return {x:b.x,y:b.y,w:b.width,h:b.height}; })()");
/** Чернила по рядам: сколько отдельных линий видно и их рамка в долях холста. */
const seen = (p) => p.eval(`(() => { const c = document.querySelector('.excalidraw canvas.static')||document.querySelector('.excalidraw canvas'); const d = c.getContext('2d').getImageData(0,0,c.width,c.height).data; const rows=[]; let x1=1e9,x2=-1; for(let y=0;y<c.height;y++){ let n=0; for(let x=0;x<c.width;x++){ const i=(y*c.width+x)*4; if(d[i+3]>60 && d[i]+d[i+1]+d[i+2]<380){ n++; if(x<x1)x1=x; if(x>x2)x2=x; } } rows.push(n>0); } let lines=0; for(let y=1;y<rows.length;y++) if(rows[y]&&!rows[y-1]) lines++; return { lines, x1:+(x1/c.width).toFixed(2), x2:+(x2/c.width).toFixed(2) }; })()`);
const lines = async (p) => (await seen(p)).lines;
const mouse = (p, type, x, y, extra = {}) => p.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
async function wheel(p, dx, dy) { const b = await box(p); for (let i = 0; i < 8; i++) { await mouse(p, "mouseWheel", b.x + b.w / 2, b.y + b.h / 2, { deltaX: dx / 8, deltaY: dy / 8 }); await sleep(30); } await sleep(350); }
async function draw(p, k = 1, y0 = 0.25) {
  await p.click(`document.querySelector('.excalidraw [data-testid="toolbar-freedraw"]')`); await sleep(100); const b = await box(p);
  for (let j = 0; j < k; j++) { const x = b.x + b.w * 0.35, y = b.y + b.h * y0 + j * 60; await mouse(p, "mouseMoved", x, y); await mouse(p, "mousePressed", x, y, { button: "left", clickCount: 1 });
    for (let i = 1; i <= 15; i++) { await mouse(p, "mouseMoved", x + 16 * i, y + (i % 2) * 3, { button: "left", buttons: 1 }); await sleep(8); }
    await mouse(p, "mouseReleased", x + 240, y, { button: "left", clickCount: 1 }); await sleep(120); }
  await sleep(600);
}
const pill = (p) => p.eval(`!!${byText("button", "Вернуться к учителю")}`);
const sees = async (name, p, n) => { const r = await waitFor(async () => (await lines(p)) === n, 4000, 150); return check(name, r.ok, { want: n, got: await seen(p) }); };
const rejoin = async (S) => { await S.reload(); await sleep(400); await waitFor(() => S.eval(`!!${byLabel("Чат")} || !!${byText("button", "Присоединиться")}`), 30000); if (!(await S.eval(`!!${byLabel("Чат")}`))) { await S.click(byText("button", "Присоединиться")); await waitFor(() => S.eval(`!!${byLabel("Чат")}`), 30000); } };
const partId = async (name) => String((await sql(`select guest_id from lesson_participants where lesson_id='${LID}' and display_name='${name}' order by joined_at desc limit 1`))[0]);


await openBrowsers(["teacher", "s1", "s2"]);
const T = P.teacher, S = P.s1, A = P.s2;
await api(TE, "GET", "/lessons"); await stage("people"); await clear();
check("внешний вошёл", await guestEnter(T, "Внешний"));
await api("admin@school.dev", "PATCH", `/lessons/${LID}/participants/${await partId("Внешний")}/cohost`, { cohost: true });
check("ученик вошёл", await guestEnter(S, "Ученик"));
await stage("board"); await ready(T); await ready(S);
await wheel(T, 0, 2500); await draw(T, 2); await sees("ученик у внешнего", S, 2);
// штатный учитель просто открывает доску
check("второй ведущий вошёл", await teacherJoin(A)); await ready(A); await sleep(800);
await sees("второй ведущий не стартует с белого листа", A, 2);
await wheel(A, 3000, 0); await sleep(500); await sees("второй только листает — ученик остаётся с пишущим", S, 2);
await draw(A, 5); await sees("второй начал писать — ученик перешёл к нему", S, 5);
await sees("пишущего внешнего не сдёрнули", T, 2);
await draw(T, 1, 0.7); await sees("внешний снова пишет — ученик с ним", S, 3);
await A.click(byLabel("Ещё")); await sleep(400); check("ведущий может следовать сам", await A.click(byText("[role=menuitem]", "Следовать за учителем"))); await sees("ведущий следует за внешним", A, 3);
await wheel(T, 0, 1200); await draw(T, 4); await sees("…и дальше", A, 4); await sees("двое не гоняют доску друг за другом", T, 4);
await A.goto("about:blank"); await sleep(500);
// невидимый администратор
await openBrowsers(["s2"]); const N = P.s2;
const { login } = await import("./lib.mjs"); await login(N, "admin@school.dev"); await N.goto(`${ORIGIN}/lessons/${LID}/room`);
const inv = `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Войти невидимкой'))`;
await waitFor(() => N.eval(`!!${inv}`), 20000, 150); await N.click(inv); await ready(N);
await sees("невидимый администратор сразу видит учителя", N, 4); await shot(N, "inv");
await wheel(T, 2000, 0); await draw(T, 2); await sees("невидимый администратор следует", N, 2);
// презентация: у учителя сбоку колонка слайдов
await onDoc((doc) => doc.transact(() => { const m = doc.getMap("pages"); for (const i of [0, 1]) m.set("sl" + i, { order: 10 + i, backgroundAssetId: null, kind: "image", slide: { deckId: "22222222-2222-4222-8222-222222222222", index: i, width: 1600, height: 900, imageUrl: "/favicon.svg", thumbUrl: "/favicon.svg" } }); doc.getMap("meta").set("activePageId", "sl0"); }));
await sleep(1200); await wheel(T, 0, 700); await draw(T, 3); await sees("слайд: ученик", S, 3); await sees("слайд: администратор", N, 3); const [a, b] = [await seen(T), await seen(S)];
check("слайд: положение совпадает", Math.abs(a.x1 - b.x1) < 0.03 && Math.abs(a.x2 - b.x2) < 0.03, { a, b }); await shot(T, "slide"); await shot(S, "slide");
await onDoc((doc) => doc.transact(() => { const m = doc.getMap("pages"); m.delete("sl0"); m.delete("sl1"); doc.getMap("meta").set("activePageId", "board-page-1"); }));
// телефон горизонтально, настоящая раскладка
await S.send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 2, mobile: true }); await S.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); await S.send("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
await rejoin(S); await ready(S); await sleep(800); await wheel(T, 0, 6000); await draw(T, 3); const w = await lines(T); await sees("телефон горизонтально", S, w); await shot(S, "phone-land");
await S.send("Input.synthesizeScrollGesture", { x: 500, y: 200, yDistance: -90, xDistance: 60, speed: 600, gestureSourceType: "touch" }); await sleep(500);
check("телефон: сдвинул пальцем — есть кнопка", await pill(S)); await shot(S, "phone-away"); await S.click(byText("button", "Вернуться к учителю")); await sees("телефон: вернулся", S, w);
// плохая связь у учителя и ученика
await profile("teacher", "BAD_3G"); await profile("s1", "BAD_3G"); await sleep(500); await wheel(T, 0, 1600); await draw(T, 2);
const r = await waitFor(async () => (await lines(S)) === 2, 30000, 200); check("плохая связь: ученик дошёл до учителя", r.ok, { ms: r.ms, got: await seen(S) }); await clearNet("teacher"); await clearNet("s1");
const errs = await T.eval("/Что-то пошло не так/.test(document.body.innerText)") || await S.eval("/Что-то пошло не так/.test(document.body.innerText)"); check("доска не падала", !errs);
await stage("people"); await finish();
