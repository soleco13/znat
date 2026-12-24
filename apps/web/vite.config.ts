import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** Куски, без которых урок не работает, — их service worker держит на устройстве. */
const LESSON_ENTRY_MODULES = [
  "src/features/room/RoomPage.tsx",
  "src/features/room/DevicesDialog.tsx",
  "src/features/canvas/Board.tsx",
  "src/features/room/ActivityStage.tsx",
  "src/features/materials/LessonActivityPanel.tsx",
];

/**
 * Куски по требованию: список файлов для `warmChunk` (докачка с повторами
 * перед `import()`) есть, но service worker их заранее не качает. pdf.js —
 * только для PDF-презентаций (`canvas/pdf.ts` грузит его при первом PDF).
 */
const ON_DEMAND_MODULES = ["pdfjs-dist/build/pdf.mjs"];

/**
 * Динамические импорты внутри кусков урока, которые тоже нужны заранее:
 * Excalidraw подгружает сама русскую локаль и полифилл `roundRect`, без
 * повторов — оборвался запрос, и доска у ученика на английском.
 */
const LESSON_DYNAMIC_MODULES = [/\/ru-RU[-.]/, /roundRect/];

/**
 * `sw-assets.json` — список файлов урока (куски из `LESSON_ENTRY_MODULES` со
 * всеми их статическими зависимостями и CSS) для service worker'а
 * (`public/sw.js`): он докачивает их на устройство, пока связь хорошая.
 *
 * `chunks` — те же файлы по отдельности для каждого куска урока: страница
 * скачивает их с повторами до `import()` (`shared/chunk-warmup.ts`).
 */
function lessonAssetsManifest(): Plugin {
  return {
    name: "lesson-assets-manifest",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((item) => item.type === "chunk");
      const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
      const visit = (fileName: string, into: Set<string>) => {
        const chunk = byFile.get(fileName);
        if (!chunk || into.has(`/${fileName}`)) return;
        into.add(`/${fileName}`);
        for (const css of chunk.viteMetadata?.importedCss ?? []) into.add(`/${css}`);
        for (const dep of chunk.imports) visit(dep, into);
      };
      const assets = new Set<string>();
      const perModule: Record<string, string[]> = {};
      for (const chunk of chunks) {
        // По составу, а не по `facadeModuleId`: Rollup может склеить кусок с
        // соседними модулями, и фасада у него не будет (так вышло с доской).
        const lessonModule = LESSON_ENTRY_MODULES.find((m) => chunk.moduleIds.some((id) => id.endsWith(m)));
        const module = lessonModule ?? ON_DEMAND_MODULES.find((m) => chunk.moduleIds.some((id) => id.endsWith(m)));
        if (chunk.isEntry || lessonModule) visit(chunk.fileName, assets);
        if (module) {
          const own = new Set<string>();
          visit(chunk.fileName, own);
          for (const dep of chunk.dynamicImports) {
            const ids = byFile.get(dep)?.moduleIds ?? [];
            if (ids.some((id) => LESSON_DYNAMIC_MODULES.some((re) => re.test(id)))) {
              visit(dep, own);
              visit(dep, assets);
            }
          }
          perModule[module] = [...own].sort();
        }
      }
      this.emitFile({
        type: "asset",
        fileName: "sw-assets.json",
        source: JSON.stringify({ assets: [...assets].sort(), chunks: perModule }),
      });
    },
  };
}

/**
 * Схемы из packages/shared, которые страница не использует, — вон из сборки.
 * Сборщик не знает, что `z.object(…)` ничего не меняет вокруг, и оставлял в
 * приложении все схемы сервера вместе с zod (~30 КБ brotli) — их качал и
 * ученик на входе. Оборачиваем вызов на верхнем уровне файла в «чистую»
 * функцию: не нужна константа — исчезает целиком. Поэтому на верхнем уровне
 * файлов packages/shared не должно быть вызовов с побочными действиями.
 */
function pureSharedSchemas(): Plugin {
  const shared = fileURLToPath(new URL("../../packages/shared/src/", import.meta.url));
  return {
    name: "pure-shared-schemas",
    apply: "build",
    enforce: "post",
    transform(code, id) {
      if (!id.startsWith(shared)) return null;
      type Range = { start: number; end: number };
      const usesZod = (node: object) => /\bz\./.test(code.slice((node as Range).start, (node as Range).end));
      const calls = this.parse(code).body.flatMap((node) => {
        const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
        if (declaration?.type !== "VariableDeclaration") return [];
        return declaration.declarations.flatMap(({ init }) =>
          // Вызовы и заготовки полей (`const slots = { a: z.number() }`).
          init && (/^(Call|New)Expression$/.test(init.type) || (init.type === "ObjectExpression" && usesZod(init)))
            ? [init as unknown as Range]
            : [],
        );
      });
      let next = code;
      for (const { start, end } of calls.reverse()) {
        next = `${next.slice(0, start)}/* @__PURE__ */ (() => (${next.slice(start, end)}))()${next.slice(end)}`;
      }
      return { code: next, map: null };
    },
  };
}

/**
 * Библиотеки — тремя отдельными файлами. Они не меняются от выкладки к
 * выкладке, поэтому после обновления сайта заново качается только наш код, а
 * кабинет открывается несколькими запросами вместо полусотни мелких.
 * `vendor` нужен всем, в том числе ученику на входе; `style` (сборка классов) —
 * каждой странице, кроме входа ученика; `ui` (окна, списки, подсказки) —
 * кабинетам и уроку.
 */
const VENDOR = /node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|zustand|clsx|cookie|set-cookie-parser|use-sync-external-store)\//;
const STYLE = /node_modules\/(tailwind-merge|class-variance-authority|@radix-ui\/react-(slot|compose-refs))\//;
const UI = /node_modules\/(@radix-ui\/(primitive|number|react-(dialog|alert-dialog|dropdown-menu|menu|select|tooltip|popper|arrow|portal|presence|primitive|collection|direction|dismissable-layer|focus-guards|focus-scope|id|roving-focus|visually-hidden|context|use-[a-z-]+))|@floating-ui|react-remove-scroll|react-remove-scroll-bar|react-style-singleton|use-callback-ref|use-sidecar|aria-hidden|get-nonce|tslib)\//;
type ImportersOf = (id: string) => readonly string[];

/**
 * Нужен ли модуль нашему коду напрямую, а не только через Excalidraw: тот
 * тянет свои старые копии Radix, и им место рядом с доской, не в кабинете.
 */
function usedByApp(id: string, importersOf: ImportersOf, seen = new Set<string>()): boolean {
  if (seen.has(id) || id.includes("/@excalidraw/")) return false;
  seen.add(id);
  if (!id.includes("node_modules")) return true;
  return importersOf(id).some((importer) => usedByApp(importer, importersOf, seen));
}

function libraryChunk(id: string, { getModuleInfo }: { getModuleInfo: (id: string) => { importers: readonly string[] } | null }) {
  const path = id.slice(id.lastIndexOf("node_modules/"));
  if (VENDOR.test(path)) return "vendor";
  const name = STYLE.test(path) ? "style" : UI.test(path) ? "ui" : undefined;
  return name && usedByApp(id, (m) => getModuleInfo(m)?.importers ?? []) ? name : undefined;
}

/** Кусок модуля шумоподавления: ~80 КБ в brotli. */
const RNNOISE_PART_BYTES = 128 * 1024;

/**
 * Worker RNNoise (4,8 МБ, 3,1 МБ в brotli) — на мелкие куски: урок тихо качает
 * их по одному на хорошей связи (`features/room/rnnoise-loader.ts`) и собирает
 * обратно. Список — `chunks.rnnoise` в `sw-assets.json`. Целый файл из сборки
 * убираем: его никто не запрашивает. Должен стоять до `brotliAssets`.
 */
function rnnoiseParts(): Plugin {
  return {
    name: "rnnoise-parts",
    apply: "build",
    writeBundle(options) {
      const dir = options.dir!;
      const assets = join(dir, "assets");
      const names = readdirSync(assets).filter((name) => /^rnnoise-worker-.+\.js$/.test(name));
      if (names.length !== 1) this.error(`rnnoise-parts: ожидался один файл Worker, найдено ${names.length}`);
      const source = readFileSync(join(assets, names[0]!));
      const files: string[] = [];
      for (let at = 0; at < source.length; at += RNNOISE_PART_BYTES) {
        const name = names[0]!.replace(/\.js$/, `.p${String(files.length).padStart(2, "0")}.js`);
        writeFileSync(join(assets, name), source.subarray(at, at + RNNOISE_PART_BYTES));
        files.push(`/assets/${name}`);
      }
      rmSync(join(assets, names[0]!));
      const manifestPath = join(dir, "sw-assets.json");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { chunks: Record<string, string[]> };
      manifest.chunks.rnnoise = files;
      writeFileSync(manifestPath, JSON.stringify(manifest));
    },
  };
}

/**
 * Brotli-копии рядом с файлами сборки (`*.br`) — сервер (`@fastify/static`,
 * `preCompressed`) отдаёт их браузерам, которые понимают brotli: на ~20%
 * легче gzip, который Caddy делает на лету. Сжимаем один раз при сборке,
 * на максимальном качестве.
 */
function brotliAssets(): Plugin {
  let outDir = "";
  return {
    name: "brotli-assets",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const file = join(dir, name);
          if (statSync(file).isDirectory()) {
            walk(file);
            continue;
          }
          if (!/\.(js|css|html|json|svg|mjs)$/.test(name) || statSync(file).size < 1024) continue;
          const compressed = brotliCompressSync(readFileSync(file), {
            params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
          });
          writeFileSync(`${file}.br`, compressed);
        }
      };
      walk(outDir);
    },
  };
}

/**
 * Excalidraw 0.18 к каждому шрифту дописывает запасной источник на esm.sh
 * (`ASSETS_FALLBACK_URL`). Шрифты у нас свои (`public/fonts`,
 * `EXCALIDRAW_ASSET_PATH`), CSP чужой адрес всё равно не пустит, но Chrome
 * проверяет CSP для каждого `src` при создании FontFace — ~230 нарушений CSP
 * в консоли на каждое открытие доски (E2E-тест 2026-10-04). Подменяем
 * запасной адрес на свой. Если после обновления Excalidraw замена не
 * найдётся — сборка падает, чтобы чужой CDN не вернулся молча.
 */
function excalidrawNoCdnFallback(): Plugin {
  const FALLBACK = /("ASSETS_FALLBACK_URL",\s*)`https:\/\/esm\.sh\/[\s\S]*?\/dist\/(?:prod|dev)\/`/;
  return {
    name: "excalidraw-no-cdn-fallback",
    apply: "build",
    transform(code, id) {
      if (!id.includes("@excalidraw/excalidraw/dist/") || !code.includes("esm.sh")) return null;
      // База `new URL()` должна быть абсолютной.
      const next = code.replace(FALLBACK, '$1(window.location.origin + "/")');
      if (next === code || next.includes("https://esm.sh/")) {
        this.error(`excalidraw-no-cdn-fallback: адрес esm.sh в ${id} не заменён — проверьте ASSETS_FALLBACK_URL`);
      }
      return { code: next, map: null };
    },
  };
}

export default defineConfig({
  plugins: [react(), pureSharedSchemas(), lessonAssetsManifest(), rnnoiseParts(), brotliAssets(), excalidrawNoCdnFallback()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    proxy: {
      "/api": { target: "http://localhost:3000", changeOrigin: true },
      "/files": { target: "http://localhost:3000", changeOrigin: true },
      "/ws": { target: "ws://localhost:3000", ws: true },
      "/collab": { target: "ws://localhost:3000", ws: true },
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: { output: { manualChunks: libraryChunk } },
    // Карты собираются (для разбора ошибок), но без ссылки в коде: браузер о
    // них не знает, а в образ они кладутся вне раздаваемой папки (Dockerfile).
    // В картах — весь исходник фронтенда с комментариями, наружу им нельзя.
    sourcemap: "hidden",
  },
});
