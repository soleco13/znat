// Тот же экран входа у учителя: без имени и согласия (2026-12-24).
import { openBrowsers, P, login, check, waitFor, finish, shot, byText, byLabel, inRoom, text, ORIGIN, LID } from "./lib.mjs";
await openBrowsers(["teacher"]);
const { teacher: T } = P, ENTER = byText("button", "Войти в урок");
const has = async (p, t, ms = 15000) => (await waitFor(async () => (await text(p)).includes(t), ms, 100)).ok;
check("учитель вошёл в кабинет", await login(T));
await T.goto(`${ORIGIN}/lessons/${LID}/room`); check("экран входа учителя", await has(T, "Войти в урок"));
check("без имени, согласия, «Я учитель» и невидимки", await T.eval("!document.querySelector('.le-name') && !document.querySelector('.le-law') && !/Я учитель|невидимкой/.test(document.body.innerText)")); await shot(T, "1-teacher");
await T.click(ENTER); check("учитель в уроке", (await waitFor(() => inRoom(T), 20000, 100)).ok);
await finish();
