// Theme: follows the device until the reader picks Light or Dark. Applied as data-theme on <html>.
// packages/site/public/theme.js does the same before first paint; a test keeps the two in step.
export type Theme = "dark" | "light";
export type ThemeChoice = Theme | "system";
export const THEME_KEY = "opendiag.theme";
/** The page background of each theme, for the browser's own bars. */
export const THEME_COLOR: Record<Theme, string> = { dark: "#0b0e13", light: "#f3f4f6" };
const OLD_PREFS = "opendiag.coder.prefs";
const QUERY = "(prefers-color-scheme: light)";

export function parseChoice(v: unknown): ThemeChoice {
  return v === "light" || v === "dark" ? v : "system";
}

/** Holds the choice when the browser will not save it. */
let unsaved: ThemeChoice | undefined;
export function getThemeChoice(): ThemeChoice {
  try { return unsaved ?? parseChoice(localStorage.getItem(THEME_KEY)); } catch { return unsaved ?? "system"; }
}

const deviceTheme = (): Theme => (globalThis.matchMedia?.(QUERY).matches ? "light" : "dark");

export function getTheme(): Theme {
  const c = getThemeChoice();
  return c === "system" ? deviceTheme() : c;
}

const listeners = new Set<() => void>();
export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function paint(): Theme {
  const t = getTheme();
  document.documentElement.setAttribute("data-theme", t);
  document.querySelector?.('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[t]);
  listeners.forEach((fn) => fn());
  return t;
}

export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
    unsaved = undefined;
  } catch {
    unsaved = choice;
  }
  paint();
}

/** "System" used to be kept beside the settings, next to the theme it had last applied. */
function moveOldChoice(): void {
  try {
    const prefs = JSON.parse(localStorage.getItem(OLD_PREFS) ?? "null") as { systemTheme?: unknown } | null;
    if (!prefs || prefs.systemTheme === undefined) return;
    if (prefs.systemTheme === localStorage.getItem(THEME_KEY)) localStorage.removeItem(THEME_KEY);
    delete prefs.systemTheme;
    localStorage.setItem(OLD_PREFS, JSON.stringify(prefs));
  } catch {
    // Storage is off or unreadable: there is nothing to move.
  }
}

let following = false;
/** Applies the choice now, and again when the device or another tab changes it. */
export function applyStoredTheme(): Theme {
  moveOldChoice();
  if (!following && typeof window !== "undefined" && window.matchMedia) {
    following = true;
    window.matchMedia(QUERY).addEventListener("change", () => void paint());
    window.addEventListener("storage", (e) => { if (e.key === THEME_KEY || e.key === null) paint(); });
  }
  return paint();
}
