// Собрано docs/mockups/game-instruction/src/build-product.mjs — править там.
const RENDER = new URLSearchParams(location.search).has("render");
const stage = document.getElementById("stage");
let W, H, V, X; // V — вертикальный экран, X — левое поле
let t = 0, E;
const clamp = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, p) => a + (b - a) * p;
// кривые движения новых кабинетов Матиса: мягкий выход и плавная перестройка
function bez(x1, y1, x2, y2) { const f = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3; return (x) => { if (x <= 0) return 0; if (x >= 1) return 1; let lo = 0, hi = 1; for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; f(x1, x2, m) < x ? (lo = m) : (hi = m); } return f(y1, y2, lo); }; }
const out = bez(.2, .8, .2, 1), move = bez(.7, 0, .2, 1);
const T = (o) => { for (let i = 1; i < MAP.length; i++) { const [a, x] = MAP[i - 1], [b, y] = MAP[i]; if (o <= b) return b === a ? y : lerp(x, y, (o - a) / (b - a)); } return MAP.at(-1)[1]; };
const P = (at, d = .5) => clamp((t - T(at)) / d);
const O = (at, d, delay = 0) => out(clamp((t - T(at) - delay) / d));
const gone = (b, d = .26) => (b < 99 ? clamp((t - T(b) + d) / d) : 0);
const icon = (n, s, sw) => `<svg class="i" width="${s}" height="${s}" viewBox="0 0 24 24"${sw ? ` style="stroke-width:${sw}"` : ""}>${ICONS[n].replace(/<(\w+) /g, '<$1 pathLength="1" ')}</svg>`;
/** Значок прорисовывается линией. */
const draw = (node, p) => { const s = node.querySelector("svg.i"); s.style.setProperty("--d", 1 - p); s.style.opacity = p > .01 ? 1 : 0; };
let uid = 0;
const hole = (id) => `<mask id="${id}" maskUnits="userSpaceOnUse" x="-200" y="-200" width="400" height="400"><rect x="-200" y="-200" width="400" height="400" fill="#fff"/><circle r="72"/><circle cy="-148.5" r="44"/></mask>`;
const logo = (s) => { const id = "l" + uid++; return `<svg width="${s}" height="${s}" viewBox="-163 -163 326 326" style="display:block;color:#1d4ed8">${hole(id)}<circle r="162.5" fill="currentColor" mask="url(#${id})"/></svg>`; };
// знак ученика — как на плитке без камеры (shared/ui/role-mark.tsx)
const student = () => { const id = "s" + uid++; return `<svg class="mk" viewBox="-165 -324 336 498">${hole(id)}<circle r="162.5" fill="currentColor" mask="url(#${id})"/><g fill="currentColor" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="20" d="M0 -312 150 -264 0 -216 -150 -264Z"/><path stroke-width="14" d="M-88 -250H88V-172.9A194 194 0 0 0 -88 -172.9Z"/><path stroke-width="14" fill="none" d="M150 -264V-192"/><path stroke="none" d="M150 -208c12 14 19 27 19 38a19 19 0 0 1-38 0c0-11 7-24 19-38Z"/></g></svg>`; };
function el(cls, w, h, html = "", z = 1) { const e = document.createElement("div"); e.className = "a " + cls; Object.assign(e.style, { width: w + "px", height: h + "px", zIndex: z }); e.innerHTML = html; stage.appendChild(e); return e; }
/** Левый верхний угол элемента. */
function put(e, x, y, o = 1, s = 1) { e.style.opacity = o; e.style.visibility = o > .001 ? "visible" : "hidden"; e.style.transform = `translate(${x}px,${y}px) scale(${s})`; }
const size = (e, w, h) => { e.style.width = w + "px"; e.style.height = h + "px"; };

const NAMES = ["Мария", "Иван", "Соня", "Саша"], WORDS = ["Фотосинтез", "Причастие", "Экватор", "Дробь"];
const TINT = ["#1c4fd7", "#005f76", "#3b389e", "#0689c8"]; // цвета участников из index.css
const OPTIONS = ["Круговорот воды", "Фотосинтез", "Причастие", "Экватор", "Дробь"];
const HEADS = [[2.96, "Выбор слова"], [7.52, "Своё — секрет"], [12.56, "Камеры"], [16.4, "Карточки"], [18.8, "Все видят"], [21.25, "Кроме тебя"], [24.56, "Помогаем"], [30.28, "Подсказки"], [36.36, "Слово — нельзя"], [39.4, "Вместе"], [42.96, "Отгадать все"], [45.24, ""]];

// Объёмный знак — шейдер с главной страницы (landing/src/mark3d/renderer.ts), сборка берёт его оттуда.
// Здесь только часы: поза и «перетекание» вырезов считаются от секунды ролика.
function mark3d(px) {
  const cv = document.createElement("canvas"), dpr = RENDER ? devicePixelRatio : Math.min(devicePixelRatio || 1, 1.5);
  cv.width = cv.height = Math.round(px * dpr); cv.style.cssText = `width:${px}px;height:${px}px;display:block`;
  // в уроке на слабом устройстве без видеокарты остаётся плоский знак
  const gl = cv.getContext("webgl", { preserveDrawingBuffer: true, antialias: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: !RENDER });
  if (!gl) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null; gl.attachShader(prog, sh); }
  gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null; gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, "aPos"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, cv.width, cv.height);
  const U = Object.fromEntries(["uRes", "uRot", "uHoles", "uSpin"].map((n) => [n, gl.getUniformLocation(prog, n)]));
  const R = 162.5, BIG = { y: 0, r: 72 / R }, SMALL = { y: (R - 14) / R, r: 44 / R };
  const draw = (ax, ay, u) => {
    const f = u < .5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2, g = f * f * (3 - 2 * f);
    const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay);
    gl.uniform2f(U.uRes, cv.width, cv.height);
    gl.uniformMatrix3fv(U.uRot, false, new Float32Array([cy, sy * sx, sy * cx, 0, cx, -sx, -sy, cy * sx, cy * cx]));
    gl.uniform4f(U.uHoles, BIG.y - SMALL.y * f, BIG.r + (SMALL.r - BIG.r) * g, SMALL.y * (1 - f), SMALL.r + (BIG.r - SMALL.r) * g ** 1.4);
    gl.uniform1f(U.uSpin, f * Math.PI);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return { cv, draw };
}
/** Знак с тенью, как на главной; если объёмный не запустился — плоский. */
function heroMark(px, z) {
  const d = el("", px, px, `<div style="position:absolute;left:14%;right:14%;bottom:-4%;height:9%;background:radial-gradient(closest-side,rgba(16,24,40,.16),transparent)"></div>`, z);
  const m = mark3d(px);
  if (m) d.appendChild(m.cv); else d.insertAdjacentHTML("beforeend", `<div style="position:absolute;inset:9%">${logo(px * .82)}</div>`);
  d.mark = m; return d;
}

function build() {
  stage.innerHTML = ""; uid = 0;
  const e = (E = {});
  e.head = HEADS.map(([at, s]) => ({ at, d: el("mask", W - X, V ? 90 : 104, `<h1 style="font-size:${V ? 62 : 76}px">${s}</h1>`, 7) }));
  // заставка: имя игры и большой знак, как на главной странице
  e.brand = el("", 240, 52, `<div style="display:flex;align-items:center;gap:14px;font-weight:800;font-size:34px;letter-spacing:-.04em">${logo(44)}Матис</div>`);
  e.title = el("mask", V ? 640 : 700, V ? 170 : 210, `<h1 style="font-size:${V ? 140 : 180}px">Угадай!</h1>`, 3);
  e.sign = heroMark(500, 2);
  // участники: плитка урока без искажений + отдельная подпись со словом под ней
  e.cards = NAMES.map((n, i) => el("tile", 400, 300, `${student()}<div class="talk"></div><span class="nm"></span>${i ? '<span class="more">' + icon("ellipsis", 14, 2.4) + "</span>" : ""}`, 3));
  e.cards.forEach((c, i) => (c.style.background = TINT[i]));
  e.words = NAMES.map(() => el("word", 260, 56, "<span></span><span></span>", 3));
  e.cams = NAMES.map(() => el("ico center", 40, 40, icon("video", 32), 5));
  e.eyes = [1, 2, 3].map(() => el("ico center", 40, 40, icon("eye", 32), 5));
  [...e.cams, ...e.eyes].forEach((d) => (d.style.color = "#fff"));
  // выбор слова
  e.list = el("block", V ? 624 : 640, V ? 470 : 432, "", 4);
  e.pill = el("", 100, 100, `<div style="width:100%;height:100%;border-radius:99px;background:#1d4ed8"></div>`, 5);
  e.opts = OPTIONS.map((w) => el("opt", 100, 72, w, 6));
  e.tap = el("", 56, 56, `<div style="width:100%;height:100%;border-radius:50%;border:3px solid #101828"></div>`, 8);
  e.send = NAMES.map(() => el("send center", 74, 46, icon("arrow-right", 26, 2.4), 6));
  e.lock = el("ico center", 56, 56, icon("lock", 44), 8);
  // подсказки
  e.hints = ["leaf", "sun", "droplet"].map((n) => el("block center ico", 84, 84, icon(n, 44), 7));
  e.bulb = el("ico center", 90, 90, icon("lightbulb", 84, 1.5), 8);
  // четыре способа — одним белым блоком, как список уроков в кабинете
  e.ways = el("block", V ? 624 : 1120, V ? 560 : 432, "", 3);
  e.rows = [["message-circle", "Объясни", 30.63], ["image", "Пример", 31.35], ["circle-help", "Спроси", 32.68], ["link-2", "Ассоциация", 34.44]].map(([n, s, at]) => ({ at, d: el("row", V ? 592 : 1088, V ? 124 : 96, `<div class="dot center">${icon(n, 34, 2)}</div>${s}`, 4) }));
  // нельзя
  e.word = el("block center", V ? 624 : 1120, V ? 320 : 330, `<div style="font-size:${V ? 90 : 150}px;font-weight:800;letter-spacing:-.05em">Фотосинтез</div>`, 3);
  e.strike = el("", V ? 540 : 860, V ? 14 : 20, `<div style="width:100%;height:100%;border-radius:99px;background:#1d4ed8;transform-origin:0 50%"></div>`, 4);
  e.mute = el("send center", 116, 116, icon("mic-off", 54, 2), 5); e.mute.style.borderRadius = "50%";
  // счёт и финал
  e.num = el("num", 260, V ? 90 : 100, `<span class="roll" style="color:#1d4ed8">${[0, 1, 2, 3, 4].map((n) => `<span>${n}</span>`).join("")}</span><span style="color:#8792a5">/4</span>`, 7); e.num.style.fontSize = (V ? 76 : 88) + "px";
  e.ready = el("mask", W - X, V ? 170 : 220, `<h1 style="font-size:${V ? 138 : 190}px">Готовы?</h1>`, 9);
  e.go = el("mask", V ? 640 : 700, V ? 170 : 200, `<h1 style="font-size:${V ? 112 : 138}px">Начинаем!</h1>`, 11);
  e.goIc = el("center", 104, 104, `<div class="center" style="width:104px;height:104px;border-radius:50%;background:#1d4ed8;color:#fff">${icon("arrow-right", 50, 2.2)}</div>`, 11);
  e.line = el("line", W, 6, "<i></i>", 12);
}

/** Где стоят четыре карточки: [время, [x, y, ширина, высота, видимость] × 4]. */
function keys() {
  // ширина задаётся, высота всегда 3/4 — как TILE_ASPECT на уроке
  const C = [0, 1, 2, 3], tile = (x, y, w, o = 1) => [x, y, w, w * .75, o];
  const row = V ? C.map((i) => tile(X + (i % 2) * 324, 210 + Math.floor(i / 2) * 340, 300)) : C.map((i) => tile(X + i * 286, 250, 262));
  const fade = row.map(([x, y, w, h]) => [x, y + 30, w, h, 0]);
  const only = (box) => C.map((i) => (i ? fade[i] : box));
  const pick = only(V ? tile(140, 190, 440) : tile(X, 214, 440));
  const big = only(V ? tile(X, 260, 624) : tile((W - 500) / 2, 190, 500));
  const me = [V ? tile(X, 200, 624) : tile(X, 210, 480), ...[1, 2, 3].map((i) => (V ? tile(X + (i - 1) * 212, 860, 200) : tile(X + 500 + (i - 1) * 210, 300, 198)))];
  return [[0, fade], [3.0, row], [3.62, pick], [5.95, row], [7.52, big], [12.56, row], [21.25, me], [30.28, fade], [39.4, row], [45.0, fade]];
}
function cardBox(i) {
  const K = keys(); let k = 0; while (k + 1 < K.length && t >= T(K[k + 1][0])) k++;
  const b = K[k][1][i]; if (!k) return b;
  const a = K[k - 1][1][i], p = move(clamp((t - T(K[k][0]) - i * .06) / .95));
  // появляющаяся и уходящая карточка не летит через экран
  const from = a[4] ? a : [b[0], b[1] + 40, b[2], b[3], 0], to = b[4] ? b : [a[0], a[1] + 30, a[2], a[3], 0];
  const v = from.map((x, j) => lerp(x, to[j], p));
  if (!a[4] && b[4]) v[4] = clamp(p * 1.6); if (a[4] && !b[4]) v[4] = 1 - clamp(p * 2.4);
  return v;
}

/** Слово на карточке меняется прокруткой вверх. steps: [время, текст]. */
function wordAt(steps) {
  let k = 0; while (k + 1 < steps.length && t >= T(steps[k + 1][0])) k++;
  return { prev: k ? steps[k - 1][1] : "", cur: steps[k][1], p: k ? O(steps[k][0], .45) : 1 };
}

function frame(time) {
  t = time; const e = E;
  e.head.forEach((h, i) => {
    const next = e.head[i + 1]?.at ?? 99, p = O(h.at, .7), g = move(gone(next, .3));
    put(h.d, X, V ? 64 : 76, t >= T(h.at) && g < 1 ? 1 : 0);
    h.d.firstChild.style.transform = `translateY(${(1 - p) * 105 - g * 105}%)`;
  });
  // заставка
  const g1 = move(gone(3.0, .5));
  put(e.brand, X, (V ? 150 : 190) - g1 * 60, O(.05, .6) * (1 - g1));
  put(e.title, X - 6, V ? 230 : 262, t < T(3.0) ? 1 : 0);
  e.title.firstChild.style.transform = `translateY(${(1 - O(1.55, .7)) * 105 - g1 * 105}%)`;
  // карточки
  const B = NAMES.map((_, i) => cardBox(i));
  e.cards.forEach((c, i) => {
    const [x, y, w, h, o] = B[i];
    size(c, w, h); put(c, x, y, o);
    const lg = w >= 400; c.classList.toggle("lg", lg); c.style.borderRadius = lg ? "16px" : "12px";
    // знак: не выше диска 168/112 и не выше 90 % поля плитки
    c.querySelector(".mk").style.height = Math.min(((lg ? 168 : 112) * 498) / 325, .9 * (h - (lg ? 72 : 64))) + "px";
    const nm = c.querySelector(".nm"), self = i === 0 && t >= T(21.25) && t < T(39.4); // «(вы)» — пока смотрим глазами отгадывающего
    const label = NAMES[i] + (self ? " (вы)" : ""); if (nm.textContent !== label) nm.textContent = label;
    // обводка — как у говорящего на уроке
    c.querySelector(".talk").style.opacity = i === 0 ? clamp(O(21.25, .5) - gone(39.4, .4)) : 0;
    const steps = i === 0 ? [[0, ""], [5.35, WORDS[0]], [10.6, "???"], [12.56, ""], [16.5, WORDS[0]], [21.45, "???"], [41.0, WORDS[0]]]
      : [[0, ""], [16.5 + i * .3, WORDS[i]], [39.4, "???"], [[0, 41.9, 42.96, 44.25][i], WORDS[i]]];
    const s = wordAt(steps), done = t >= T([41.0, 41.9, 42.96, 44.25][i]);
    const wd = e.words[i], wh = Math.max(44, Math.min(64, w * .2));
    size(wd, w, wh); wd.style.fontSize = wh * .46 + "px";
    put(wd, x, y + h + 12, s.cur || s.prev ? o * (s.prev ? 1 : s.p) : 0);
    const q = s.cur === "???"; wd.style.background = q ? "#1d4ed8" : "#fff"; wd.style.color = q ? "#fff" : "#101828";
    const [a, b] = wd.children, key = s.prev + "|" + s.cur + done;
    if (wd._k !== key) { wd._k = key; a.textContent = s.prev; b.innerHTML = (done ? icon("check", wh * .42, 3) : "") + s.cur; }
    a.style.transform = `translateY(${-s.p * 110}%)`; b.style.transform = `translateY(${(1 - s.p) * 110}%)`;
    const cam = e.cams[i]; put(cam, x + w - 52, y + 12, o * (t < T(18.8) ? 1 : 1 - gone(19.0))); draw(cam, O(14.8, .9, i * .14) * (1 - gone(18.8, .3)));
  });
  e.eyes.forEach((d, j) => { const i = j + 1, [x, y, w, , o] = B[i]; put(d, x + w - 52, y + 12, o); draw(d, O(19.43, .9, j * .16) * (1 - gone(24.56, .3))); });
  // выбор слова: список, синяя «таблетка» переезжает на выбранное и улетает в карточку
  const lx = V ? X : X + 480, ly = V ? 610 : 214, lw = V ? 624 : 640, rh = V ? 88 : 80, lg = move(gone(5.95, .4));
  put(e.list, lx, ly + (1 - O(3.75, .7)) * 60, t > T(3.75) ? O(3.75, .4) * (1 - lg) : 0);
  const fly = move(P(5.0, .6));
  e.opts.forEach((o, i) => { const p = O(3.85, .6, i * .07), sel = i === 1 && t > T(4.55); size(o, lw - 32, 72); put(o, lx + 16, ly + 16 + i * rh + (1 - p) * 34, i === 1 && fly > 0 ? 0 : p * (1 - lg)); o.style.color = sel ? "#fff" : "#101828"; });
  {
    const [cx, cy, cw, ch] = B[0];
    size(e.pill, lerp(lw - 32, cw, fly), 72);
    const py = ly + 16 + rh;
    put(e.pill, lerp(lx + 16, cx, fly), lerp(py, cy + ch + 12, fly), t > T(4.55) && t < T(5.62) ? 1 - gone(5.62, .15) : 0);
    if (fly === 0) e.pill.firstChild.style.transform = `scale(${lerp(.9, 1, O(4.55, .4))})`; else e.pill.firstChild.style.transform = "";
    // выбранное слово едет вместе с таблеткой
    if (fly > 0 && t < T(5.62)) { put(e.opts[1], lerp(lx + 16, cx + (cw - 260) / 2, fly), lerp(ly + 16 + rh, cy + ch + 12, fly), 1 - gone(5.62, .15)); e.opts[1].style.color = "#fff"; size(e.opts[1], 260, 72); e.opts[1].style.zIndex = 6; }
    const tp = P(4.5, .8); put(e.tap, lx + lw * .62, ly + 24 + rh, Math.sin(Math.PI * tp), .5 + tp * .9);
  }
  // стрелки: каждый передаёт слово следующему
  e.send.forEach((d, i) => {
    const a = B[i], b = B[(i + 1) % 4], p = move(P(6.3 + i * .09, .95));
    const ax = a[0] + a[2] / 2 - 37, ay = a[1] + a[3] + (V ? -36 : 92), bx = b[0] + b[2] / 2 - 37, by = b[1] + b[3] + (V ? -36 : 92);
    put(d, lerp(ax, bx, p), lerp(ay, by, p) + Math.sin(Math.PI * p) * (i === 3 ? 110 : 14), O(6.2, .3, i * .09) * (1 - gone(7.52, .3)));
    d.firstChild.style.transform = `rotate(${V ? Math.atan2(by - ay, bx - ax) * 180 / Math.PI : i === 3 ? 180 : 0}deg)`;
  });
  { const [x, y, w, h] = B[0]; put(e.lock, x + w - 76, y + 20, t > T(11.0) && t < T(12.56) ? 1 - gone(12.56) : 0); e.lock.style.color = "#fff"; draw(e.lock, O(11.0, .8)); }
  // подсказки улетают от друзей в синюю карточку
  e.hints.forEach((d, j) => {
    // подсказка «всплывает» над тем, кто её говорит
    const [fx, fy, fw] = B[j + 1], at = [26.1, 26.8, 27.5][j];
    put(d, fx + fw / 2 - 42, fy - 100 + (1 - O(at, .7)) * 34, O(at, .35) * (1 - gone(30.28, .3)));
    draw(d, O(at, .9));
  });
  { const [x, y, w, h] = B[0]; put(e.bulb, x + w - 108, y + 14, 1 - gone(30.28, .3)); e.bulb.style.color = "#fff"; draw(e.bulb, O(28.52, .9)); }
  // способы
  const wy = V ? 210 : 214, wg = move(gone(36.36, .35));
  put(e.ways, X, wy + (1 - O(30.35, .8)) * 70, t > T(30.35) ? O(30.35, .4) * (1 - wg) : 0);
  e.rows.forEach((r, i) => {
    const p = O(r.at, .65), now = t >= T(r.at) && t < T(e.rows[i + 1]?.at ?? 36.36);
    put(r.d, X + 16, wy + 16 + i * (V ? 134 : 101) + (1 - p) * 40, p * (1 - wg));
    r.d.style.background = now ? "#1d4ed8" : "#fff"; r.d.style.color = now ? "#fff" : "#101828";
    const dot = r.d.firstChild; dot.style.background = now ? "#fff" : "#f0f2f5"; dot.style.color = "#101828"; draw(r.d, O(r.at, .9));
  });
  // слово произносить нельзя
  const ky = V ? 300 : 232, l8 = O(36.4, .7) * (1 - gone(39.4, .3)), sh = Math.sin((t - T(38.6)) * 38) * 12 * (t > T(38.6) ? 1 - P(38.6, .45) : 0);
  put(e.word, X + sh, ky + (1 - O(36.4, .8)) * 70, t > T(36.4) ? l8 : 0);
  const st = move(P(38.55, .4)); e.word.firstChild.style.color = st > .5 ? "#c3cbd7" : "#101828";
  put(e.strike, (W - (V ? 540 : 860)) / 2 + sh, ky + (V ? 160 : 168), st > 0 ? l8 : 0); e.strike.firstChild.style.transform = `scaleX(${st})`;
  put(e.mute, W / 2 - 58, ky + (V ? 320 : 330) - 58, t > T(37.6) ? l8 : 0, lerp(.6, 1, O(37.6, .6))); draw(e.mute, O(37.6, .9));
  // счёт «0/4 … 4/4»
  put(e.num, W - X - 260, V ? 76 : 82, t > T(39.5) ? O(39.5, .5) * (1 - gone(45.24, .3)) : 0);
  e.num.firstChild.style.transform = "none";
  const n = [41.0, 41.9, 42.96, 44.25].reduce((s, a) => s + O(a, .55), 0);
  for (const s of e.num.firstChild.children) s.style.transform = `translateY(${-n * 100}%)`;
  // готовы — начинаем
  const swap = move(P(47.45, .55)), ty = V ? 250 : H / 2 - 110;
  put(e.ready, X - 8, ty, t > T(45.3) && swap < 1 ? 1 : 0);
  e.ready.firstChild.style.transform = `translateY(${(1 - O(45.55, .6)) * 105 - swap * 105}%)`;
  put(e.go, X - 6, ty, t > T(47.45) ? 1 : 0); e.go.firstChild.style.transform = `translateY(${(1 - swap) * 105}%)`;
  put(e.goIc, X, ty + (V ? 190 : 220), O(47.9, .4), lerp(.7, 1, O(47.9, .7))); draw(e.goIc, O(48.0, .8));
  // объёмный знак: на заставке и в финале
  {
    const first = t < T(20), at = first ? 0 : T(45.2);
    const p = out(clamp((t - at) / 1.5)), leave = first ? g1 : 0;
    const s = 500, show = first ? p * (1 - leave) : out(clamp((t - at) / .7));
    put(e.sign, V ? (W - s) / 2 : W - s - 20, (V ? 540 : 100) + (1 - p) * 70 - leave * 40, show, lerp(.86, 1, p) - leave * .18);
    // «перетекание» вырезов: на заставке — пока звучит название, в финале — на «Начинаем!»
    const u = first ? clamp((t - .75) / 2) : clamp((t - T(47.45)) / 1.7);
    if (show > .001) e.sign.mark?.draw(-.16 + Math.sin(t * 1.3) * .03, .36 - (1 - p) * 1.5 + Math.sin(t * .9) * .05, u);
  }
  // тонкая полоска: сколько осталось
  put(e.line, 0, H - 6, 1 - swap); e.line.firstChild.style.transform = `scaleX(${clamp(t / T(48.9))})`;
}

function fit() {
  const v = innerWidth / innerHeight < .9;
  if (v !== V || !E) { V = v; W = V ? 720 : 1280; H = V ? 1180 : 720; X = V ? 48 : 80; stage.style.width = W + "px"; stage.style.height = H + "px"; stage.classList.toggle("v", V); build(); }
  stage.style.transform = `scale(${Math.min(innerWidth / W, innerHeight / H)}) translate(-50%,-50%)`;
  frame(t);
}
addEventListener("resize", fit); fit();
window.seek = frame;
window.DURATION = T(48.92) + 1.6;
// Проигрывание в уроке: ?at=<сколько секунд уже прошло>. Часы — общие для всех,
// голос подстраивается под них; если браузер не дал звук, анимация идёт без него.
const offset = Number(new URLSearchParams(location.search).get("at")) || 0;
const started = performance.now() - offset * 1000;
const audio = new Audio("voice.mp3"), sound = document.getElementById("sound");
function playVoice() {
  const now = (performance.now() - started) / 1000;
  if (audio.duration && now >= audio.duration) return;
  audio.currentTime = now;
  audio.play().then(() => (sound.hidden = true), () => (sound.hidden = false));
}
audio.addEventListener("loadedmetadata", playVoice, { once: true });
sound.onclick = playVoice;
(function tick() {
  const now = (performance.now() - started) / 1000;
  frame(Math.min(now, DURATION));
  if (now < DURATION) requestAnimationFrame(tick);
})();
