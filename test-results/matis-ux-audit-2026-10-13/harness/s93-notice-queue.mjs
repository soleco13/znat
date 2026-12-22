// Важность уведомлений и значки состояний (2026-12-22): невидимка, показ экрана, запись, руки, вход, связь, телефон.
import { resetLesson, openBrowsers, P, teacherJoin, guestEnter, login, check, finish, sleep, waitFor, ORIGIN, JOIN, LID, inRoom, teacherApi, mark, byText, sendChat, press, shot, cut, log } from "./lib.mjs";
await openBrowsers(["teacher", "s1", "s2"]);
const T = P.teacher, S = P.s1, A = P.s2;
await T.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const W = window.WebSocket; window.__ws = []; window.WebSocket = class extends W { constructor(...a) { super(...a); window.__ws.push(this); } }; })()` });
const card = (p) => p.eval(`document.querySelector('[data-notice]')?.innerText.replace(/\\s+/g,' ').trim() ?? null`);
const badges = (p) => p.eval(`[...document.querySelectorAll('[data-notice-badge]')].filter(b => b.getBoundingClientRect().width > 0).map(b => b.getAttribute('aria-label'))`);
const isCard = (p, t, ms = 15000) => waitFor(async () => ((await card(p)) || "").includes(t), ms, 150);
const noCard = (p, ms = 15000) => waitFor(async () => (await card(p)) === null, ms, 150);
const badge = (p, t) => p.click(`[...document.querySelectorAll('[data-notice-badge]')].find(b => b.getBoundingClientRect().width > 0 && b.getAttribute('aria-label').startsWith(${JSON.stringify(t)}))`);
const act = (p, t) => p.click(`[...document.querySelectorAll('[data-notice] button')].find(b => b.innerText.trim() === ${JSON.stringify(t)})`);
const away = (p) => p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 640, y: 500 });
const stageClick = async (p) => { for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: 640, y: 690, button: "left", clickCount: 1 }); await sleep(500); };

check("teacher joins", await teacherJoin(T)); await resetLesson(T);
mark("невидимка");
await login(A, "admin@school.dev"); await A.goto(`${ORIGIN}/lessons/${LID}/room`);
const ghost = `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Войти невидимкой'))`;
await waitFor(() => A.eval(`!!${ghost}`), 40000); await A.click(ghost); await waitFor(() => inRoom(A), 30000); await away(A);
check("invisible card shown", (await isCard(A, "невидимо")).ok); await shot(A, "ghost-card");
const f = await noCard(A, 9000); check("folds by itself in ~5 s", f.ok && f.ms > 2500, f.ms);
check("badge stays", (await badges(A)).includes("Вы в уроке невидимо"), await badges(A)); await sleep(600); await shot(A, "ghost-badge");
await badge(A, "Вы в уроке"); check("badge opens card", (await isCard(A, "невидимо", 3000)).ok);
await sleep(7000); check("opened by hand does not hide", ((await card(A)) || "").includes("невидимо"));
await stageClick(A); check("click outside folds", (await card(A)) === null);
await sleep(20000); check("does not pop up again", (await card(A)) === null, await card(A));

mark("руки, чат, ошибка");
check("student joins", await guestEnter(S, "Анна Котова")); await sleep(5000); await away(T);
await press(S, "Поднять руку"); check("hand card", (await isCard(T, "Анна Котова")).ok);
await sendChat(S, "Можно ещё раз?"); await sleep(800);
check("chat waits", ((await card(T)) || "").includes("руку"), await card(T)); await shot(T, "hand");
check("then chat, hand in badge", (await isCard(T, "Можно ещё раз", 10000)).ok && (await badges(T)).some((b) => b.startsWith("Поднимает руку")), await badges(T));
await noCard(T, 9000); await sleep(300);
const muteOk = await teacherApi(T, "POST", `/lessons/${LID}/mute-all`); log({ kind: "info", text: "mute", extra: muteOk });
await badge(T, "Поднимает"); await sleep(500); log({ kind: "info", text: "hand card", extra: await card(T) });
await act(T, ((await card(T)) || "").includes("Дать слово") ? "Дать слово" : "Опустить руку");
check("answered: card and badge gone", (await waitFor(async () => (await card(T)) === null && !(await badges(T)).some((b) => b.includes("руку")), 6000)).ok, [await card(T), await badges(T)]);

mark("показ экрана");
await press(T, "Демонстрация"); await away(T);
check("share card", (await isCard(T, "Вы показываете экран", 20000)).ok);
check("share folds", (await noCard(T, 9000)).ok && (await badges(T)).includes("Вы показываете экран"), await badges(T)); await sleep(500); await shot(T, "share-badge");

mark("просят войти");
await teacherApi(T, "PATCH", `/lessons/${LID}/entry`, { locked: true }); await sleep(800);
const g = P.s2; await g.send("Network.clearBrowserCookies"); await g.send("Page.navigate", { url: "about:blank" }); await sleep(500);
await g.goto(`${ORIGIN}${JOIN}`); const inp = `document.querySelector('input[placeholder="Имя и фамилия"]')`;
await waitFor(() => g.eval(`!!${inp}`), 30000); await g.click(inp); await g.type("Олег Синицын");
await g.click(`document.querySelector('[role=checkbox]')`); await sleep(300); await g.click("document.querySelector('button[type=submit]')");
await waitFor(() => g.eval(`!!${byText("button", "Присоединиться")}`), 20000); await sleep(1200); await g.click(byText("button", "Присоединиться"));
check("knock card", (await isCard(T, "Олег Синицын", 20000)).ok); await shot(T, "knock");
const kf = await noCard(T, 16000); check("knock folds after ~12 s", kf.ok && kf.ms > 8000, kf.ms);
await sleep(9000); check("polling does not reopen", (await card(T)) === null && (await badges(T)).includes("Просит войти"), await badges(T));
await badge(T, "Просит войти"); await sleep(400); await act(T, "Впустить");
check("admitted, badge gone", (await waitFor(async () => !(await badges(T)).includes("Просит войти") && (await card(T)) === null, 8000)).ok, await badges(T));
check("guest in room", (await waitFor(() => inRoom(g), 20000)).ok);
await teacherApi(T, "PATCH", `/lessons/${LID}/entry`, { locked: false });
await badge(T, "Вы показываете"); await sleep(400); await act(T, "Остановить");
check("share stopped from badge", (await waitFor(async () => (await badges(T)).length === 0 && (await card(T)) === null, 10000)).ok, await badges(T));

mark("запись");
// Сервер записи на стенде выключен — подаём то же сообщение канала урока, что шлёт сервер.
const recMsg = (on) => T.eval(`window.__ws.filter(w => w.readyState === 1 && w.url.includes('/ws?')).forEach(w => w.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'recording_status', active: ${on} }) })))`);
await recMsg(true); check("recording card", (await isCard(T, "Идёт запись урока", 4000)).ok);
check("recording folds", (await noCard(T, 9000)).ok && (await badges(T)).includes("Идёт запись урока"), await badges(T));
await recMsg(false); await sleep(500); check("recording badge gone", (await badges(T)).length === 0, await badges(T));

mark("телефон");
await press(S, "Чат"); await sleep(600);
await S.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(800);
await T.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(800);
await S.click(`document.querySelector('button[aria-label="Другие кнопки урока"]')`); await sleep(500);
await S.click(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.innerText.includes('Поднять руку'))`);
check("phone: hand card", (await isCard(T, "Анна Котова")).ok); await sleep(500); await shot(T, "phone-card");
await noCard(T, 11000); await sleep(500); await shot(T, "phone-badge");
check("phone: badge, no overflow", (await badges(T)).length === 1 && (await T.eval("document.documentElement.scrollWidth <= innerWidth")), await badges(T));
await T.send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: true }); await sleep(1200); await shot(T, "land-badge");
await badge(T, "Поднимает"); await sleep(600); await shot(T, "land-card");
check("landscape: card opens and fits", await T.eval(`(() => { const r = document.querySelector('[data-notice]')?.getBoundingClientRect(); return !!r && r.right <= innerWidth && r.bottom <= innerHeight && r.left >= 0; })()`));
await T.click(`document.querySelector('[data-notice] button[aria-label="Свернуть уведомление"]')`); await sleep(400);

mark("обрыв связи");
await S.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await cut("s1", true); await away(S);
check("lost card", (await isCard(S, "Связь прервалась", 120000)).ok);
check("lost folds to badge", (await noCard(S, 13000)).ok && (await badges(S)).includes("Связь прервалась"), await badges(S)); await sleep(500); await shot(S, "lost-badge");
await cut("s1", false);
check("badge gone after restore", (await waitFor(async () => !(await badges(S)).includes("Связь прервалась"), 60000)).ok);
await finish();
