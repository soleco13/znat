import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { PLANS } from "./src/lib/plans";
import { SUPPORT_EMAIL } from "./src/lib/contacts";
import { ARTICLE_META } from "./src/lib/articles";

/**
 * Страницы сайта: адрес на домене → HTML-файл в сборке. Caddy отдаёт их
 * напрямую из dist/ (корневой Caddyfile и Caddyfile.prod, `@landing_pages`,
 * `@landing_page`, `@app_pages`), поэтому новый адрес добавлять и туда.
 */
const PAGES: { path: string; file: string; lastmod?: string }[] = [
  // lastmod — дата последней правки ТЕКСТА страницы; без правок не менять.
  { path: "/", file: "index.html", lastmod: "2026-12-12" },
  { path: "/doska", file: "doska/index.html", lastmod: "2026-12-12" },
  { path: "/pricing", file: "pricing/index.html", lastmod: "2026-12-12" },
  { path: "/contacts", file: "contacts/index.html" },
  ...ARTICLE_META.map((a) => ({ path: a.href, file: `${a.href.slice(1)}/index.html`, lastmod: a.published })),
];

const BASE = "/landing/";

/**
 * Brotli-копии рядом с файлами сборки (`*.br`) — Caddy отдаёт их браузерам с
 * brotli (`file_server { precompressed br }`, корневой Caddyfile): сам Caddy
 * сжимает на лету только gzip/zstd. Тот же приём, что у приложения
 * (`apps/web/vite.config.ts`).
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
          if (!/\.(js|css|html|json|svg|mjs|xml|txt)$/.test(name) || statSync(file).size < 1024) continue;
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
 * В dev страницы открываются по тем же адресам, что на сайте (`/pricing`, а не
 * `/landing/pricing/index.html`), — ссылки в шапке работают без подмены.
 */
function devPages(): Plugin {
  return {
    name: "dev-pages",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = (req.url ?? "").split("?")[0]!.replace(/\/$/, "") || "/";
        const page = PAGES.find((p) => p.path === url);
        if (page) req.url = BASE + page.file;
        next();
      });
    },
  };
}

/**
 * Разметка Schema.org (JSON-LD) — только то, что видно на самой странице:
 * организация и сайт на главной, сервис с открытыми ценами (src/lib/plans.ts,
 * скрытые тарифы не попадают) на главной, «Доске» и «Тарифах», Article у
 * статьи, путь «Главная → страница» везде, кроме главной. Ни рейтингов, ни
 * отзывов, ни адреса — их на сайте нет. FAQPage не ставим: Google убрал этот
 * вид выдачи в мае 2026.
 */
const CRUMBS: Record<string, string> = { "/doska": "Онлайн-доска", "/pricing": "Тарифы", "/contacts": "Контакты" };

function structuredData(site: string, path: string): object {
  const orgId = `${site}/#org`;
  const org = {
    "@type": "Organization",
    "@id": orgId,
    name: "Матис",
    alternateName: ["Matís", "Matis"],
    url: `${site}/`,
    logo: `${site}${BASE}logo.png`,
    email: SUPPORT_EMAIL,
    sameAs: ["https://www.tiktok.com/@matis_edu"],
  };
  const app = {
    "@type": "SoftwareApplication",
    "@id": `${site}/#app`,
    name: "Матис",
    url: `${site}/`,
    applicationCategory: "EducationalApplication",
    operatingSystem: "Web",
    inLanguage: "ru",
    image: `${site}${BASE}og.png`,
    description: "Платформа для репетиторов: видеосвязь, онлайн-доска и слайды в одной вкладке. Ученик входит на урок по ссылке без регистрации.",
    publisher: { "@id": orgId },
    offers: PLANS.filter((p) => !p.hidden).map((p) => ({
      "@type": "Offer",
      name: p.name,
      price: p.monthly,
      priceCurrency: "RUB",
      url: `${site}/pricing`,
    })),
  };
  const post = ARTICLE_META.find((a) => a.href === path);
  const graph: object[] = [org];
  if (path === "/") {
    graph.push({ "@type": "WebSite", "@id": `${site}/#site`, url: `${site}/`, name: "Матис", inLanguage: "ru", publisher: { "@id": orgId } });
  }
  if (path === "/" || path === "/doska" || path === "/pricing") graph.push(app);
  if (post) {
    graph.push({
      "@type": "Article",
      headline: post.headline,
      inLanguage: "ru",
      datePublished: `${post.published}T09:00:00+03:00`,
      dateModified: `${post.published}T09:00:00+03:00`,
      mainEntityOfPage: `${site}${path}`,
      image: `${site}${BASE}og.png`,
      author: { "@type": "Organization", name: "Матис", url: `${site}/` },
      publisher: { "@id": orgId },
    });
  }
  if (path !== "/") {
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Главная", item: `${site}/` },
        { "@type": "ListItem", position: 2, name: post?.label ?? CRUMBS[path], item: `${site}${path}` },
      ],
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

/**
 * Адрес сайта — из окружения (`VITE_SITE_URL`, по умолчанию `.env.production`):
 * canonical и og:url в каждой странице, robots.txt и sitemap.xml в сборке.
 * Без адреса эти теги и файлы не появляются — неверный canonical хуже никакого.
 */
function seo(siteUrl: string | undefined, umamiWebsiteId: string | undefined): Plugin {
  const site = siteUrl?.replace(/\/$/, "");
  // Счётчик Umami (свой сервер, docker-compose.prod.yml → umami; /u/* в
  // Caddyfile.prod). Без cookie; data-domains — только на боевом домене, со
  // стенда и локально события не уходят. Клики — атрибуты data-umami-event.
  const umami =
    site && umamiWebsiteId
      ? `    <script defer src="/u/script.js" data-website-id="${umamiWebsiteId}" data-host-url="${site}/u" data-domains="${new URL(site).hostname}"></script>\n`
      : "";
  return {
    name: "seo",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        if (!site) return html;
        const rel = ctx.path.replace(/^\//, "");
        const page = PAGES.find((p) => p.file === rel);
        if (!page) return html;
        const url = site + (page.path === "/" ? "/" : page.path);
        const ld = structuredData(site, page.path);
        const ldTag = `    <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n`;
        // Картинка ссылки 1200×630; max-image-preview — крупное превью в выдаче Google.
        const image = `    <meta property="og:image" content="${site}${BASE}og.png" />\n    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />\n    <meta property="og:image:alt" content="Урок в Матисе: доска и видео в одном окне" />\n    <meta name="twitter:card" content="summary_large_image" />\n    <meta name="robots" content="max-image-preview:large" />\n`;
        return html.replace(
          "</head>",
          `    <link rel="canonical" href="${url}" />\n    <meta property="og:url" content="${url}" />\n${image}${ldTag}${umami}  </head>`,
        );
      },
    },
    generateBundle() {
      if (!site) return;
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        // Приложение (кабинет, уроки по ссылке) закрыто от индекса метатегом
        // noindex в apps/web/index.html, а не здесь: запрет обхода спрятал бы
        // от робота сам noindex. Здесь — только API и метки рекламы (Clean-param
        // понимает Яндекс: адреса с utm не считаются отдельными страницами).
        source: `User-agent: *\nAllow: /\nDisallow: /api/\nClean-param: utm_source&utm_medium&utm_campaign&utm_content&utm_term&yclid&gclid&ysclid\n\nSitemap: ${site}/sitemap.xml\n`,
      });
      const urls = PAGES.map((p) => `  <url><loc>${site}${p.path}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ""}</url>`).join("\n");
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      });
    },
  };
}

export default defineConfig(({ mode, isSsrBuild }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    plugins: isSsrBuild ? [react()] : [react(), devPages(), seo(env.VITE_SITE_URL, env.VITE_UMAMI_WEBSITE_ID), brotliAssets()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    // Лендинг живёт рядом с самим приложением (то же Caddy, тот же домен), у
    // приложения уже заняты `/assets/*` под свой бандл. Свой префикс — чтобы
    // ассеты лендинга не перекрывались с ассетами приложения.
    base: BASE,
    // Вторая сборка (`vite build --ssr`) — только модуль предрендера для
    // scripts/prerender.mjs, в свою папку и без страниц-входов.
    build: isSsrBuild
      ? { outDir: "dist-ssr", sourcemap: false, rollupOptions: { input: "src/entries/prerender.tsx" } }
      : {
      outDir: "dist",
      sourcemap: false,
      rollupOptions: {
        input: Object.fromEntries(
          PAGES.map((p) => [p.file.replace(/\/?index\.html$/, "") || "home", fileURLToPath(new URL(`./${p.file}`, import.meta.url))]),
        ),
      },
    },
    // Пакеты в SSR-сборку целиком: Node не грузит их CSS (шрифт Manrope).
    ssr: { noExternal: true },
  };
});
