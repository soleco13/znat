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


// Кадры экспериментальной записи: журнал подставлен вместо ответа сервера.
await openBrowsers(["teacher", "s1"]);
const T = P.teacher, R = P.s1;
await api(TE, "GET", "/lessons"); await teacherJoin(T); await stage("people"); await clear(); await stage("board"); await ready(T); await sleep(1000);
const snap = () => onDoc((d) => Buffer.from(Y.encodeStateAsUpdate(d)).toString("base64"));
const b = await box(T); const vp = (y) => ({ scrollX: 0, scrollY: y, zoom: 1, containerWidth: b.w, containerHeight: b.h });
await draw(T, 2); const u1 = await snap(); await wheel(T, 0, 1800); await draw(T, 3); const u2 = await snap();
const t0 = Date.now() - 60000, F = "33333333-3333-4333-8333-333333333333", RID = "11111111-1111-4111-8111-111111111111";
const ev = (seq, dt, kind, x) => ({ seq, tsMs: t0 + dt, kind, payload: null, data: null, ...x });
const run = async (name, withViews) => {
  const events = [ev(1, 0, "lesson_snapshot", { payload: { stage: "board" } }), ev(2, 1, "yjs_snapshot", { data: u1 }), ...(withViews ? [ev(3, 2, "viewport", { payload: { userId: F, viewport: vp(0) } })] : []), ev(4, 20000, "yjs_update", { data: u2 }), ...(withViews ? [ev(5, 20001, "viewport", { payload: { userId: F, viewport: vp(-1800) } })] : [])];
  const body = JSON.stringify({ recordingId: RID, lessonId: LID, followUserId: F, t0Ms: t0, t1Ms: t0 + 40000, events });
  const { identifier } = await R.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes("/replay") ? Promise.resolve(new Response(${JSON.stringify(body)}, { status: 200, headers: { "content-type": "application/json" } })) : f(u, o); })()` });
  await R.goto(`${ORIGIN}/recording-replay?rid=${RID}&token=x`);
  const st = await waitFor(() => R.eval("window.__matisReplay?.state === 'ready' || window.__matisReplay?.state === 'error'"), 25000); check(name + ": страница готова", st.ok && await R.eval("window.__matisReplay.state === 'ready'"), await R.eval("window.__matisReplay?.error"));
  for (const [dt, n] of withViews ? [[5000, 2], [25000, 3]] : [[5000, 2], [25000, 5]]) { await R.eval(`window.__matisReplay.seek(${t0 + dt}).then(() => 1)`); if (!withViews) await sleep(700); const got = await seen(R); check(`${name}: кадр ${dt / 1000} с`, got.lines === n, { want: n, got }); }
  await R.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
};
await run("с видом учителя", true); await run("учителя на доске не было", false);
await stage("people"); await finish();
