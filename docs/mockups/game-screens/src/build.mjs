// node build.mjs <папка icons из lucide-react> — собирает один самодостаточный ../index.html
import fs from "node:fs";
const here = new URL(".", import.meta.url).pathname, [lucide] = process.argv.slice(2);
const names = ["gamepad-2","users","message-square","clipboard-list","ellipsis","settings","link-2","hand","mic","video","monitor-up","pencil","log-out","gift","eye","eye-off","lightbulb","chevron-down","check","x","pause","play","skip-forward","wifi-off","rotate-ccw"];
const ICONS = {};
for (const n of names) {
  let src = fs.readFileSync(`${lucide}/${n}.mjs`, "utf8");
  const re = src.match(/export \{ default[^}]*\} from '\.\/([^']+)'/); if (re) src = fs.readFileSync(`${lucide}/${re[1]}`, "utf8");
  const arr = eval(src.match(/const __iconNode = (\[[\s\S]*?\]);/)[1]);
  ICONS[n] = arr.map(([tag, a]) => `<${tag} ${Object.entries(a).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
}
const fonts = here + "../../../../apps/web/public/fonts/Manrope/";
const face = ["cyrillic", "latin"].map((s) => `@font-face{font-family:"Manrope Variable";font-weight:200 800;src:url(data:font/woff2;base64,${fs.readFileSync(fonts + `manrope-${s}-wght-normal.woff2`).toString("base64")}) format("woff2");unicode-range:${s === "cyrillic" ? "U+0400-045F,U+2116" : "U+0000-00FF,U+2000-206F,U+2212"}}`).join("");
const intro = "data:text/html;base64," + fs.readFileSync(here + "../../game-instruction/index.html").toString("base64");
fs.writeFileSync(here + "../index.html", `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Матис: Угадай! — макет экранов</title><style>${face}${fs.readFileSync(here + "style.css", "utf8")}</style></head>
<body><nav id="bar"></nav><main id="view"><div id="app"></div></main>
<script>const ICONS=${JSON.stringify(ICONS)},INTRO="${intro}";
${fs.readFileSync(here + "app.js", "utf8")}</script></body></html>`);
