// Ученик открыл урок во втором окне: (адрес комнаты: сама ссылка урока во второй вкладке — отдельный участник) первое уступает звук и видео и может забрать их обратно (экран 2026-12-24).
import { openBrowsers, P, secondTab, guestEnter, passDeviceCheck, check, waitFor, finish, shot, byText, inRoom, text, ORIGIN, LID } from "./lib.mjs";
await openBrowsers(["s1"]);
const A = P.s1, TAKEN = "Урок открыт в другом окне";
const has = async (p, ms = 15000) => (await waitFor(async () => (await text(p)).includes(TAKEN), ms, 100)).ok;
check("ученик вошёл", await guestEnter(A, "Соня Белова"));
const B = await secondTab(A, "s1b");
await B.goto(`${ORIGIN}/lessons/${LID}/room`); check("второе окно вошло", (await passDeviceCheck(B)) && (await inRoom(B)));
check("первое окно уступило", await has(A)); await shot(A, "1-taken");
await A.click(byText("button", "Продолжить здесь")); check("первое окно забрало урок", (await waitFor(async () => !(await text(A)).includes(TAKEN), 10000, 100)).ok);
check("второе уступило", await has(B));
await finish();
