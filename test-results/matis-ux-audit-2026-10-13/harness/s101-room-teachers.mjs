// 2026-12-23: одна аудитория — несколько учителей; запись видит только тот, кто её начал (и администратор).
import { openBrowsers, shot, P, login, passDeviceCheck, guestEnter, check, finish, sleep, waitFor, text, inRoom, byText, ORIGIN, LID, JOIN } from "./lib.mjs";
await openBrowsers(["teacher", "s1", "s2"]);
const A = P.teacher, ADM = P.s1, B = P.s2;
const EM = { a: "teacher@school.dev", b: "teacher2@school.dev", c: "teacher3@school.dev", adm: "admin@school.dev" };
const tokens = {};
const api = async (who, method, path, body) => {
  tokens[who] ??= (await (await fetch(`${ORIGIN}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EM[who], password: "password123" }) })).json()).accessToken;
  const r = await fetch(`${ORIGIN}/api/v1${path}`, { method, headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) };
};
const lesson = (await api("adm", "GET", `/lessons/${LID}`)).j; const aId = lesson.teachers[0].id;
if (lesson.teachers.length > 1) await api("adm", "PATCH", `/lessons/${LID}`, { teacherIds: [aId] });
check("до закрепления: чужая аудитория закрыта", (await api("b", "GET", `/lessons/${LID}`)).s === 404 && (await api("b", "GET", `/lessons/${LID}/recordings`)).s === 404 && (await api("b", "POST", `/lessons/${LID}/join`, {})).s === 403 && (await api("b", "GET", `/lessons/${LID}/attendance`)).s === 404);
check("учитель сам себя закрепить не может", (await api("b", "PATCH", `/lessons/${LID}`, { teacherIds: [aId] })).s === 403);

check("входы", (await Promise.all([login(A, EM.a), login(ADM, EM.adm), login(B, EM.b)])).every(Boolean));
// Администратор закрепляет двоих через интерфейс.
await ADM.goto(`${ORIGIN}/lessons`);
const row = `[...document.querySelectorAll('li')].find(l => l.innerText.includes(${JSON.stringify(lesson.title)}))`;
await waitFor(() => ADM.eval(`!!(${row})`), 15000, 200); await ADM.eval(`(${row}).scrollIntoView({block:'center'})`); await sleep(300);
const openForm = async () => {
  await ADM.click(`(${row}).querySelector('[aria-label="Действия с уроком"]')`); await sleep(400);
  await ADM.click(`[...document.querySelectorAll('[role=menuitem]')].find(e => e.innerText.includes('Переименовать'))`);
  await waitFor(() => ADM.eval(`!!document.getElementById('lesson-teachers-value')`), 5000, 100); await sleep(500);
};
const item = (n) => `[...document.querySelectorAll('[role=menuitemcheckbox]')].find(e => e.innerText.includes('${n}'))`;
await openForm(); await shot(ADM, "form");
await ADM.click(`document.getElementById('lesson-teachers-value').closest('button')`); await sleep(400);
await ADM.click(item("Анна Соколова")); await ADM.click(item("Павел Климов")); await sleep(300);
check("меню не закрывается после выбора", await ADM.eval(`document.querySelectorAll('[role=menuitemcheckbox][aria-checked=true]').length === 3`)); await shot(ADM, "picker");
await ADM.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(500);
check("Esc закрыл только меню", await ADM.eval(`!document.querySelector('[role=menuitemcheckbox]') && !!document.getElementById('lesson-title')`)); await shot(ADM, "form-picked");
await ADM.click(byText("button", "Сохранить")); await waitFor(() => ADM.eval(`!document.getElementById('lesson-title')`), 8000, 100); await sleep(500);
check("в списке видны учителя", (await ADM.eval(`(${row}).innerText`)).includes("и ещё 1")); await shot(ADM, "list");
const after = (await api("adm", "GET", `/lessons/${LID}`)).j.teachers; const id = (n) => after.find((t) => t.fullName.startsWith(n))?.id;
check("закреплены трое, основной прежний", after.length === 3 && after[0].id === aId);

// Анна: аудитория в кабинете, вход по ссылке для учеников — сразу учителем.
await B.goto(`${ORIGIN}/lessons`); check("аудитория появилась у Анны", (await waitFor(async () => (await text(B)).includes(lesson.title), 10000, 200)).ok); await sleep(1500); await shot(B, "cabinet");
await A.goto(`${ORIGIN}/lessons/${LID}/room`); await B.goto(`${ORIGIN}${JOIN}`);
check("оба учителя в уроке, имя не спросили", (await Promise.all([passDeviceCheck(A), passDeviceCheck(B)])).every(Boolean) && !(await B.eval(`!!document.querySelector('input[placeholder="Имя и фамилия"]')`)));
await sleep(2500); await shot(B, "room");
check("Анна — учитель, а не внешний участник", (await api("b", "POST", `/lessons/${LID}/mute-all`)).s < 300 && (await api("b", "PATCH", `/lessons/${LID}/entry`, { locked: false })).s < 300);
check("незакреплённому учителю управлять нельзя", (await api("adm", "PATCH", `/lessons/${LID}`, { teacherIds: [aId, id("Анна")] })).s === 200 && (await api("c", "POST", `/lessons/${LID}/mute-all`)).s === 403);

// Записи: у каждого только свои.
const mine = async (w) => (await api(w, "GET", "/recordings")).j.items; const inLesson = async (w) => (await api(w, "GET", `/lessons/${LID}/recordings`)).j.recordings;
const [ma, mb, la, lb, ladm] = await Promise.all([mine("a"), mine("b"), inLesson("a"), inLesson("b"), inLesson("adm")]);
const own = (l) => l.filter((r) => r.lessonId === LID && r.status === "ready").map((r) => r.id);
const sa = new Set([...own(ma), ...own(la)]);
check("в кабинете у Анны ровно её три записи", own(mb).length === 3 && own(lb).length === 3 && mb.every((r) => r.teacherName === "Анна Соколова"), { a: ma.length, b: mb.length });
check("записи учителей не пересекаются", own(mb).every((x) => !sa.has(x)) && ma.every((r) => r.teacherName !== "Анна Соколова"));
check("администратор видит все", [...own(ma), ...own(mb)].every((x) => ladm.some((r) => r.id === x)));
const [foreign] = own(ma);
check("чужую запись по прямому номеру не открыть", (await api("b", "GET", `/admin/recordings/${foreign}`)).s === 403);

// Администратор убирает Анну прямо во время урока.
check("убрали Анну", (await api("adm", "PATCH", `/lessons/${LID}`, { teacherIds: [aId] })).s === 200);
check("у Анны урок закрылся с объяснением", (await waitFor(async () => (await text(B)).includes("больше не закреплена"), 8000, 200)).ok); await shot(B, "removed");
await sleep(1500); check("первый учитель остался в уроке", await inRoom(A));
check("у Анны больше нет доступа", (await api("b", "POST", `/lessons/${LID}/join`, {})).s === 403 && (await api("b", "POST", `/lessons/${LID}/mute-all`)).s === 403 && (await api("b", "GET", `/lessons/${LID}/recordings`)).s === 404);
await B.goto(`${ORIGIN}/recordings`); check("её записи остались в кабинете", (await waitFor(() => B.eval(`document.querySelectorAll('a[href^="/recordings/"]').length === 3`), 10000, 200)).ok); await sleep(500); await shot(B, "recordings");
await B.click(`document.querySelector('a[href^="/recordings/"]')`); check("запись открывается", (await waitFor(async () => (await text(B)).includes("Другие ваши записи"), 8000, 200)).ok); await sleep(500); await shot(B, "recording");
await B.goto(`${ORIGIN}/recordings/${LID}/${foreign}`); check("чужая запись по адресу — не найдена", (await waitFor(async () => (await text(B)).includes("Запись не найдена"), 8000, 200)).ok);
await finish();
