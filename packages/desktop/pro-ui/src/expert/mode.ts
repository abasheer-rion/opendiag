// Simple or Expert. A convenience for the window, kept on this computer. It changes what is shown and nothing the app may do.
export type Mode = "simple" | "expert";
export const MODE_KEY = "opendiag.pro.mode";

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function readMode(s: Store | undefined): Mode {
  try {
    return s?.getItem(MODE_KEY) === "expert" ? "expert" : "simple";
  } catch {
    return "simple";
  }
}

export function writeMode(s: Store | undefined, m: Mode): void {
  try {
    s?.setItem(MODE_KEY, m);
  } catch {
    // A full or blocked store only means the choice is not remembered.
  }
}

/** Whether German names are shown beside the plain ones. Hidden unless the owner switched them on. Search matches them either way. */
export const GERMAN_KEY = "opendiag.pro.german";

export function readGerman(s: Store | undefined): boolean {
  try {
    return s?.getItem(GERMAN_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeGerman(s: Store | undefined, on: boolean): void {
  try {
    s?.setItem(GERMAN_KEY, on ? "on" : "off");
  } catch {
    // A full or blocked store only means the choice is not remembered.
  }
}
