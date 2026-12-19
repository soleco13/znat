// Группа с камерами (урок 2026-12-17): учитель, s1 — испытуемый, s2, один
// синтетический ученик (run-group.sh). COND: сеть s1 — clean | narrow | burst. CPU режет run-group.sh.
import fs from "node:fs";
import { resetLesson, openBrowsers, P, teacherJoin, guestEnter, check, finish, sleep, mark, ctl, clearNet, teacherApi, shot, LID } from "./lib.mjs";
const SAMPLE = fs.readFileSync("/w/sample-g.js", "utf8");
const SECS = Number(process.env.SECS || 150), NET = process.env.NETC || "clean";
const BASE = { down: 10000, up: 5000, lat: 40, jit: 4, loss: 0.3 };
const NETS = { clean: BASE, narrow: { ...BASE, down: Number(process.env.DOWN || 600) }, burst: { ...BASE, slot: process.env.SLOT || "distribution pareto 60ms 90ms" } };
await openBrowsers(["teacher", "s1", "s2"]);
const { teacher: T, s1: S, s2: S2 } = P;
// NOVB=s2 — контроль: запас видео у этого ученика не действует (старое поведение).
if (process.env.NOVB) await P[process.env.NOVB].send("Page.addScriptToEvaluateOnNewDocument", { source: "Object.defineProperty(RTCRtpReceiver.prototype,'jitterBufferTarget',{configurable:true,get(){return null},set(){}})" });
check("teacher joins", await teacherJoin(T, { cam: true, mic: true }));
await resetLesson(T);
await teacherApi(T, "PATCH", `/lessons/${LID}/mode`, { mode: "discussion" });
const [a, b] = await Promise.all([guestEnter(S, "Елена-стенд", { cam: true, mic: true }), guestEnter(S2, "Ученик", { cam: true, mic: true })]);
check("s1 joins", a); check("s2 joins", b);
fs.writeFileSync("/w/ctl/start-gen", "1");
await sleep(20000);
const r = await ctl({ cmd: "custom", who: "s1", ...NETS[NET] });
if (process.env.BOTH) await ctl({ cmd: "custom", who: "s2", ...NETS[NET] });
mark(`сеть s1: ${NET}`, r.s1);
fs.writeFileSync("/w/ctl/start-shape", "1");
await sleep(15000);
const out = fs.createWriteStream(`${process.env.OUT}/samples.jsonl`);
// HINT_s1/HINT_s2 — запас видеобуфера, мс (RTCRtpReceiver.jitterBufferTarget), сравнение внутри одного прогона.
const hint = async () => { for (const [p, ms] of [[S, process.env.HINT_s1], [S2, process.env.HINT_s2]]) if (Number(ms)) {
  const n = await p.eval(`(() => { let n = 0; for (const pc of window.__pcs || []) if (pc.connectionState !== "closed") for (const r of pc.getReceivers()) if (r.track?.kind === "video" && r.track.readyState === "live") { r.jitterBufferTarget = ${Number(ms)}; n += r.jitterBufferTarget === ${Number(ms)} ? 1 : 0; } return n; })()`).catch((e) => String(e));
  if (!p.__h) { p.__h = 1; mark(`запас ${ms} мс ${p.name}: дорожек ${n}`); } } };
await hint(); await sleep(5000);
const end = Date.now() + SECS * 1000;
while (Date.now() < end) {
  await Promise.all([["a", T], ["b", S], ["c", S2]].map(async ([who, p]) => {
    try { out.write(JSON.stringify({ who, ...JSON.parse(await p.eval(SAMPLE, 15000)) }) + "\n"); } catch {}
  }));
  await hint(); await sleep(3000);
}
await shot(S, "end");
out.end();
await clearNet("s1"); if (process.env.BOTH) await clearNet("s2");
await teacherApi(T, "PATCH", `/lessons/${LID}/mode`, { mode: "lecture" });
await finish();
