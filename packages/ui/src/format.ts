// Pure number formatting. No React, no DOM, so it runs under node:test.
// A change is never shown by colour alone: it carries a sign (+ or the true minus U+2212)
// and, where it helps, an arrow. Zero (after rounding) has no sign and a flat arrow.

export const MINUS = "−";
export const NA = "n/a";

export type Direction = "up" | "down" | "flat";

/** Units that sit directly against the number. Everything else gets a space. */
const TIGHT_UNITS = new Set(["%", "°", "°C", "°F"]);

function rounded(v: number, digits: number): string {
  return Math.abs(v).toFixed(Math.max(0, digits));
}

function isZeroText(s: string): boolean {
  return /^0(\.0*)?$/.test(s);
}

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** Plain number with a true minus and thin-space grouping. null, undefined and NaN give "n/a". */
export function formatNumber(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return NA;
  const r = rounded(v, digits);
  const [i = "0", f] = r.split(".");
  const body = group(i) + (f ? `.${f}` : "");
  return `${v < 0 && !isZeroText(r) ? MINUS : ""}${body}`;
}

/** Direction of a change as it will be shown, after rounding to `digits`. */
export function directionOf(v: number | null | undefined, digits = 1): Direction {
  if (v == null || !Number.isFinite(v)) return "flat";
  if (isZeroText(rounded(v, digits))) return "flat";
  return v > 0 ? "up" : "down";
}

/** The sign prefix for a change: "+", the true minus, or nothing for zero. */
export function signOf(v: number | null | undefined, digits = 1): "+" | typeof MINUS | "" {
  const d = directionOf(v, digits);
  return d === "up" ? "+" : d === "down" ? MINUS : "";
}

/** A number with its unit: formatValue(2450, "rpm") = "2 450 rpm", formatValue(92.4, "°C", 1) = "92.4°C". */
export function formatValue(v: number | null | undefined, unit?: string, digits = 0): string {
  const n = formatNumber(v, digits);
  if (n === NA || !unit) return n;
  return TIGHT_UNITS.has(unit) ? `${n}${unit}` : `${n} ${unit}`;
}

export interface DeltaText { dir: Direction; sign: string; text: string }

/** A signed change with unit. The sign comes from the rounded number, so "+0.0" never appears. */
export function formatDelta(v: number | null | undefined, digits = 1, unit?: string): DeltaText {
  if (v == null || !Number.isFinite(v)) return { dir: "flat", sign: "", text: NA };
  const dir = directionOf(v, digits);
  const sign = dir === "up" ? "+" : dir === "down" ? MINUS : "";
  const n = formatNumber(Math.abs(v), digits);
  const body = !unit ? n : TIGHT_UNITS.has(unit) ? `${n}${unit}` : `${n} ${unit}`;
  return { dir, sign, text: `${sign}${body}` };
}

/** Fraction to percent: 0.256 -> "25.6%". */
export function formatPercent(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return NA;
  const r = rounded(v * 100, digits);
  return `${v < 0 && !isZeroText(r) ? MINUS : ""}${r}%`;
}

/** Fraction to signed percent: 0.05 -> "+5.0%". */
export function formatSignedPercent(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return NA;
  const r = rounded(v * 100, digits);
  return `${isZeroText(r) ? "" : v > 0 ? "+" : MINUS}${r}%`;
}

/** 1200 -> "1.2K", 3400000 -> "3.4M". No currency. */
export function formatCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return NA;
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${+(a / 1e9).toPrecision(3)}B` : a >= 1e6 ? `${+(a / 1e6).toPrecision(3)}M` : a >= 1e3 ? `${+(a / 1e3).toPrecision(3)}K` : `${+a.toPrecision(3)}`;
  return `${v < 0 ? MINUS : ""}${s}`;
}

/** Seconds as m:ss, or h:mm:ss from an hour up. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export const fmt = {
  num: formatNumber,
  value: formatValue,
  delta: formatDelta,
  pct: formatPercent,
  signedPct: formatSignedPercent,
  compact: formatCompact,
  clock: formatClock,
};
