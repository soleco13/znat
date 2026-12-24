/**
 * Размер по умолчанию, если вызывающий не задал свой `size-*`. Знак и лоадер
 * стоят на самом первом экране, и ради них одних не нужен tailwind-merge
 * (`cn`): без него вход ученика легче примерно на 10 КБ.
 */
export const withSize = (fallback: string, className = ""): string =>
  `shrink-0 ${/(^|\s)size-/.test(className) ? "" : fallback} ${className}`;
