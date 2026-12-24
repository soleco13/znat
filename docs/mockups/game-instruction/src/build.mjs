// node build.mjs <node_modules с lucide-react> <envelope.json> — собирает один самодостаточный ../index.html
import fs from "node:fs";
const here = new URL(".", import.meta.url).pathname, [lucide] = process.argv.slice(2);
const read = (f) => fs.readFileSync(here + f, "utf8");
const names = ["video","eye","lock","arrow-right","leaf","sun","droplet","lightbulb","message-circle","image","circle-help","link-2","mic-off","check","ellipsis"];
const ICONS = {};
for (const n of names) {
  let src = fs.readFileSync(`${lucide}/${n}.mjs`, "utf8");
  const re = src.match(/export \{ default[^}]*\} from '\.\/([^']+)'/); if (re) src = fs.readFileSync(`${lucide}/${re[1]}`, "utf8");
  const arr = eval(src.match(/const __iconNode = (\[[\s\S]*?\]);/)[1]);
  ICONS[n] = arr.map(([tag, a]) => `<${tag} ${Object.entries(a).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
}
const mark = fs.readFileSync(here + "../../../../landing/src/mark3d/renderer.ts", "utf8");
const [VERT, FRAG] = ["VERT", "FRAG"].map((n) => mark.match(new RegExp(`const ${n} = \\x60([\\s\\S]*?)\\x60;`))[1]);
const fonts = here + "../../../../apps/web/public/fonts/Manrope/";
const face = ["cyrillic", "latin"].map((s) => `@font-face{font-family:"Manrope Variable";font-weight:200 800;src:url(data:font/woff2;base64,${fs.readFileSync(fonts + `manrope-${s}-wght-normal.woff2`).toString("base64")}) format("woff2");unicode-range:${s === "cyrillic" ? "U+0400-045F,U+2116" : "U+0000-00FF,U+2000-206F,U+2212"}}`).join("");
const audio = "data:audio/mpeg;base64," + fs.readFileSync(here + "voice.mp3").toString("base64");
fs.writeFileSync(here + "../index.html", `<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Матис: Угадай! — инструктаж</title><style>${face}${read("style.css")}</style></head>
<body><main id="stage" aria-label="Инструктаж игры"></main><button id="play" hidden><span>Смотреть со звуком</span></button>
<script>const MAP=${read("map.json")},ICONS=${JSON.stringify(ICONS)},VERT=${JSON.stringify(VERT)},FRAG=${JSON.stringify(FRAG)},VOICE="${audio}";
${read("app.js")}</script></body></html>`);
