/**
 * Статьи сайта (/blog/…): адрес, заголовки и дата — в одном месте для страницы,
 * подвала, sitemap.xml и JSON-LD (vite.config.ts). Текст — в src/pages/.
 * Почему именно эти темы — docs/seo/02-demand-map.md и 03-site-structure.md.
 */
export type ArticleId = "guide" | "platforms" | "boards" | "math" | "english";

export type ArticleMeta = {
  id: ArticleId;
  href: string;
  /** Короткое имя: подвал и ссылки «Ещё по теме». */
  label: string;
  /** Заголовок статьи (H1 и JSON-LD). */
  headline: string;
  /** ISO-дата публикации и последней проверки фактов. */
  published: string;
};

export const ARTICLE_META: ArticleMeta[] = [
  {
    id: "platforms",
    href: "/blog/platformy-dlya-repetitorov",
    label: "Платформы для репетиторов: сравнение",
    headline: "Платформы для репетиторов: сравнение пяти сервисов",
    published: "2026-12-12",
  },
  {
    id: "boards",
    href: "/blog/onlajn-doski-dlya-repetitora",
    label: "Онлайн-доски для репетитора: сравнение",
    headline: "Онлайн-доски для репетитора: какую выбрать",
    published: "2026-12-12",
  },
  {
    id: "math",
    href: "/blog/onlajn-uroki-po-matematike",
    label: "Онлайн-уроки по математике",
    headline: "Как проводить онлайн-уроки по математике",
    published: "2026-12-12",
  },
  {
    id: "english",
    href: "/blog/onlajn-uroki-anglijskogo",
    label: "Онлайн-уроки английского",
    headline: "Как проводить уроки английского онлайн",
    published: "2026-12-12",
  },
  {
    id: "guide",
    href: "/blog/kak-provodit-onlajn-uroki",
    label: "Как проводить онлайн-уроки",
    headline: "Как проводить онлайн-уроки: руководство для репетитора",
    published: "2026-11-25",
  },
];

export const article = (id: ArticleId): ArticleMeta => ARTICLE_META.find((a) => a.id === id)!;
