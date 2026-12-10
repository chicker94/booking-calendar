// 화면이 그려지기 전에 테마를 정해 깜빡임을 막는다. 기본은 라이트다.
(() => {
  const KEY = "calendar-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const read = () => {
    const saved = localStorage.getItem(KEY);
    return ["light", "dark", "system"].includes(saved) ? saved : "light";
  };
  const apply = () => {
    const theme = read();
    document.documentElement.dataset.theme = theme === "system" ? (system.matches ? "dark" : "light") : theme;
  };
  system.addEventListener("change", apply);
  window.addEventListener("storage", apply);
  window.calendarTheme = {
    get: read,
    set(theme) {
      localStorage.setItem(KEY, theme);
      apply();
    },
  };
  apply();
})();
