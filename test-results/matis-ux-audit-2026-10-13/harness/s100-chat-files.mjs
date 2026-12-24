// Фото и PDF в чате урока (2026-12-24). Файлы — s100-files.json (фото, PDF на 3 страницы, проверочная строка антивирусов, битые).
import fs from "node:fs";
import { openBrowsers, P, teacherJoin, guestEnter, check, waitFor, finish, sleep, shot, LID, ORIGIN, sql, byText, byLabel } from "./lib.mjs";
const F = JSON.parse(fs.readFileSync("/w/s100-files.json", "utf8"));
// Доступ к базе из проверок — только чтение: сообщения прошлых прогонов убирают на стенде руками, до запуска.
const before = (await sql(`select count(*) from chat_messages where lesson_id='${LID}' and file_id is not null`))[0];
if (before !== "0") { console.log(`CHECK_FAIL в уроке остались файлы прошлого прогона: ${before}`); process.exit(1); }
await openBrowsers(["teacher", "s1", "s2"]);
const T = P.teacher, S = P.s1, X = P.s2;
const errors = []; for (const p of [T, S]) p.eval("window.__errs=[];addEventListener('error',e=>__errs.push(e.message))").catch(() => {});
const joined = await Promise.all([teacherJoin(T), guestEnter(S, "Ученик")]); check("вошли", joined.every(Boolean));
const openChat = async (p) => { if (!(await p.eval("!!document.querySelector('form input[aria-label=\"Сообщение классу\"]')"))) await p.click(byLabel("Чат")); await waitFor(() => p.eval("!!document.querySelector('form input[aria-label=\"Сообщение классу\"]')"), 5000, 100); };
await openChat(T); await openChat(S);
const clip = byLabel("Прикрепить фото или PDF");
/** Выбор файла через настоящий <input type=file>. */
const choose = (p, items) => p.eval(`(async () => { const dt = new DataTransfer(); for (const [name, type, b64] of ${JSON.stringify(items)}) dt.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name, { type })); const i = document.querySelector('input[type=file]'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const big = (p, name) => p.eval(`(async () => { const c = document.createElement('canvas'); c.width = 3200; c.height = 2400; const g = c.getContext('2d'); g.fillStyle='#fff'; g.fillRect(0,0,3200,2400); for (let i=0;i<9000;i++){ g.fillStyle='hsl('+(i*37%360)+' 60% 50%)'; g.fillRect(Math.random()*3200,Math.random()*2400,60,24);} const b = await new Promise(r=>c.toBlob(r,'image/png')); const dt=new DataTransfer(); dt.items.add(new File([b], ${JSON.stringify(name)}, {type:'image/png'})); const i=document.querySelector('input[type=file]'); i.files=dt.files; i.dispatchEvent(new Event('change',{bubbles:true})); return b.size; })()`);
const field = "document.querySelector('form input:not([type=file])')";
const say = async (p, t) => { await p.click(field); await p.type(t); await sleep(80); await p.click(byLabel("Отправить")); };
const has = (p, t) => p.eval(`document.body.innerText.includes(${JSON.stringify(t)})`);
const see = async (name, p, t, ms = 8000) => { const r = await waitFor(() => has(p, t), ms, 60); return check(name, r.ok, { ms: r.ms }); };
const photos = (p) => p.eval("[...document.querySelectorAll('button[aria-label^=\"Открыть фото\"] img')].filter(i => i.naturalWidth > 0).length");
const net = (p, up, offline = false) => p.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: up });
const uploading = `document.querySelector('button[aria-label^="Отменить отправку"]')`;
const gone = (p) => waitFor(async () => !(await p.eval(`!!${uploading}`)), 30000, 80);

// 1. фото с подписью на медленной отдаче; текст обгоняет
await net(T, 150 * 1024);
await big(T, "Тетрадь.png"); await sleep(200); check("лоток: фото над полем, поле — подпись", await T.eval("document.querySelector('form input:not([type=file])').placeholder === 'Добавить подпись'")); await shot(T, "1-tray");
await say(T, "Решение на доске"); const u = await waitFor(() => T.eval("/\\d,\\d из \\d,\\d МБ/.test(document.body.innerText)"), 8000, 50); check("видно, сколько ушло", u.ok); await shot(T, "2-upload");
await say(T, "Пока грузится, решайте номер 215"); await see("текст дошёл, не дожидаясь фото", S, "решайте номер 215", 3000);
check("фото ещё в пути", await T.eval(`!!${uploading}`) && (await photos(S)) === 0);
// чат закрыт — загрузка идёт
await T.click(byLabel("Чат")); await net(T, -1);
const g1 = await waitFor(async () => (await photos(S)) === 1, 30000, 80); check("фото дошло при закрытом чате учителя", g1.ok, { ms: g1.ms }); await see("подпись под фото", S, "Решение на доске"); await openChat(T); await sleep(400); await shot(S, "3-got"); await shot(T, "3-sent");

// 2. отмена
await net(T, 100 * 1024); await big(T, "Лишнее.png"); await sleep(150); await T.click(byLabel("Отправить")); await waitFor(() => T.eval(`!!${uploading}`), 5000, 50); await sleep(900); check("крестик нажат", await T.click(uploading)); await sleep(500);
check("после отмены пузыря нет", !(await T.eval(`!!${uploading}`)) && !(await has(T, "Не отправлено"))); await net(T, -1); await sleep(1200); check("отменённое никому не пришло", (await photos(S)) === 1);

// 3. обрыв и повтор
await net(T, -1, true); await choose(T, [["gps.jpg", "image/jpeg", F["gps.jpg"]]]); await sleep(150); await T.click(byLabel("Отправить")); await see("обрыв: «Не отправлено»", T, "Не отправлено"); await shot(T, "4-failed"); await net(T, -1); await sleep(300);
await T.click(byText("button", "Повторить")); const g2 = await waitFor(async () => (await photos(S)) === 2, 15000, 80); check("повтор дошёл", g2.ok, { ms: g2.ms }); await sleep(800); check("и ровно один раз", (await photos(S)) === 2 && (await photos(T)) === 2);
const src = await S.eval(`(async () => { const L = await fetch('/api/v1/lessons/${LID}/chat').then(r=>r.json()); const f = L.items.find(m => m.file && m.file.name==='gps.jpg').file; const b = new Uint8Array(await (await fetch(f.url)).arrayBuffer()); const t = Array.from(b.slice(0,3000), c=>String.fromCharCode(c)).join(''); return { jpg: b[0]===255&&b[1]===216, exif: /Exif|SecretPhone/.test(t), preview: (await fetch(f.previewUrl)).status, w: f.width }; })()`);
check("скрытых данных в фото нет", src.jpg && !src.exif && src.preview === 200, src);

// 4. PDF от ученика
await choose(S, [["Самостоятельная работа.pdf", "application/pdf", F["doc.pdf"]]]); await sleep(200); await shot(S, "5-tray-pdf"); await S.click(byLabel("Отправить")); await see("PDF дошёл учителю", T, "Самостоятельная работа.pdf");
await T.click(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('Самостоятельная работа.pdf'))`);
const pg = await waitFor(async () => (await T.eval("[...document.querySelectorAll('[role=dialog] img')].filter(i=>i.naturalWidth>800).length")) >= 1, 15000, 100); check("страницы PDF видны", pg.ok, { ms: pg.ms }); await sleep(900); await shot(T, "6-pdf");
check("скачать — оригинал", await T.eval(`(async () => { const a = document.querySelector('[role=dialog] a[download]'); const t = await (await fetch(a.href)).text(); return a.download.endsWith('.pdf') && t.startsWith('%PDF'); })()`));
await T.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(300); check("Esc закрывает просмотр", !(await T.eval("!!document.querySelector('[role=dialog] a[download]')")));

// 5. опасное и битое
for (const [file, type, words] of [["eicar.pdf", "application/pdf", "или это не фото и не PDF"], ["html.pdf", "application/pdf", "или это не фото и не PDF"], ["broken.pdf", "application/pdf", "повреждён"], ["eicar.jpg", "image/jpeg", "Антивирус нашёл"]]) {
  await choose(S, [[file, type, F[file]]]); await sleep(120); await S.click(byLabel("Отправить")); await see(`${file} отклонён`, S, words); if (file === "eicar.jpg") await shot(S, "7-virus"); await S.click(byText("button", "Удалить")); await sleep(250);
}
await choose(S, [["Калькулятор.exe", "application/x-msdownload", "TVo="]]); await see("exe не берём", S, "«Калькулятор.exe» не подойдёт");
const api = (p, name, type, b64) => p.eval(`(async () => { const f = new FormData(); f.append('file', new File([Uint8Array.from(atob('${b64}'), c=>c.charCodeAt(0))], '${name}', {type:'${type}'})); return (await fetch('/api/v1/lessons/${LID}/chat-files', {method:'POST', body:f})).status; })()`);
check("мимо интерфейса: svg и html — 400, вирус — 422", (await api(S, "a.svg", "image/svg+xml", btoa("<svg/>"))) === 400 && (await api(S, "a.html", "text/html", btoa("<p>"))) === 400 && (await api(S, "a.png", "image/png", F["eicar.jpg"])) === 422);
await X.goto(`${ORIGIN}/login`); await sleep(1500); check("посторонний — 401", (await api(X, "a.pdf", "application/pdf", F["doc.pdf"])) === 401);
check("у учителя лишнего нет", (await sql(`select count(*) from chat_messages where lesson_id='${LID}' and file_id is not null`))[0] == 3, await sql(`select count(*) from chat_messages where lesson_id='${LID}' and file_id is not null`));

// 6. удалить у всех и вернуть
await S.click(`document.querySelector('button[aria-label^="Открыть фото"]')`); await sleep(500); check("у ученика нет «Удалить у всех»", !(await S.eval(`!!${byLabel("Удалить у всех")}`))); await shot(S, "8-photo"); await S.click(byLabel("Закрыть")); await sleep(300);
await T.click(`document.querySelector('button[aria-label^="Открыть фото"]')`); await sleep(400); await T.click(byLabel("Удалить у всех")); const d = await waitFor(async () => (await photos(S)) === 1, 5000, 80); check("удалено у всех", d.ok); await shot(T, "9-deleted");
await T.click(byText("button", "Вернуть")); const b = await waitFor(async () => (await photos(S)) === 2 && (await photos(T)) === 2, 5000, 80); check("вернулось у всех", b.ok);
check("на своё место", await S.eval("(() => { const t = document.body.innerText; return t.indexOf('Решение на доске') > 0 && t.indexOf('решайте номер 215') < t.indexOf('Самостоятельная работа.pdf'); })()"));

// 7. запрет файлов
await T.click(byLabel("Ещё действия")); await sleep(200); await T.click(byText("button", "Запретить файлы ученикам")); const l = await waitFor(async () => !(await S.eval(`!!${clip}`)), 5000, 80); check("у ученика нет скрепки", l.ok); check("и мимо интерфейса — 403", (await api(S, "a.pdf", "application/pdf", F["doc.pdf"])) === 403);
await say(S, "Писать можно"); await see("писать ученик может", T, "Писать можно"); await T.click(byText("button", "Вернуть")); await waitFor(() => S.eval(`!!${clip}`), 5000, 80);
// 8. телефон, тёмная тема
await S.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(700); await openChat(S).catch(() => {}); await sleep(500); await shot(S, "10-phone"); check("телефон: нет горизонтальной прокрутки", await S.eval("document.documentElement.scrollWidth <= innerWidth"));
await T.eval("document.documentElement.classList.add('dark')"); await sleep(300); await shot(T, "11-dark");
check("ошибок на странице нет", (await T.eval("(window.__errs||[]).length")) === 0 && (await S.eval("(window.__errs||[]).length")) === 0);
await finish();
