// Theme: dark by default, light on request. Stored under one key; applied as data-theme on <html>.
export type Theme = "dark" | "light";
export const THEME_KEY = "opendiag.theme";

export function parseTheme(v: unknown): Theme {
  return v === "light" ? "light" : "dark";
}

export function getTheme(): Theme {
  try { return parseTheme(localStorage.getItem(THEME_KEY)); } catch { return "dark"; }
}

export function setTheme(t: Theme): void {
  document.documentElement.setAttribute("data-theme", t);
  try { localStorage.setItem(THEME_KEY, t); } catch { /* private mode: the choice just does not persist */ }
}

export function applyStoredTheme(): Theme {
  const t = getTheme();
  document.documentElement.setAttribute("data-theme", t);
  return t;
}
