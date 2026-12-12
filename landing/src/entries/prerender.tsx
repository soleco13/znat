/**
 * Предрендер страниц сайта в HTML при сборке (`scripts/prerender.mjs`).
 *
 * Поисковые роботы и превью в мессенджерах получают готовый текст страницы,
 * а не пустой `<div id="root">`. В браузере тот же React «оживляет» эту
 * разметку (`hydrateRoot` в mount.tsx) — содержимое одно и то же.
 */
import { StrictMode, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { HomePage } from "@/pages/HomePage";
import { PricingPage } from "@/pages/PricingPage";
import { ContactsPage } from "@/pages/ContactsPage";
import { DoskaPage } from "@/pages/DoskaPage";
import { GuidePage } from "@/pages/GuidePage";
import { PlatformsPage } from "@/pages/articles/PlatformsPage";
import { BoardsPage } from "@/pages/articles/BoardsPage";
import { MathPage } from "@/pages/articles/MathPage";
import { EnglishPage } from "@/pages/articles/EnglishPage";

const pages: Record<string, () => ReactNode> = {
  "index.html": () => <HomePage />,
  "pricing/index.html": () => <PricingPage />,
  "contacts/index.html": () => <ContactsPage />,
  "doska/index.html": () => <DoskaPage />,
  "blog/kak-provodit-onlajn-uroki/index.html": () => <GuidePage />,
  "blog/platformy-dlya-repetitorov/index.html": () => <PlatformsPage />,
  "blog/onlajn-doski-dlya-repetitora/index.html": () => <BoardsPage />,
  "blog/onlajn-uroki-po-matematike/index.html": () => <MathPage />,
  "blog/onlajn-uroki-anglijskogo/index.html": () => <EnglishPage />,
};

export function render(file: string): string {
  const page = pages[file];
  if (!page) throw new Error(`Нет страницы для предрендера: ${file}`);
  return renderToString(<StrictMode>{page()}</StrictMode>);
}

export const files = Object.keys(pages);
