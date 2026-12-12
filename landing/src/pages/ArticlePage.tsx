import { useEffect, useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Layout } from "@/site/Layout";
import { APP } from "@/lib/site";
import { ARTICLE_META, article, type ArticleId } from "@/lib/articles";

/** Общая рамка статьи /blog/…: заголовок, содержание, текст, «Ещё по теме», призыв. */
export type ArticleSection = { id: string; title: string; body: ReactNode };

export const articleLink =
  "font-semibold text-foreground underline decoration-border decoration-2 underline-offset-4 transition-colors hover:decoration-primary";

/** Счётчик Umami (vite.config.ts → seo): на стенде и локально его нет. */
declare global {
  interface Window {
    umami?: { track: (event: string) => void };
  }
}

/** Событие «Статья дочитана» — один раз, когда виден конец текста. */
function useReadToEnd() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      window.umami?.track("Статья дочитана");
      io.disconnect();
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const dateText = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m! - 1]} ${y}`;
};

/** «онлайн-уроки» в крупном заголовке не рвутся по дефису. */
const keepHyphens = (text: string) =>
  text.split(" ").flatMap((w, i) => [
    i ? " " : "",
    w.includes("-") ? (
      <span key={i} className="whitespace-nowrap">
        {w}
      </span>
    ) : (
      w
    ),
  ]);

export function ArticlePage({ id, lead, sections }: { id: ArticleId; lead: string; sections: ArticleSection[] }) {
  const end = useReadToEnd();
  const meta = article(id);
  return (
    <Layout page={id}>
      <article className="pb-20 pt-12 sm:pb-28 sm:pt-20">
        <div className="container-l">
          <header className="max-w-[760px]">
            <h1 className="text-h2 text-foreground">{keepHyphens(meta.headline)}</h1>
            <p className="mt-6 max-w-[40em] text-body text-text-2 sm:text-lead">{lead}</p>
            <p className="mt-6 text-small text-text-3">
              Команда Матиса · <time dateTime={meta.published}>{dateText(meta.published)}</time>
            </p>
          </header>

          <div className="mt-14 grid gap-12 border-t border-border pt-12 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-20">
            <nav aria-labelledby="toc-title" className="lg:sticky lg:top-28 lg:self-start">
              <h2 id="toc-title" className="text-caption font-semibold text-text-3">
                Содержание
              </h2>
              <ol className="mt-3 space-y-1">
                {sections.map((s) => (
                  <li key={s.id}>
                    <a href={`#${s.id}`} className="-my-1 inline-block py-1.5 text-small text-text-2 transition-colors duration-150 hover:text-foreground">
                      {s.title}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>

            <div className="guide-prose min-w-0">
              {sections.map((s) => (
                <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-24">
                  <h2 id={`${s.id}-h`}>{s.title}</h2>
                  {s.body}
                </section>
              ))}
              <div ref={end} aria-hidden />
              <nav aria-labelledby="more-title" className="mt-16 max-w-[68ch] border-t border-border pt-8">
                <p id="more-title" className="text-small font-semibold text-foreground">
                  Ещё по теме
                </p>
                <ul className="article-more mt-3">
                  {ARTICLE_META.filter((a) => a.id !== id).map((a) => (
                    <li key={a.id}>
                      <a href={a.href} className="inline-block py-1.5 text-small text-text-2 transition-colors duration-150 hover:text-foreground">
                        {a.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </div>
        </div>
      </article>

      <section aria-labelledby="closing-title" className="border-t border-border bg-card py-20 sm:py-28">
        <div className="container-l flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-[620px]">
            <h2 id="closing-title" className="text-h2 text-foreground">
              Проведите следующий урок в&nbsp;Матисе
            </h2>
            <p className="mt-5 text-body text-text-2">
              Бесплатный тариф без срока: до трёх учеников в уроке, доска и слайды рядом с видео.
            </p>
          </div>
          <a
            data-umami-event="Начать бесплатно"
            data-umami-event-place={id === "guide" ? "статья, конец" : `статья «${meta.label}», конец`}
            href={APP.register}
            className={cn(buttonVariants({ size: "cta" }), "shrink-0 self-start lg:self-auto")}
          >
            Начать бесплатно
          </a>
        </div>
      </section>
    </Layout>
  );
}

/**
 * Таблица сравнения. На телефоне прокручивается внутри своей рамки, а не
 * вместе со страницей; с клавиатуры — фокус на рамке и стрелки.
 */
export function CompareTable({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <figure>
      <figcaption className="text-small text-text-3">{caption}</figcaption>
      <div role="region" aria-label="Таблица сравнения" tabIndex={0} className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left text-small">
          <thead>
            <tr className="border-b border-foreground">
              {head.map((h) => (
                <th key={h} scope="col" className="py-3 pr-5 align-bottom font-bold text-foreground">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-border align-top">
                {r.map((c, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className="py-4 pr-5 font-bold text-foreground">
                      {c}
                    </th>
                  ) : (
                    <td key={j} className="py-4 pr-5 text-text-2">
                      {c}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/** Ссылка на чужой сервис — источник фактов в сравнении. */
export function Source({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={articleLink}>
      {children}
    </a>
  );
}
