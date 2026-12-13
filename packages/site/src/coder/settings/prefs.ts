// What the reader chose on the Settings page. Kept in this browser only.
import { useSyncExternalStore } from "react";
import { getTheme, setTheme, type Theme } from "../../../../ui/src/theme.ts";
import { DISTANCE, PRESSURE, TEMPERATURE, defaultUnits, type Units } from "./units.ts";

export const PREFS_KEY = "opendiag.coder.prefs";

export const STARTS = [["overview", "Overview"], ["logs", "Log reader"], ["service", "Service"], ["documents", "Documents"]] as const;
export type Start = (typeof STARTS)[number][0];

/** What the reader says is fitted to one car. Nothing here reads it or acts on it. */
export interface CarNote {
  head: string;
  ecu: string;
}

export interface Prefs {
  units: Units;
  reduceMotion: boolean;
  /** Set while the theme follows the device: the one it last applied. Picking a theme anywhere else ends that. */
  systemTheme?: Theme;
  start: Start;
  recalls: boolean;
  cars: Record<string, CarNote>;
}

export const NOT_SURE = "Not sure";

/** Head unit families by chassis. Where it is not clear, only the general choices are offered. */
export function headUnits(code: string): string[] {
  const list = /^E[6-9]\d/.test(code) ? ["CCC", "CIC"]
    : code.startsWith("F") ? ["CIC", "EntryNav", "NBT", "NBT evo"]
    : code.startsWith("G") ? ["EntryNav2", "NBT evo", "Live Cockpit (iDrive 7)", "iDrive 8"]
    : code.startsWith("I01") ? ["NBT", "NBT evo"]
    : [];
  return [NOT_SURE, ...list, "Basic radio", "Other"];
}

/** Common engine computer families by fuel. Which one a car has is for the reader to check. */
export function engineComputers(fuel: string): string[] {
  const list = fuel === "diesel" ? ["Bosch EDC17", "Bosch MD1"] : fuel === "electric" ? [] : ["Siemens MSD8x", "Bosch MEVD17", "Bosch MG1"];
  return [NOT_SURE, ...list, "Other"];
}

const pick = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => list.find((x) => x === v) ?? fallback;

/** Anything missing or unknown falls back, one setting at a time. */
export function parsePrefs(raw: string | null | undefined, language?: string): Prefs {
  let d: Partial<Record<keyof Prefs, unknown>> = {};
  try {
    d = (JSON.parse(raw ?? "{}") ?? {}) as typeof d;
  } catch {
    // Unreadable: the defaults.
  }
  const base = defaultUnits(language);
  const u = (d.units ?? {}) as Partial<Record<keyof Units, unknown>>;
  const cars = d.cars && typeof d.cars === "object" ? Object.entries(d.cars as Record<string, Partial<CarNote> | null>) : [];
  return {
    units: { distance: pick(DISTANCE, u.distance, base.distance), temp: pick(TEMPERATURE, u.temp, base.temp), pressure: pick(PRESSURE, u.pressure, base.pressure) },
    reduceMotion: d.reduceMotion === true,
    ...(d.systemTheme === "dark" || d.systemTheme === "light" ? { systemTheme: d.systemTheme } : {}),
    start: pick(STARTS.map(([id]) => id), d.start, "overview"),
    recalls: d.recalls !== false,
    cars: Object.fromEntries(cars.flatMap(([id, n]) => (n && typeof n.head === "string" && typeof n.ecu === "string" ? [[id, { head: n.head, ecu: n.ecu }]] : []))),
  };
}

/** The notes worth showing about a car, labelled as the reader's own. */
export function noteRows(note: CarNote | undefined): [string, string][] {
  const rows: [string, string][] = [["Head unit (your note)", note?.head ?? NOT_SURE], ["Engine computer (your note)", note?.ecu ?? NOT_SURE]];
  return rows.filter(([, v]) => v !== NOT_SURE);
}

/** Held here when the browser will not save, so the choice lasts until the tab closes. */
let unsaved: string | null = null;
const listeners = new Set<() => void>();
const raw = (): string | null => {
  try {
    return unsaved ?? globalThis.localStorage.getItem(PREFS_KEY);
  } catch {
    return unsaved;
  }
};

let seen: { raw: string | null; prefs: Prefs } | undefined;
export function readPrefs(): Prefs {
  const now = raw();
  if (!seen || seen.raw !== now) seen = { raw: now, prefs: parsePrefs(now, globalThis.navigator?.language) };
  return seen.prefs;
}

export function setPrefs(patch: Partial<Prefs>): void {
  const next = JSON.stringify({ ...readPrefs(), ...patch });
  try {
    globalThis.localStorage.setItem(PREFS_KEY, next);
    unsaved = null;
  } catch {
    unsaved = next;
  }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
};

export const usePrefs = (): Prefs => useSyncExternalStore(subscribe, readPrefs);

/** For text made outside a component. Outside a browser there is no preference. */
export const currentUnits = (): Units | undefined => (typeof window === "undefined" ? undefined : readPrefs().units);

export type ThemeChoice = Theme | "system";
const deviceTheme = (): Theme => (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");

export const themeChoice = (p: Prefs, now: Theme = getTheme()): ThemeChoice => (p.systemTheme === now ? "system" : now);

/** Counts themes set from here, so the header's own button can be redrawn. Its own clicks do not count. */
let picks = 0;
export const useThemePicks = (): number => useSyncExternalStore(subscribe, () => picks);

export function chooseTheme(choice: ThemeChoice): void {
  const theme = choice === "system" ? deviceTheme() : choice;
  setTheme(theme);
  picks++;
  setPrefs({ systemTheme: choice === "system" ? theme : undefined });
}

export function applyMotion(reduce: boolean = readPrefs().reduceMotion): void {
  if (reduce) document.documentElement.setAttribute("data-motion", "reduce");
  else document.documentElement.removeAttribute("data-motion");
}

/** Run once at start: the motion choice, and the device's theme while that is being followed. */
export function startPrefs(): () => void {
  const follow = () => {
    if (themeChoice(readPrefs()) === "system") chooseTheme("system");
  };
  const all = () => {
    applyMotion();
    follow();
  };
  all();
  const media = window.matchMedia("(prefers-color-scheme: light)");
  media.addEventListener("change", follow);
  const off = subscribe(() => applyMotion());
  return () => {
    media.removeEventListener("change", follow);
    off();
  };
}
