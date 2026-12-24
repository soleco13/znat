// Вход ученика «имя и камера на одном экране» и сообщения до и после урока (2026-12-24).
import { openBrowsers, P, teacherJoin, check, waitFor, finish, sleep, shot, byText, byLabel, inRoom, pressed, text, ORIGIN, JOIN, LID, sql } from "./lib.mjs";
await openBrowsers(["teacher", "s1", "s2"]);
const { teacher: T, s1: A, s2: B } = P;
const H1 = (p) => p.eval("document.querySelector('.lesson-entry h1')?.innerText || ''"), NAME = `document.querySelector('.le-name')`, ENTER = byText("button", "Войти в урок");
const has = async (p, t, ms = 12000) => (await waitFor(async () => (await text(p)).includes(t), ms, 100)).ok;
const esc = (p) => p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
const fits = (p) => p.eval("document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1");
check("учитель вошёл", await teacherJoin(T));

await A.goto(`${ORIGIN}${JOIN}`); await has(A, "Войти в урок");
check("имя, камера и вход — на одном экране", await A.eval(`!!${NAME} && !!${byLabel("Камера")} && !!${byLabel("Микрофон")} && !!${byLabel("Устройства")}`));
check("камера ученика сначала выключена, микрофон включён", (await waitFor(async () => (await pressed(A, "Микрофон")) === "true", 8000, 100)).ok && (await pressed(A, "Камера")) === "false");
check("видно, что голос слышен", await has(A, "Вас слышно")); await shot(A, "1-off");
check("значки — как в уроке", await A.eval(`!!document.querySelector('.le-bar .lucide-video-off') && !!document.querySelector('.le-bar .lucide-mic') && !!document.querySelector('.le-bar .lucide-settings')`));
await A.click(byLabel("Камера")); check("камера показывает кадры", (await waitFor(() => A.eval("document.querySelector('.le-cam.on video')?.videoWidth > 0"), 8000, 100)).ok); await sleep(600); await shot(A, "2-on");
await A.click(byLabel("Устройства")); await sleep(500); await shot(A, "3-devices");
check("в окне три списка", (await A.eval("document.querySelectorAll('.le-dlg [role=combobox]').length")) === 3);
await A.click(byText("button", "Проверить звук")); check("звук: видно, что играет", await has(A, "Играет…", 1500)); check("звук: кнопка вернулась", await has(A, "Проверить звук", 4000));
await A.click(byText("button", "Послушать себя")); check("голос: идёт отсчёт", await has(A, "Говорите…", 1500)); check("голос: сразу проигрывается", await has(A, "Слушайте", 5000)); check("голос: кнопка вернулась", await has(A, "Послушать себя", 6000));
await esc(A); await sleep(300); check("Esc закрыл окно", !(await A.eval("!!document.querySelector('.le-dlg')")));

// сбой входа: экран остаётся, камера возвращается, имя не теряется
await A.click(NAME); await A.type("Соня Белова");
await A.send("Network.enable"); await A.send("Network.setBlockedURLs", { urls: ["*/enter"] });
await A.click(ENTER); check("сбой виден на том же экране", await has(A, "Не удалось войти")); await sleep(1500);
check("имя и камера на месте", (await A.eval(`${NAME}.value`)) === "Соня Белова" && (await A.eval("(() => { const v = document.querySelector('.le-cam.on video'); return !!v && v.srcObject.getVideoTracks()[0].readyState === 'live'; })()"))); await shot(A, "4-error");
await A.send("Network.setBlockedURLs", { urls: [] }); await A.click(ENTER);
check("вошёл в урок", (await waitFor(() => inRoom(A), 20000, 100)).ok); check("учитель видит имя", await has(T, "Соня Белова"));
check("камера и микрофон включены и в уроке", (await waitFor(async () => (await pressed(A, "Камера")) === "true" && (await pressed(A, "Микрофон")) === "true", 12000, 200)).ok, { cam: await pressed(A, "Камера"), mic: await pressed(A, "Микрофон") });

// выход и возврат
await A.click(byText("button", "Выйти")); await sleep(700); if (!(await H1(A))) await A.click(`[...document.querySelectorAll('[role=alertdialog] button,[role=dialog] button')].find(b => /Выйти/.test(b.innerText))`);
check("«Вы вышли из урока»", await has(A, "Вы вышли из урока")); await shot(A, "5-left");
await A.click(byText("button", "Вернуться")); await has(A, "Войти в урок"); check("возврат: имя уже подставлено", (await waitFor(async () => (await A.eval(`${NAME}?.value`)) === "Соня Белова", 4000, 100)).ok, await A.eval(`${NAME}?.value`)); await shot(A, "6-back");
await A.click(ENTER); check("вернулся в урок", (await waitFor(() => inRoom(A), 20000, 100)).ok);

// другие экраны
await B.goto(`${ORIGIN}/j/${"0".repeat(64)}`); check("битая ссылка", await has(B, "Ссылка не работает", 20000)); await shot(B, "7-dead");
await B.goto(`${ORIGIN}/lessons/${LID}/room`); check("без входа — «Нужно войти заново»", await has(B, "Нужно войти заново", 20000)); await shot(B, "8-again");
await B.send("Browser.setPermission", { browserContextId: B.ctx, origin: ORIGIN, permission: { name: "camera" }, setting: "denied" }).catch(() => {}); await B.send("Browser.setPermission", { browserContextId: B.ctx, origin: ORIGIN, permission: { name: "microphone" }, setting: "denied" }).catch(() => {});
await B.goto(`${ORIGIN}${JOIN}`); await has(B, "Войти в урок"); const denied = await has(B, "Нет доступа", 5000); await shot(B, "9-denied"); if (denied) check("отказ в доступе объяснён", true); else console.log("отказ в доступе этот браузер не изображает:", (await text(B)).slice(0, 200));
for (const [n, w, h] of [["phone", 390, 844], ["small", 360, 640], ["land", 844, 390]]) { await B.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: true }); await sleep(500); check(`${n}: всё помещается без прокрутки`, await fits(B)); await shot(B, `10-${n}`); }
await B.eval("document.documentElement.classList.add('dark')"); await sleep(300); await shot(B, "11-dark");
await B.click(ENTER); check("без доступа войти можно", (await waitFor(() => inRoom(B), 20000, 100)).ok);
await finish();
