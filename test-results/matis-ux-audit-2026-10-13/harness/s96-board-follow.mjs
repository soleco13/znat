// Доска и запись следуют за ведущим (2026-12-23). MODE=staff|guest — кто ведёт урок: штатный учитель или внешний с правами.
import { resetLesson, openBrowsers, P, teacherJoin, guestEnter, check, waitFor, finish, sleep, shot, LID, ORIGIN, sql, byText, byLabel } from "./lib.mjs";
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

const guestLed = process.env.MODE === "guest";
await openBrowsers(["teacher", "s1", "s2"]);
const T = P.teacher, S = P.s1, REC = P.s2;
if (guestLed) {
  await api(TE, "GET", "/lessons");
  check("внешний учитель вошёл", await guestEnter(T, "Внешний"));
  check("права учителя выданы", (await api("admin@school.dev", "PATCH", `/lessons/${LID}/participants/${await partId("Внешний")}/cohost`, { cohost: true })) === 204);
} else { check("учитель вошёл", await teacherJoin(T)); }
await stage("people"); await clear();
check("ученик вошёл", await guestEnter(S, "Ученик"));
await stage("board"); await ready(T); await ready(S); await REC.goto(recUrl); await ready(REC); await sleep(1500);

await draw(T, 1); await sees("на месте: ученик", S, 1); await sees("на месте: запись", REC, 1);
await wheel(T, 0, 1800); await draw(T, 2); await sees("учитель ушёл вниз: ученик", S, 2); await sees("учитель ушёл вниз: запись", REC, 2);
await wheel(T, 2200, 0); await draw(T, 4); await sees("ушёл вправо: ученик", S, 4); await sees("ушёл вправо: запись", REC, 4);
await shot(T, "follow"); await shot(S, "follow"); await shot(REC, "follow");
check("в кадре записи нет кнопок доски", !(await REC.eval(`[...document.querySelectorAll('.excalidraw button, .excalidraw .zoom-actions')].some(e => e.getBoundingClientRect().width > 0)`)));
await rejoin(S); await ready(S); await sees("ученик вошёл позже — сразу у учителя", S, 4);
check("пока следует — кнопки нет", !(await pill(S)));

await wheel(S, 0, -2500); await sleep(400);
check("отошёл сам — есть «Вернуться к учителю»", await pill(S)); await shot(S, "away");
await draw(T, 1, 0.75); check("отошёл сам — учитель рисует, доска ученика стоит", (await lines(S)) === 0, await seen(S));
await S.click(byText("button", "Вернуться к учителю")); await sees("вернулся к учителю", S, 5); check("кнопка ушла", !(await pill(S)));

await api(TE, "PATCH", `/lessons/${LID}/participants/${await partId("Ученик")}/permissions`, { canDraw: true }); 
const can = await waitFor(() => S.eval(`!!document.querySelector('.excalidraw [data-testid="toolbar-freedraw"]')`), 5000);
check("ученику разрешили рисовать", can.ok);
await sleep(500);
await draw(S, 1, 0.1); const mine = await lines(S);
await wheel(T, 0, 1500); await sleep(500);
check("ученик пишет, учитель листает — доска под учеником стоит", (await lines(S)) === mine && (await pill(S)), { mine, got: await lines(S), pill: await pill(S) });
await sleep(8200); await draw(T, 2); await sees("ученик закончил, учитель пишет — ученик снова с ним", S, 2);

await T.click(byLabel("Добавить лист")); await sleep(1200); await draw(T, 2); await wheel(T, 0, 4000); await draw(T, 3); await sees("новый лист: ученик", S, 3); await sees("новый лист: запись", REC, 3);

const b1 = await box(T); await T.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 600, deviceScaleFactor: 1, mobile: false }); await sleep(600);
await sees("учитель сменил размер окна: запись видит всё", REC, await lines(T));
await T.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(400);

await S.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(900);
await sees("телефон вертикально", S, 3); await shot(S, "phone-v");
await S.send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 2, mobile: true }); await sleep(900);
await sees("телефон горизонтально", S, 3); await shot(S, "phone-h");
await S.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(500);

await stage("people"); await sleep(900); await stage("board"); await ready(T); await ready(S); await sees("доска скрыта и снова открыта: ученик", S, 3); await sees("доска скрыта и снова открыта: запись", REC, 3);
await T.goto("about:blank"); await sleep(1500); await sees("учитель вышел: запись не прыгает", REC, 3); await sees("учитель вышел: ученик не прыгает", S, 3);
await REC.reload(); await ready(REC); await sleep(1200); await sees("запись без учителя показывает все записи, а не белый лист", REC, 5);
await stage("people");
await finish();
