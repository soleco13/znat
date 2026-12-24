import { Component, type ErrorInfo, type ReactNode } from "react";

import { errorFields, safePath, track } from "./telemetry.js";

// Кнопки и блок ошибки — своими классами, а не `Button`/`ErrorState`: этот файл
// в первом куске, который качает ученик, а с ними приходит tailwind-merge.
const BUTTON = "inline-flex h-9 items-center justify-center rounded-full px-4 text-sm font-semibold transition-colors";

interface Props {
  children: ReactNode;
  /** Заголовок для показа вместо упавшего поддерева. */
  title?: string;
}

interface State {
  error: Error | null;
}

/**
 * Не догрузился кусок сборки — почти всегда обрыв на слабой связи (файлы
 * прошлых сборок сервер хранит в архиве). Браузер запоминает неудачный
 * `import()`, поэтому помогает только перезагрузка страницы. Тексты ошибок у
 * браузеров разные: Safari/iOS — «Importing a module script failed».
 */
function isChunkLoadError(error: Error): boolean {
  return /dynamically imported module|Importing a module script failed|module script|Loading chunk|Unable to preload CSS/i.test(error.message);
}

/** Ловит ошибки рендера дочернего дерева и показывает восстановимое состояние. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error("[ErrorBoundary]", error, info.componentStack);
    // Пойманное границей React 19 не доходит до window.onerror — без этого
    // «доска побелела» в логе сервера было не найти.
    track("client_error", {
      area: "boundary",
      boundary: this.props.title ?? null,
      chunk: isChunkLoadError(error),
      ...errorFields(error),
      component: info.componentStack?.split("\n").find((line) => line.trim())?.trim().slice(0, 120) ?? null,
      path: safePath(),
    });
  }

  private retry = () => this.setState({ error: null });

  override render() {
    if (this.state.error) {
      const chunk = isChunkLoadError(this.state.error);
      return (
        <div className="mx-auto max-w-content px-4 py-16">
          {/* Текст ошибки — в лог (componentDidCatch), не на экран: ученику
              «Cannot read properties of undefined» ничего не говорит. */}
          <div role="alert" className="text-center">
            <p className="font-display text-2xl font-extrabold tracking-tight text-foreground">
              {chunk ? "Не удалось загрузить" : (this.props.title ?? "Что-то пошло не так")}
            </p>
            <p className="mx-auto mt-2 max-w-sm text-[15px] text-muted-foreground">
              {chunk ? "Проверьте интернет и перезагрузите страницу." : "Попробуйте ещё раз. Если не поможет, перезагрузите страницу."}
            </p>
          </div>
          <div className="mt-6 flex justify-center gap-2">
            {chunk ? null : (
              <button type="button" className={`${BUTTON} bg-primary text-primary-foreground hover:bg-primary/90`} onClick={this.retry}>
                Повторить
              </button>
            )}
            <button type="button" className={`${BUTTON} bg-secondary text-foreground hover:bg-surface-3`} onClick={() => window.location.reload()}>
              Перезагрузить страницу
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
