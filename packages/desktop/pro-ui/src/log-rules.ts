// What the Logging screens say, as plain functions and types with no React, so the words, the tones and the live-or-replay
// label run on plain Node in the tests. Colour is never the only signal: every state has a word and an icon too.
// Green is fine, yellow is a note, red is a stop.
import type { LogCheckResult, LogProfile, LogSource, LogVerdict, Quality, StopWhy } from "../../../core/src/pro/index.ts";

export type Tone = "ok" | "warn" | "alert" | "info" | "neutral";

/** A live log: it comes from a car (or the practice car) that is connected right now. */
export interface LiveValue {
  id: string;
  label: string;
  unit: string;
  module: number;
  did: number;
  /** The newest reading that came. Undefined until one does. It is never carried over from an older answer. */
  last?: number;
  lastQuality?: Quality;
  min?: number;
  max?: number;
  ok: number;
  bad: number;
  plannedHz: number;
  achievedHz: number;
  skipped?: string;
  dropped?: string;
}

export interface SeriesView {
  id: string;
  label: string;
  unit: string;
  /** Seconds from the start, value. */
  points: [number, number][];
}

export interface LogLiveView {
  kind: "live";
  /** Always says which kind of car this is. A live view and a replay can never be told apart by position or colour alone. */
  banner: string;
  running: boolean;
  source?: LogSource;
  profile?: { id: string; name: string; status: "unverified" | "owner-verified" };
  elapsedMs: number;
  durationS: number | null;
  values: LiveValue[];
  series: SeriesView[];
  markers: { t: number; text: string }[];
  warnings: string[];
  bytes: number;
  nearCap: boolean;
  slowedBy: number;
  /** After the end. */
  stop?: StopWhy;
  why?: string;
  file?: string;
}

export interface RecordingRow {
  file: string;
  startedUtc: string;
  profileId: string;
  profileName: string;
  profileStatus: "unverified" | "owner-verified";
  source: LogSource;
  /** `interrupted`: no end marker. Opening it checks the whole file. */
  state: "complete" | "interrupted";
  durationMs: number;
  rows: number;
  stop?: StopWhy;
  bytes: number;
  thisCar: boolean;
}

export interface SimRow {
  id: string;
  name: string;
  about: string;
  profile: string;
  seconds: number;
}

export interface LogListView {
  recordings: RecordingRow[];
  simulated: SimRow[];
  folderBytes: number;
  folderCapBytes: number;
  warning?: string;
  problems: string[];
}

export interface ProfileRow extends LogProfile {
  builtin: boolean;
}

export interface LogProfilesView {
  profiles: ProfileRow[];
  problems: string[];
  /** Where the owner's own profiles are read from. */
  file: string;
  limits: { budgetHz: number; minGapMs: number; maxHzPerSignal: number; maxSignals: number; capMB: number };
}

export interface SignalSummary {
  id: string;
  label: string;
  unit: string;
  module: number;
  did: number;
  basis: "guess" | "owner" | "read-on-car";
  count: number;
  noAnswer: number;
  refused: number;
  short: number;
  implausible: number;
  min?: number;
  max?: number;
  mean?: number;
  plannedHz: number;
  achievedHz?: number;
}

/** A recording opened for looking at. Never live: it is data from a file, and it says so in its banner. */
export interface LogReplayView {
  kind: "replay";
  banner: string;
  /** Where the readings came from when they were taken. */
  origin: LogSource;
  file: string;
  builtin: boolean;
  startedUtc: string;
  state: "complete" | "interrupted" | "damaged";
  problems: string[];
  profile: { id: string; name: string; status: "unverified" | "owner-verified"; description: string };
  durationMs: number;
  stop?: StopWhy;
  why?: string;
  warnings: string[];
  signals: SignalSummary[];
  series: SeriesView[];
  markers: { t: number; text: string }[];
  checks: LogCheckResult[];
  /** The checks as the profile defined them, so the screen can offer the limits for editing. */
  checkDefs: LogProfile["checks"];
}

export interface LogExportReply {
  ok: boolean;
  cancelled?: boolean;
  message: string;
  path?: string;
  rows?: number;
}

export const REPLAY_BANNER = "Replay of a recording. Not a live car. Nothing here is being read from a car now.";

export const bannerOf = (live: { source?: LogSource | undefined; running: boolean }): string =>
  !live.source ? "Not logging. Pick a profile and press Start." : `${live.running ? "Live" : "Ended"}: ${live.source === "car" ? "real car" : "practice car"}`;

export const ORIGIN_WORD: Record<LogSource, string> = {
  car: "real car",
  "practice-car": "practice car",
  "built-in-simulation": "built-in simulation (made up, not a car)",
};

export const replayBannerOf = (origin: LogSource, builtin: boolean): string =>
  builtin ? `${REPLAY_BANNER} This one is made up by the app to try the screens.` : `${REPLAY_BANNER} It was recorded from the ${ORIGIN_WORD[origin]}.`;

export const STOP_WORD: Record<StopWhy, { word: string; tone: Tone }> = {
  done: { word: "Finished", tone: "ok" },
  stopped: { word: "Stopped by you", tone: "ok" },
  job: { word: "Stopped for another job", tone: "warn" },
  silent: { word: "The car stopped answering", tone: "alert" },
  refused: { word: "Every signal was refused", tone: "alert" },
  busy: { word: "A module kept saying busy", tone: "warn" },
  cap: { word: "Size limit reached", tone: "warn" },
  disk: { word: "Could not be saved", tone: "alert" },
  link: { word: "Connection lost", tone: "alert" },
  blocked: { word: "Nothing could be asked", tone: "warn" },
};

export const VERDICT_WORD: Record<LogVerdict, { word: string; tone: Tone; icon: string }> = {
  pass: { word: "Within the limit", tone: "ok", icon: "check" },
  warn: { word: "Close to the limit", tone: "warn", icon: "info" },
  fail: { word: "Outside the limit", tone: "alert", icon: "alert" },
  "no-data": { word: "Not enough readings", tone: "neutral", icon: "info" },
};

export const QUALITY_WORD: Record<Quality, string> = {
  ok: "ok",
  implausible: "outside the usual range",
  short: "answer too short",
  refused: "module said no",
  "no-answer": "no answer",
};

export const STATE_WORD: Record<LogReplayView["state"], { word: string; tone: Tone }> = {
  complete: { word: "Complete", tone: "ok" },
  interrupted: { word: "Interrupted: no end marker", tone: "warn" },
  damaged: { word: "Damaged: partly shown", tone: "alert" },
};

export const PROFILE_STATUS_WORD = { unverified: "Not read on a real car yet", "owner-verified": "Marked as checked by you" } as const;

/** A number with its unit, as the profile named it. The unit always comes from the signal, never from the label. */
export function valueText(v: number | undefined, unit: string): string {
  if (v === undefined) return "no reading";
  const n = Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-GB") : String(Math.round(v * 100) / 100);
  return unit === "count" ? n : `${n} ${unit}`;
}

export function clockText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Real rate against planned, in words. */
export function rateText(v: { plannedHz: number; achievedHz: number; skipped?: string }): string {
  if (v.skipped) return `not asked: ${v.skipped}`;
  return `${v.achievedHz.toFixed(2)} per second (planned ${v.plannedHz.toFixed(2)})`;
}

/** Can this view ever be taken for a live car? Only a live view says it is live. A test holds this. */
export const isLiveView = (v: LogLiveView | LogReplayView): v is LogLiveView => v.kind === "live";

/** The icon tile for a signal, chosen by its unit. */
export function iconFor(unit: string): string {
  switch (unit) {
    case "V": case "A": return "battery";
    case "°C": return "thermometer";
    case "rpm": return "engine";
    case "kPa": case "hPa": case "bar": case "km/h": case "Nm": return "gauge";
    case "%": return "sliders";
    case "λ": return "pulse";
    case "L/h": case "mg/stroke": return "fuel";
    default: return "signal";
  }
}

export interface LimitField {
  key: "min" | "max" | "value" | "maxSpread" | "forS" | "withinS";
  label: string;
  unit: string;
}

/** The limits of one check the owner may edit, with words and units. */
export function limitFields(def: LogProfile["checks"][number], unitOf: (signal: string) => string): LimitField[] {
  if (def.kind === "within") {
    const u = unitOf(def.signal);
    return [...(def.min !== undefined ? [{ key: "min" as const, label: "Lowest allowed", unit: u }] : []), ...(def.max !== undefined ? [{ key: "max" as const, label: "Highest allowed", unit: u }] : []), { key: "forS" as const, label: "For how long", unit: "s" }];
  }
  if (def.kind === "reaches") return [{ key: "value", label: def.direction === "at-least" ? "Must reach" : "Must fall to", unit: unitOf(def.signal) }, { key: "withinS", label: "Within", unit: "s" }];
  return [{ key: "maxSpread", label: "Largest difference", unit: unitOf(def.signals[0] as string) }];
}

/** What a limit is now: the profile's own number. */
export function limitNow(def: LogProfile["checks"][number], key: LimitField["key"]): number | undefined {
  return (def as unknown as Record<string, number | undefined>)[key];
}

/** The edited limits as numbers. A field left empty is not an edit. Any text that is not a number is refused with a plain reason. */
export function parseLimits(defs: LogProfile["checks"], edits: Readonly<Record<string, Readonly<Record<string, string>>>>): { ok: true; limits: Record<string, Record<string, number>> } | { ok: false; why: string } {
  const limits: Record<string, Record<string, number>> = {};
  for (const def of defs) {
    const e = edits[def.id];
    if (!e) continue;
    for (const [k, t] of Object.entries(e)) {
      if (t.trim() === "") continue;
      const n = Number(t);
      if (!Number.isFinite(n)) return { ok: false, why: `"${t}" is not a number.` };
      (limits[def.id] ??= {})[k] = n;
    }
  }
  return { ok: true, limits };
}
