import type { ReactNode } from "react";

import { BrandMark } from "@/shared/ui/brand-mark";
import { Loader } from "@/shared/ui/loader";
import "./lesson-screen.css";

/** Каркас экранов до и после урока: знак слева, при необходимости одна ссылка справа. */
export function LessonScreen({ aside, children }: { aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="lesson-entry">
      <header className="le-head">
        <BrandMark className="size-9 text-primary" title="Матис" />
        {aside}
      </header>
      {children}
    </div>
  );
}

/**
 * Сообщение на весь экран: заголовок, одна строка пояснения и, если от человека
 * что-то нужно, одна кнопка. `loading` — фирменный лоадер, когда ждём мы сами.
 */
export function LessonMessage({
  title,
  text,
  action,
  loading = false,
  aside,
}: {
  title?: string;
  text?: string;
  action?: { label: string; onClick: () => void; busy?: boolean };
  loading?: boolean;
  aside?: ReactNode;
}) {
  return (
    <LessonScreen aside={aside}>
      <main className="le-msg" role={loading ? "status" : undefined}>
        {loading ? <Loader className={title ? "mb-9 size-16 text-primary" : "mb-7 size-16 text-primary"} /> : null}
        {title ? <h1>{title}</h1> : null}
        {text ? <p>{text}</p> : null}
        {action ? (
          <button type="button" className="le-btn" onClick={action.onClick} disabled={action.busy} aria-busy={action.busy}>
            {action.busy ? <Loader className="size-[22px]" /> : null}
            {action.label}
          </button>
        ) : null}
      </main>
    </LessonScreen>
  );
}
