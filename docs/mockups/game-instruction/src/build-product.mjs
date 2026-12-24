// node build-product.mjs <папка icons из lucide-react> — собирает инструктаж для урока
// в apps/web/public/games/guess/ (отдельные файлы: CSP урока не пускает встроенные скрипты).
import fs from "node:fs";
const here = new URL(".", import.meta.url).pathname, [lucide] = process.argv.slice(2);
const read = (f) => fs.readFileSync(here + f, "utf8");
const root = here + "../../../../";
const outDir = root + "apps/web/public/games/guess/";
fs.mkdirSync(outDir, { recursive: true });
const names = ["video","eye","lock","arrow-right","leaf","sun","droplet","lightbulb","message-circle","image","circle-help","link-2","mic-off","check","ellipsis"];
const ICONS = {};
for (const n of names) {
  let src = fs.readFileSync(`${lucide}/${n}.mjs`, "utf8");
  const re = src.match(/export \{ default[^}]*\} from '\.\/([^']+)'/); if (re) src = fs.readFileSync(`${lucide}/${re[1]}`, "utf8");
  const arr = eval(src.match(/const __iconNode = (\[[\s\S]*?\]);/)[1]);
  ICONS[n] = arr.map(([tag, a]) => `<${tag} ${Object.entries(a).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
}
const mark = fs.readFileSync(root + "landing/src/mark3d/renderer.ts", "utf8");
const [VERT, FRAG] = ["VERT", "FRAG"].map((n) => mark.match(new RegExp(`const ${n} = \\x60([\\s\\S]*?)\\x60;`))[1]);
const face = ["cyrillic", "latin"].map((s) => `@font-face{font-family:"Manrope Variable";font-weight:200 800;font-display:swap;src:url(/fonts/Manrope/manrope-${s}-wght-normal.woff2) format("woff2");unicode-range:${s === "cyrillic" ? "U+0400-045F,U+2116" : "U+0000-00FF,U+2000-206F,U+2212"}}`).join("\n");

const app = read("app.js");
const cut = (text, from, to) => {
  const a = text.indexOf(from), b = to ? text.indexOf(to) : text.length;
  if (a < 0 || b < 0) throw new Error("не найдено: " + from);
  return text.slice(0, a) + text.slice(b);
};
// «Пропустить» и кнопка запуска в уроке — снаружи кадра.
let body = cut(app, "if (!RENDER) {\n  const audio");
body = body.replace(/\n  e\.skip = el\([^\n]*/, "").replace(/\n  put\(e\.skip[^\n]*/, "");
if (body.includes("e.skip")) throw new Error("осталась кнопка пропуска");

const player = `// Проигрывание в уроке: ?at=<сколько секунд уже прошло>. Часы — общие для всех,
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
`;
fs.writeFileSync(outDir + "intro-data.js", `const MAP=${read("map.json")},ICONS=${JSON.stringify(ICONS)},VERT=${JSON.stringify(VERT)},FRAG=${JSON.stringify(FRAG)};\n`);
fs.writeFileSync(outDir + "intro.js", "// Собрано docs/mockups/game-instruction/src/build-product.mjs — править там.\n" + body + player);
fs.writeFileSync(outDir + "intro.css", face + "\n" + cut(read("style.css"), "#play{") + "#sound{position:fixed;left:16px;bottom:18px;z-index:9;border:0;border-radius:99px;background:#101828;color:#fff;padding:12px 20px;font:800 15px \"Manrope Variable\",sans-serif;cursor:pointer}\n#sound[hidden]{display:none}\n");
fs.writeFileSync(outDir + "intro.html", `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Инструктаж игры «Угадай!»</title><link rel="stylesheet" href="intro.css"></head>
<body><main id="stage" aria-label="Инструктаж игры"></main><button id="sound" type="button" hidden>Включить звук</button>
<script src="intro-data.js"></script><script src="intro.js"></script></body></html>
`);
