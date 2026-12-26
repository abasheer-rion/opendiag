/**
 * Threshold tests over a recording: named checks with limits, a verdict, the exact numbers, and the readings that broke it.
 *
 * Look only: this reads a recording and nothing else. A verdict says what was measured against a limit. It never says what is
 * wrong with the car, and the limits that ship are guesses (the result says so). A reading that did not come is never used as a value.
 */
import type { CheckDef, Condition } from "./log-profile.ts";
import type { LogRead } from "./log-file.ts";

export type LogVerdict = "pass" | "warn" | "fail" | "no-data";

export interface Broke {
  /** Seconds from the start of the recording. */
  t: number;
  value: number;
  /** For a spread, the readings that were compared. */
  note?: string;
}

export interface LogCheckResult {
  id: string;
  name: string;
  verdict: LogVerdict;
  /** The limit in the words of the check, with the unit. */
  limit: string;
  /** What was measured, in a sentence. Never a diagnosis. */
  measured: string;
  numbers: { low?: number; high?: number; mean?: number; samples: number; seconds: number; unit: string };
  broke: Broke[];
  /** How many readings broke it in all (`broke` shows the first few). */
  brokeCount: number;
  /** True for every limit that ships with the app. */
  limitsAreGuesses: boolean;
}

export interface Override {
  min?: number;
  max?: number;
  value?: number;
  maxSpread?: number;
  forS?: number;
  withinS?: number;
}

export type Overrides = Readonly<Record<string, Override>>;

export const BROKE_SHOWN = 8;
/** A reading older than this is not used as "the value now" for a condition or a spread. */
export const STALE_MS = 3000;
const NOTE = "This is what was measured. It does not say what is wrong.";

interface Pt {
  ms: number;
  v: number;
}

const fmt = (v: number): string => (Math.abs(v) >= 100 ? String(Math.round(v)) : String(Math.round(v * 100) / 100));
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The numbers each signal gave, in time order. Only readings that came and are inside the plausible range count. */
function series(log: LogRead): Map<string, Pt[]> {
  const m = new Map<string, Pt[]>();
  for (const sig of log.header.signals) m.set(sig.id, []);
  for (const s of log.samples) {
    if (s.q !== "ok" || s.v === undefined) continue;
    const id = log.header.signals[s.sig]?.id;
    if (id) (m.get(id) as Pt[]).push({ ms: s.ms, v: s.v });
  }
  return m;
}

function latestAt(pts: readonly Pt[], ms: number): Pt | undefined {
  let lo = 0;
  let hi = pts.length - 1;
  let best: Pt | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((pts[mid] as Pt).ms <= ms) {
      best = pts[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best && ms - best.ms <= STALE_MS ? best : undefined;
}

const holds = (c: Condition | undefined, all: Map<string, Pt[]>, ms: number): boolean => {
  if (!c) return true;
  const p = latestAt(all.get(c.signal) ?? [], ms);
  if (!p) return false;
  return (c.min === undefined || p.v >= c.min) && (c.max === undefined || p.v <= c.max);
};

/** How many readings of these signals were marked outside the usual range. They are left out of every check, so a "pass" has to say so. */
function oddCount(log: LogRead, ids: readonly string[]): number {
  let n = 0;
  for (const s of log.samples) if (s.q === "implausible" && ids.includes(log.header.signals[s.sig]?.id ?? "")) n++;
  return n;
}
const oddNote = (n: number): string => `${n} reading${n === 1 ? "" : "s"} outside the usual range ${n === 1 ? "was" : "were"} left out of this check, so look at them before trusting it.`;

const unitOf = (log: LogRead, id: string): string => log.header.signals.find((s) => s.id === id)?.decode.unit ?? "";
const labelOf = (log: LogRead, id: string): string => log.header.signals.find((s) => s.id === id)?.label ?? id;

function stats(pts: readonly Pt[]): { low?: number; high?: number; mean?: number } {
  if (!pts.length) return {};
  let lo = Infinity;
  let hi = -Infinity;
  let sum = 0;
  for (const p of pts) {
    lo = Math.min(lo, p.v);
    hi = Math.max(hi, p.v);
    sum += p.v;
  }
  return { low: lo, high: hi, mean: Math.round((sum / pts.length) * 1000) / 1000 };
}

const limitText = (min: number | undefined, max: number | undefined, unit: string): string =>
  min !== undefined && max !== undefined ? `between ${fmt(min)} and ${fmt(max)} ${unit}` : min !== undefined ? `at or above ${fmt(min)} ${unit}` : `at or below ${fmt(max as number)} ${unit}`;

/** Runs every check of the recording's own profile, with the owner's edited limits laid over the defaults. */
export function runLogChecks(log: LogRead, overrides: Overrides = {}): LogCheckResult[] {
  const all = series(log);
  const seconds = (log.footer?.elapsedMs ?? log.samples[log.samples.length - 1]?.ms ?? 0) / 1000;
  return log.header.checks.map((c) => runCheck(log, c, all, overrides[c.id] ?? {}, seconds));
}

function runCheck(log: LogRead, c: CheckDef, all: Map<string, Pt[]>, o: Override, recordedS: number): LogCheckResult {
  const guess = log.header.profile.status === "unverified";
  if (c.kind === "within") return within(log, c, all, o, guess);
  if (c.kind === "reaches") return reaches(log, c, all, o, guess, recordedS);
  return spread(log, c, all, o, guess);
}

function within(log: LogRead, c: Extract<CheckDef, { kind: "within" }>, all: Map<string, Pt[]>, o: Override, guess: boolean): LogCheckResult {
  const min = o.min ?? c.min;
  const max = o.max ?? c.max;
  const forS = o.forS ?? c.forS;
  const unit = unitOf(log, c.signal);
  const label = labelOf(log, c.signal);
  const limit = `${label} ${limitText(min, max, unit)}, for ${forS} s${c.when ? `, while ${labelOf(log, c.when.signal)} ${limitText(c.when.min, c.when.max, unitOf(log, c.when.signal))}` : ""}`;
  const pts = (all.get(c.signal) ?? []).filter((p) => holds(c.when, all, p.ms));
  // Time that counts: from the first to the last qualifying reading, not counting gaps longer than the stale limit.
  let inS = 0;
  for (let i = 1; i < pts.length; i++) {
    const gap = (pts[i] as Pt).ms - (pts[i - 1] as Pt).ms;
    if (gap <= STALE_MS) inS += gap / 1000;
  }
  const st = stats(pts);
  const numbers = { ...st, samples: pts.length, seconds: Math.round(inS * 10) / 10, unit };
  const broken = pts.filter((p) => (min !== undefined && p.v < min) || (max !== undefined && p.v > max));
  const base = { id: c.id, name: c.name, limit, numbers, broke: broken.slice(0, BROKE_SHOWN).map((p) => ({ t: Math.round(p.ms / 100) / 10, value: p.v })), brokeCount: broken.length, limitsAreGuesses: guess };
  // A failure is a failure even if there was less data than asked: a reading outside the limit is a reading outside the limit.
  if (broken.length > 0) {
    const first = broken[0] as Pt;
    return { ...base, verdict: "fail", measured: `${label} was ${fmt(st.low as number)} to ${fmt(st.high as number)} ${unit} over ${fmt(inS)} s of the condition (limit: ${limitText(min, max, unit)}). ${broken.length} of ${pts.length} readings were outside it, the first at ${clock(first.ms / 1000)} (${fmt(first.v)} ${unit}). ${NOTE}` };
  }
  if (inS < forS) {
    return { ...base, verdict: "no-data", measured: `Only ${fmt(inS)} s of the condition was recorded (${pts.length} readings), and the check needs ${forS} s. Nothing was outside the limit in what was recorded. ${NOTE}` };
  }
  const odd = oddCount(log, [c.signal]);
  const margin = c.warnMargin ?? 0;
  const near = margin > 0 && ((min !== undefined && (st.low as number) < min + margin) || (max !== undefined && (st.high as number) > max - margin));
  if (near) {
    return { ...base, verdict: "warn", measured: `${label} stayed ${limitText(min, max, unit)} over ${fmt(inS)} s, but came within ${fmt(margin)} ${unit} of the limit (lowest ${fmt(st.low as number)}, highest ${fmt(st.high as number)} ${unit}). ${NOTE}` };
  }
  if (odd > 0) return { ...base, verdict: "warn", measured: `${label} stayed ${limitText(min, max, unit)} over ${fmt(inS)} s in the readings that were used (lowest ${fmt(st.low as number)}, highest ${fmt(st.high as number)} ${unit}). ${oddNote(odd)} ${NOTE}` };
  return { ...base, verdict: "pass", measured: `${label} stayed ${limitText(min, max, unit)} over ${fmt(inS)} s (lowest ${fmt(st.low as number)}, highest ${fmt(st.high as number)} ${unit}, ${pts.length} readings). ${NOTE}` };
}

function reaches(log: LogRead, c: Extract<CheckDef, { kind: "reaches" }>, all: Map<string, Pt[]>, o: Override, guess: boolean, recordedS: number): LogCheckResult {
  const value = o.value ?? c.value;
  const withinS = o.withinS ?? c.withinS;
  const unit = unitOf(log, c.signal);
  const label = labelOf(log, c.signal);
  const limit = `${label} ${c.direction === "at-least" ? "reaches at least" : "falls to at most"} ${fmt(value)} ${unit} within ${withinS} s${c.when ? `, counted from the first time ${labelOf(log, c.when.signal)} ${limitText(c.when.min, c.when.max, unitOf(log, c.when.signal))}` : ""}`;
  const all0 = all.get(c.signal) ?? [];
  const start = c.when ? (all0.find((p) => holds(c.when, all, p.ms))?.ms ?? Infinity) : (all0[0]?.ms ?? Infinity);
  const pts = all0.filter((p) => p.ms >= start);
  const st = stats(pts);
  const numbers = { ...st, samples: pts.length, seconds: pts.length ? Math.round(((pts[pts.length - 1] as Pt).ms - start) / 100) / 10 : 0, unit };
  const hit = pts.find((p) => (c.direction === "at-least" ? p.v >= value : p.v <= value));
  const base = { id: c.id, name: c.name, limit, numbers, broke: [] as Broke[], brokeCount: 0, limitsAreGuesses: guess };
  if (hit) {
    const t = (hit.ms - start) / 1000;
    if (t <= withinS) return { ...base, verdict: "pass", measured: `${label} reached ${fmt(hit.v)} ${unit} after ${clock(t)} (limit: within ${withinS} s). ${NOTE}` };
    return { ...base, verdict: "fail", broke: [{ t: Math.round(hit.ms / 100) / 10, value: hit.v }], brokeCount: 1, measured: `${label} reached ${fmt(value)} ${unit} only after ${clock(t)}, which is later than ${withinS} s. ${NOTE}` };
  }
  const covered = pts.length ? ((pts[pts.length - 1] as Pt).ms - start) / 1000 : 0;
  if (covered >= withinS || (recordedS - start / 1000 >= withinS && pts.length > 0)) {
    const best = c.direction === "at-least" ? st.high : st.low;
    return { ...base, verdict: "fail", measured: `${label} never reached ${fmt(value)} ${unit} in ${fmt(covered)} s (${c.direction === "at-least" ? "highest" : "lowest"} ${fmt(best as number)} ${unit}). ${NOTE}` };
  }
  return { ...base, verdict: "no-data", measured: `${pts.length ? `${label} reached ${fmt((c.direction === "at-least" ? st.high : st.low) as number)} ${unit} in ${fmt(covered)} s of recording, not yet` : "There were no readings to check"}, and the check needs ${withinS} s. ${NOTE}` };
}

function spread(log: LogRead, c: Extract<CheckDef, { kind: "spread" }>, all: Map<string, Pt[]>, o: Override, guess: boolean): LogCheckResult {
  const maxSpread = o.maxSpread ?? c.maxSpread;
  const unit = unitOf(log, c.signals[0] as string);
  const names = c.signals.map((s) => labelOf(log, s)).join(", ");
  const limit = `the readings of ${names} differ by at most ${fmt(maxSpread)} ${unit}${c.when ? `, while ${labelOf(log, c.when.signal)} ${limitText(c.when.min, c.when.max, unitOf(log, c.when.signal))}` : ""}`;
  // Every time any of the signals gives a reading, compare the newest fresh reading of each one.
  const events = c.signals.flatMap((id) => (all.get(id) ?? []).map((p) => p.ms)).sort((a, b) => a - b);
  const rows: { ms: number; spread: number; note: string }[] = [];
  let last = -1;
  for (const ms of events) {
    if (ms === last) continue;
    last = ms;
    if (!holds(c.when, all, ms)) continue;
    const vals = c.signals.map((id) => latestAt(all.get(id) ?? [], ms));
    if (vals.some((v) => !v)) continue;
    const nums = (vals as Pt[]).map((v) => v.v);
    rows.push({ ms, spread: Math.max(...nums) - Math.min(...nums), note: c.signals.map((id, i) => `${labelOf(log, id)} ${fmt(nums[i] as number)}`).join(", ") });
  }
  const spans = rows.map((r) => r.spread);
  const inS = rows.length > 1 ? ((rows[rows.length - 1] as { ms: number }).ms - (rows[0] as { ms: number }).ms) / 1000 : 0;
  // Plain loops, not Math.min(...spans): a long recording has more comparisons than a function call can take as arguments.
  const numbers = { ...(spans.length ? { low: spans.reduce((a, b) => (b < a ? b : a), Infinity), high: spans.reduce((a, b) => (b > a ? b : a), -Infinity), mean: Math.round((spans.reduce((a, b) => a + b, 0) / spans.length) * 1000) / 1000 } : {}), samples: rows.length, seconds: Math.round(inS * 10) / 10, unit };
  const broken = rows.filter((r) => r.spread > maxSpread);
  const base = { id: c.id, name: c.name, limit, numbers, broke: broken.slice(0, BROKE_SHOWN).map((r) => ({ t: Math.round(r.ms / 100) / 10, value: Math.round(r.spread * 1000) / 1000, note: r.note })), brokeCount: broken.length, limitsAreGuesses: guess };
  if (broken.length > 0) {
    const worst = broken.reduce((a, b) => (b.spread > a.spread ? b : a));
    return { ...base, verdict: "fail", measured: `The readings differed by up to ${fmt(worst.spread)} ${unit} (limit ${fmt(maxSpread)} ${unit}) at ${clock(worst.ms / 1000)}: ${worst.note}. ${broken.length} of ${rows.length} comparisons were over the limit. ${NOTE}` };
  }
  if (rows.length === 0) return { ...base, verdict: "no-data", measured: `There were no moments when every one of the readings was fresh${c.when ? " and the condition held" : ""}, so nothing could be compared. ${NOTE}` };
  const worst = spans.reduce((a, b) => (b > a ? b : a), -Infinity);
  const odd = oddCount(log, c.signals);
  if (odd > 0) return { ...base, verdict: "warn", measured: `The readings differed by at most ${fmt(worst)} ${unit} (limit ${fmt(maxSpread)} ${unit}) over ${rows.length} comparisons. ${oddNote(odd)} ${NOTE}` };
  if (worst > maxSpread * 0.8) return { ...base, verdict: "warn", measured: `The readings differed by at most ${fmt(worst)} ${unit}, close to the limit of ${fmt(maxSpread)} ${unit}, over ${rows.length} comparisons. ${NOTE}` };
  return { ...base, verdict: "pass", measured: `The readings differed by at most ${fmt(worst)} ${unit} (limit ${fmt(maxSpread)} ${unit}) over ${rows.length} comparisons. ${NOTE}` };
}

/** Limits the owner may edit must be sane numbers. Anything else is refused, not trimmed. */
export function checkOverrides(v: unknown, known: ReadonlySet<string>): { ok: true; overrides: Overrides } | { ok: false; why: string } {
  if (v === undefined || v === null) return { ok: true, overrides: {} };
  if (typeof v !== "object" || Array.isArray(v)) return { ok: false, why: "limits must be an object" };
  const out: Record<string, Override> = {};
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length > 16) return { ok: false, why: "too many limits" };
  for (const [id, o] of entries) {
    if (!known.has(id)) return { ok: false, why: `"${id}" is not a check of this recording` };
    if (typeof o !== "object" || o === null || Array.isArray(o)) return { ok: false, why: "each limit must be an object" };
    const r: Override = {};
    for (const [k, x] of Object.entries(o as Record<string, unknown>)) {
      if (!["min", "max", "value", "maxSpread", "forS", "withinS"].includes(k)) return { ok: false, why: `unknown limit "${k}"` };
      if (typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > 1e9) return { ok: false, why: `limit "${k}" must be a number` };
      if ((k === "forS" || k === "withinS") && (!Number.isInteger(x) || x < 1 || x > 3600)) return { ok: false, why: `limit "${k}" must be a whole number of seconds from 1 to 3600` };
      if (k === "maxSpread" && x < 0) return { ok: false, why: "maxSpread cannot be negative" };
      (r as Record<string, number>)[k] = x;
    }
    if (r.min !== undefined && r.max !== undefined && r.min > r.max) return { ok: false, why: "min is above max" };
    out[id] = r;
  }
  return { ok: true, overrides: out };
}
