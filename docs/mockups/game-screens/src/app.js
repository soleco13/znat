const q = new URLSearchParams(location.search);
const S = { step: q.get("s") || "launch", role: q.get("r") || "teacher", phone: q.get("d") === "phone", dark: q.get("th") === "dark", n: +(q.get("n") || 4) };
const STEPS = [["launch", "1. Мини-игры"], ["settings", "2. Настройки"], ["loading", "3. Сбор"], ["intro", "4. Инструктаж"], ["choose", "5. Выбор слова"], ["turn", "6. Ход"], ["check", "7. Проверка"], ["solved", "8. Отгадано"], ["results", "9. Итоги"], ["pause", "Пауза"], ["lost", "Обрыв связи"]];
const ROLES = [["teacher", "Учитель"], ["guesser", "Ученик отгадывает"], ["helper", "Ученик подсказывает"]];
const PEOPLE = [["Мария", "#1c4fd7", "Фотосинтез"], ["Иван", "#005f76", "Причастие"], ["Соня", "#3b389e", "Экватор"], ["Саша", "#0689c8", "Дробь"], ["Лев", "#08867f", "Глагол"], ["Аня", "#d45348", "Вулкан"], ["Марк", "#047651", "Атом"], ["Оля", "#de8d18", "Корень"], ["Тимур", "#1c4fd7", "Климат"], ["Ника", "#005f76", "Треугольник"]];
const OPTIONS = ["Круговорот воды", "Фотосинтез", "Причастие", "Экватор", "Дробь"];
const icon = (n, s = 20) => `<svg class="i" width="${s}" height="${s}" viewBox="0 0 24 24">${ICONS[n]}</svg>`;
let uid = 0;
const hole = (id) => `<mask id="${id}" maskUnits="userSpaceOnUse" x="-200" y="-200" width="400" height="400"><rect x="-200" y="-200" width="400" height="400" fill="#fff"/><circle r="72"/><circle cy="-148.5" r="44"/></mask>`;
const logo = (s) => { const id = "l" + uid++; return `<svg width="${s}" height="${s}" viewBox="-163 -163 326 326" style="color:var(--blue)">${hole(id)}<circle r="162.5" fill="currentColor" mask="url(#${id})"/></svg>`; };
const student = () => { const id = "s" + uid++; return `<svg class="mk" viewBox="-165 -324 336 498">${hole(id)}<circle r="162.5" fill="currentColor" mask="url(#${id})"/><g fill="currentColor" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="20" d="M0 -312 150 -264 0 -216 -150 -264Z"/><path stroke-width="14" d="M-88 -250H88V-172.9A194 194 0 0 0 -88 -172.9Z"/><path stroke-width="14" fill="none" d="M150 -264V-192"/><path stroke="none" d="M150 -208c12 14 19 27 19 38a19 19 0 0 1-38 0c0-11 7-24 19-38Z"/></g></svg>`; };
const $ = (h) => { const t = document.createElement("template"); t.innerHTML = h.trim(); return t.content.firstChild; };
const app = document.getElementById("app"), view = document.getElementById("view"), bar = document.getElementById("bar");
const TEACHER = ["Анна Юрьевна", "#de8d18"];
/** Этапы в окне доски (камеры справа) и этапы на обычной сетке камер. */
const IN_WINDOW = ["loading", "intro", "choose", "results"];
const GRID = ["turn", "check", "solved", "pause", "lost"];
let tiles = [], stageEl, chrome, ui, W, H;

/* ── панель макета ── */
function drawBar() {
  const g = (name, key, list) => `<div class="g"><span>${name}</span>${list.map(([v, s]) => `<button data-k="${key}" data-v="${v}" aria-pressed="${String(S[key]) === String(v)}">${s}</button>`).join("")}</div>`;
  bar.innerHTML = g("Экран", "step", STEPS) + g("Кто смотрит", "role", ROLES) + g("Устройство", "phone", [[false, "Компьютер"], [true, "Телефон"]]) + g("Учеников", "n", [[4, "4"], [10, "10"]]) + g("Тема", "dark", [[false, "Светлая"], [true, "Тёмная"]]);
}
bar.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const { k, v } = b.dataset; const val = v === "true" ? true : v === "false" ? false : k === "n" ? +v : v;
  const reset = k === "phone" || k === "n"; S[k] = val; drawBar(); if (reset) mount(); else render();
});
/** Кнопки внутри макета ведут на следующий экран. */
app.addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (!b) return; S.step = b.dataset.go; drawBar(); render(); });

function fit() {
  const s = Math.min((view.clientWidth - 16) / W, (view.clientHeight - 12) / H, q.has("shot") ? 1 : 1.4);
  app.style.transform = `scale(${s}) translate(-50%,-50%)`;
}
function mount() {
  W = S.phone ? 390 : 1280; H = S.phone ? 780 : 800;
  app.style.width = W + "px"; app.style.height = H + "px"; app.innerHTML = "";
  chrome = $(`<div></div>`); stageEl = $(`<div class="clip"></div>`); ui = $(`<div></div>`);
  // плитки живут между экранами — камеры «съезжают», а не перерисовываются
  tiles = [TEACHER, ...PEOPLE.slice(0, S.n)].map(([n, c]) => stageEl.appendChild($(`<div class="tile" style="background:${c};opacity:0;width:190px;height:142px">${n === TEACHER[0] ? teacherMark() : student()}<div class="ring"></div><span class="word"></span><span class="flag"></span><span class="nm"></span></div>`)));
  app.append(chrome, ui, stageEl); fit(); render();
}
const teacherMark = () => { const id = "t" + uid++; return `<svg class="mk" viewBox="-200 -175 400 390">${hole(id)}<circle r="150" fill="currentColor" mask="url(#${id})"/><path fill="currentColor" d="M-196 40h34c14 80 84 140 162 140s148-60 162-140h34v140c-70-14-140-4-196 30-56-34-126-44-196-30Z"/></svg>`; };

/* ── страница урока: те же места, что на настоящей ── */
const rb = (ic, label, cls = "") => `<span class="rbtn white ${label ? "" : "round"} ${cls}">${icon(ic)}${label || ""}</span>`;
function shell(panelOpen) {
  const t = S.role === "teacher", n = S.n + 1, playing = !["launch", "settings"].includes(S.step);
  const head = `<div class="abs white" style="left:14px;top:13px;display:flex;align-items:center;gap:10px;border-radius:16px;padding:6px 14px 6px 8px;height:46px">${logo(30)}<div><div style="font-size:14px;font-weight:700">Биология 7А</div>${S.phone ? "" : `<div style="font-size:12px;color:var(--t2)">${n} участников</div>`}</div></div>`;
  if (S.phone) return head + `<div class="abs" style="left:0;right:0;bottom:12px;display:flex;justify-content:center;gap:10px">${t ? rb("gamepad-2", "") : rb("hand", "")}${rb("mic", "")}${rb("video", "")}<span class="rbtn leave round">${icon("log-out")}</span></div>`;
  const tabs = ["users", "message-square", "clipboard-list", ...(t ? ["gamepad-2"] : []), "ellipsis"];
  return head + (t ? `<div class="abs white rbtn" style="right:62px;top:16px;height:40px;font-size:13.5px">${icon("link-2", 16)}Пригласить</div>` : "") + `<div class="abs white rbtn round" style="right:14px;top:16px;height:40px;width:40px;min-width:40px">${icon("settings", 18)}</div>
  <div class="abs" style="left:16px;bottom:14px;display:flex;gap:7px">${tabs.map((x) => `<span class="rbtn round" ${x === "gamepad-2" ? 'data-go="launch"' : ""} style="position:relative;color:var(--t2);${x === "gamepad-2" && panelOpen ? "background:rgba(16,24,40,.07);color:var(--text)" : ""}${x === "message-square" && !t && playing ? "opacity:.35" : ""}">${icon(x, 22)}${x === "users" ? `<span class="badge">${n}</span>` : ""}</span>`).join("")}</div>
  <div class="abs" style="left:0;right:0;bottom:14px;display:flex;justify-content:center;gap:10px;pointer-events:none">${t ? "" : rb("hand", "")}${rb("mic", "Микрофон")}${rb("video", "Камера")}${t ? rb("monitor-up", "Экран") + rb("pencil", "Доска") : ""}</div>
  <div class="abs" style="right:16px;bottom:14px;display:flex;align-items:center;gap:14px"><span style="font-size:12px;font-weight:600;color:var(--t2)">12:40</span><span class="rbtn leave">${icon("log-out", 18)}Выйти</span></div>`;
}
const settingsBody = () => `
  <div class="how"><div>${icon("gift", 24)}Выбери слово другу</div><div>${icon("eye-off", 24)}Своё не видно</div><div>${icon("lightbulb", 24)}Угадай по подсказкам</div></div>
  <div><div class="lbl">Предмет и класс</div><div class="field">Биология · 7 класс ${icon("chevron-down", 18)}</div></div>
  <div><div class="lbl">Время на выбор, с</div><div class="seg"><button>15</button><button class="on">30</button><button>45</button><button>60</button></div></div>
  <div><div class="lbl">Время на ответ, с</div><div class="seg"><button>30</button><button class="on">45</button><button>60</button><button>90</button></div></div>
  <div><div class="lbl">Подсказки</div><div class="seg"><button class="on">По очереди</button><button>Свободно</button></div></div>
  <div class="row"><b style="font-weight:600">Баллы</b><span class="sw"></span></div>`;
function panelBody() {
  if (S.step === "launch") return `<button class="gcard" data-go="settings"><h3>Угадай!</h3><p>Термины школьной программы · 3–10 учеников · 10 минут</p></button><div class="sub" style="text-align:center">Скоро здесь появятся другие игры</div>`;
  return `<div class="row"><h3 style="font:800 26px var(--head);letter-spacing:-.04em">Угадай!</h3><button data-go="launch" class="sub">Назад</button></div>${settingsBody()}<button class="btn primary" style="flex:none" data-go="loading">Открыть игру</button>`;
}
const panel = () => `<div class="panel abs" style="left:14px;top:78px;bottom:91px;width:330px"><div class="tabs"><span>Участники</span><span>Чат</span><span>Материалы</span><span class="on">Игры</span></div><div class="pbody">${panelBody()}</div></div>`;

/* ── камеры ── */
function grid(count, box, gap, wordH) {
  let best;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const w = Math.min((box.w - gap * (cols - 1)) / cols, ((box.h - gap * (rows - 1)) / rows - wordH) * 4 / 3, 420);
    if (!best || w > best.w) best = { cols, rows, w };
  }
  const { cols, rows, w } = best, h = w * .75 + wordH;
  const y0 = box.y + (box.h - rows * h - gap * (rows - 1)) / 2;
  return Array.from({ length: count }, (_, i) => {
    const r = Math.floor(i / cols), inRow = Math.min(cols, count - r * cols), x0 = box.x + (box.w - inRow * w - gap * (inRow - 1)) / 2;
    return { x: x0 + (i % cols) * (w + gap), y: y0 + r * (h + gap), w };
  });
}
function place(i, r, o = {}) {
  const t = tiles[i];
  if (!r) { t.style.opacity = 0; return; }
  Object.assign(t.style, { width: r.w + "px", height: r.w * .75 + "px", transform: `translate(${r.x}px,${r.y}px)`, opacity: "" });
  t.className = "tile" + (r.w >= 300 ? " lg" : "") + (r.w < 110 ? " xs" : "") + (o.talk ? " talk" : "") + (o.off ? " off" : "");
  const [name] = i ? PEOPLE[i - 1] : TEACHER;
  t.querySelector(".nm").textContent = name + (o.self ? " (вы)" : i ? "" : r.w > 220 ? " · учитель" : "");
  const flag = t.querySelector(".flag"); flag.innerHTML = o.flag || "";
  const wd = t.querySelector(".word"), text = o.word || "";
  wd.className = "word" + (text === "???" ? " q" : "") + (o.done ? " done" : "");
  wd.innerHTML = text ? (o.done ? icon("check", 16) : "") + `<span>${text}</span>` : "";
  wd.style.opacity = text ? 1 : 0;
  // рамка со словом растёт вместе с плиткой и всегда влезает по ширине
  const fs = Math.max(9, Math.min(r.w * .085, 30, (r.w - 24) / (Math.max(5, text.length) * .66)));
  wd.style.fontSize = fs + "px"; wd.style.height = fs * 1.9 + "px"; wd.style.top = Math.max(4, Math.min(12, r.w * .035)) + "px";
}
const timer = (left, total) => `<div class="timer white" data-t="${left}" data-total="${total}"><svg width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="14" style="stroke:var(--line)"/><circle cx="17" cy="17" r="14" style="stroke:var(--blue)" stroke-dasharray="88" stroke-dashoffset="${88 * (1 - left / total)}"/></svg><span>${left}</span></div>`;
setInterval(() => app.querySelectorAll(".timer[data-t]").forEach((d) => {
  if (q.has("shot") || S.step === "pause") return;
  let v = +d.dataset.t - 1; if (v < 0) v = +d.dataset.total; d.dataset.t = v;
  d.querySelector("span").textContent = v; d.querySelector("circle+circle").style.strokeDashoffset = 88 * (1 - v / d.dataset.total);
}), 1000);
const at = (x, y, w, h, html, cls = "") => `<div class="abs ${cls}" style="left:${x}px;top:${y}px;width:${w}px;${h ? `height:${h}px;` : ""}">${html}</div>`;
const chip = (ic, label, go, cls = "") => `<button class="chip ${cls} ${label ? "" : "only"}" ${go ? `data-go="${go}"` : ""} title="${label || ""}">${ic ? icon(ic, 18) : ""}${label || ""}</button>`;

/** Полоска игры в свободном месте шапки: чей ход, таймер и кнопки. */
function gameBar() {
  const T = S.role === "teacher", st = S.step, P = S.phone;
  const tm = st === "solved" ? "" : timer(31, 45);
  let text = "Отгадывает Мария", btn = "";
  if (st === "turn" || st === "lost") {
    if (T) { text = P ? "Мария" : "Мария · подсказывает Соня"; btn = chip("pause", P ? "" : "Пауза", "pause") + chip("skip-forward", P ? "" : "Пропустить") + chip("x", "", "launch"); }
    else if (S.role === "guesser") { text = "Ваш ход"; btn = chip("", "Я знаю ответ", "check", "primary"); }
    else text = "Ваша очередь подсказывать";
    if (st === "lost") text = "Иван отключился, ждём 12 с";
  }
  if (st === "check") {
    if (T) { text = P ? "Мария" : "Мария отвечает"; btn = chip("x", "Неверно", "turn") + chip("check", "Верно", "solved", "primary"); }
    else text = S.role === "guesser" ? "Скажите ответ вслух" : "Мария отвечает";
  }
  if (st === "solved") { text = "Верно! Фотосинтез"; btn = T ? chip("", "Дальше", "results", "primary") : ""; if (!T) text += " · +1"; }
  if (st === "pause") { text = "Пауза"; btn = T ? chip("play", "Продолжить", "turn", "primary") : ""; }
  return `<div class="gbar white">${tm}<b class="${tm ? "" : "nt"}">${text}</b>${btn}</div>`;
}

/** Содержимое окна доски. */
function windowBody(w, h) {
  const T = S.role === "teacher", P = S.phone, st = S.step, all = PEOPLE.slice(0, S.n);
  const tools = (btns) => `<div class="tools white">${btns}</div>`;
  const close = T ? chip("x", "", "launch") : "";
  if (st === "intro") return `<iframe title="Инструктаж" width="${w}" height="${h}" allow="autoplay" src="${q.has("shot") ? "" : INTRO}"></iframe>${q.has("shot") ? `<div class="center"><span class="sub">Здесь идёт анимация с диктором</span></div>` : ""}${T ? tools(chip("skip-forward", "Пропустить для всех", "choose") + close) : ""}`;
  if (st === "loading") return `${T ? tools(close) : ""}<div class="center">${logo(72)}<h1 class="t">Собираемся</h1><div class="sub">Готовы ${S.n - 1} из ${S.n}</div><div class="progress"><i style="width:${(100 * (S.n - 1)) / S.n}%"></i></div>${T ? `<button class="btn primary big" data-go="intro">Начать</button>` : ""}</div>`;
  if (st === "choose") {
    if (T) return `${tools(chip("pause", "Пауза") + close)}<div class="center"><h1 class="t">Выбирают слова</h1>${timer(18, 30)}<div class="who">${all.map(([n, c], i) => `<span class="${i % 3 ? "ok" : ""}"><i class="dot" style="background:${c}">${n[0]}</i>${n}${i % 3 ? icon("check", 16) : ""}</span>`).join("")}</div><button class="btn" data-go="turn">Не ждать остальных</button></div>`;
    const me = S.role === "guesser" ? 0 : 2, to = (me + 1) % S.n, gen = ["Марии", "Ивана", "Сони", "Саши"][to] || all[to][0];
    return `<div class="center"><h1 class="t">Слово для ${gen}</h1>${timer(18, 30)}<div class="cards">${OPTIONS.map((o) => `<button class="card" data-go="turn">${o}</button>`).join("")}</div></div>`;
  }
  const pts = [2, 1, 3, 1, 0, 1, 2, 0, 1, 1];
  const rows = all.map((_, i) => i).sort((a, b) => pts[b] - pts[a]).map((i) => `<div class="pair"><span class="dot" style="background:${all[i][1]}">${all[i][0][0]}</span><b>${all[i][0]}</b><i>${all[i][2]}</i><span class="pts">${pts[i]}</span></div>`).join("");
  return `${T ? tools(close) : ""}<div class="center"><h1 class="t">Все отгадали!</h1><div class="res ${S.n > 6 ? "many" : ""}">${rows}</div>${T ? `<div style="display:flex;gap:10px"><button class="btn" data-go="choose">${icon("rotate-ccw", 18)}Ещё раз</button><button class="btn primary" data-go="launch">${P ? "К уроку" : "Вернуться к уроку"}</button></div>` : ""}</div>`;
}

function render() {
  uid = 100; app.classList.toggle("dark", S.dark); app.classList.toggle("ph", S.phone);
  const T = S.role === "teacher", P = S.phone, step = S.step;
  const setup = step === "launch" || step === "settings", panelOpen = !P && T && setup;
  const me = T ? 0 : S.role === "guesser" ? 1 : 3;
  chrome.innerHTML = shell(panelOpen) + (panelOpen ? panel() : "");
  const count = S.n + 1;
  let h = "";
  if (IN_WINDOW.includes(step)) {
    // окно доски и колонка камер справа (на телефоне — лентой снизу), как при доске
    const win = P ? { x: 8, y: 66, w: 374, h: 556 } : { x: 14, y: 78, w: 1050, h: 632 };
    h = at(win.x, win.y, win.w, win.h, windowBody(win.w, win.h), "stage white");
    tiles.forEach((_, i) => {
      if (P) place(i, i < 4 ? { x: 8 + i * 94.5, y: 630, w: 90.5 } : null, { self: i === me });
      else place(i, { x: 1076, y: 78 + i * 151, w: 190 }, { self: i === me }); // колонка прокручивается, как при доске
    });
  } else {
    // обычная сетка камер урока
    let top = 78;
    if (GRID.includes(step)) { h = P ? at(8, 66, 374, 0, gameBar(), "gwrap") : at(240, 13, 800, 0, gameBar(), "gwrap"); if (P) top = 128; }
    const box = P ? { x: 8, y: setup ? 66 : top, w: 374, h: 708 - (setup ? 66 : top) } : panelOpen ? { x: 357, y: 78, w: 909, h: 632 } : { x: 14, y: 78, w: 1252, h: 632 };
    const g = grid(count, box, P ? 8 : 10, 0);
    tiles.forEach((_, i) => {
      if (setup) return place(i, g[i], { self: i === me });
      const solved = step === "solved" && i === 1;
      // учителю слово не назначают; ученик не видит только своё
      const word = !i ? "" : S.role === "guesser" && i === 1 && !solved ? "???" : PEOPLE[i - 1][2];
      place(i, g[i], {
        word, done: solved, self: i === me,
        talk: (step === "turn" && i === 3) || ((step === "check" || solved) && i === 1),
        off: step === "lost" && i === 2,
        flag: step === "lost" && i === 2 ? icon("wifi-off", 14) : "",
      });
    });
    if (P && T && setup) h = `<div class="sheet"><div class="grab"></div>${panelBody()}</div>`;
  }
  stageEl.style.clipPath = !P && IN_WINDOW.includes(step) ? "inset(0 0 90px 0)" : "none";
  ui.innerHTML = h; ui.className = h.includes("sheet") ? "over" : "";
}
drawBar(); mount(); addEventListener("resize", fit);
