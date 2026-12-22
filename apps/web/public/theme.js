// Тёмная тема до первой отрисовки (src/shared/theme.ts ведёт её дальше — правила
// держать одинаковыми). Кадры записи урока всегда светлые.
(function () {
  var mode = null;
  try {
    mode = localStorage.getItem("matis.theme");
  } catch (e) {}
  var dark = mode === "dark" || (mode !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  if (dark && !/^\/(egress|recording-replay)(\/|$)/.test(location.pathname)) {
    document.documentElement.classList.add("dark");
  }
})();
