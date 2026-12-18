// The log reader's data. The sensors are the standard ones OpenDiag knows how to decode; the
// readings here are made up, because a web page has no way to reach a car.
import { PIDS } from "../../../../core/src/obd.ts";
import { convert, unitName, type Units } from "../settings/units.ts";

export interface Signal {
  id: string;
  name: string;
  unit: string;
}

/** Worked out from intake pressure and air pressure, not a sensor of its own. */
const BOOST: Signal = { id: "boost", name: "Boost", unit: "psi" };

/** Air to fuel ratio, 1 being a perfect burn. Lower is richer, as under boost. */
const LAMBDA: Signal = { id: "lambda", name: "Lambda", unit: "λ" };

export const SIGNALS: readonly Signal[] = [...PIDS.map((p) => ({ id: `pid-${p.pid.toString(16).padStart(2, "0")}`, name: p.name, unit: p.unit })), BOOST, LAMBDA];

export const signal = (id: string): Signal => SIGNALS.find((s) => s.id === id)!;

/** How the channels are laid out in the viewer, one chart per group. */
export const CHANNEL_GROUPS: readonly { name: string; ids: readonly string[] }[] = [
  { name: "Driver request", ids: ["pid-11", "pid-04", "pid-0c", "pid-0d"] },
  { name: "Boost and air", ids: ["boost", "pid-0b", "pid-33", "pid-10"] },
  { name: "Ignition and fuel", ids: ["lambda", "pid-0e", "pid-06", "pid-07"] },
  { name: "Temperatures", ids: ["pid-05", "pid-5c", "pid-0f", "pid-46"] },
  { name: "Car", ids: ["pid-42", "pid-2f", "pid-1f"] },
];

// Middle value, swing and how fast it moves, per sensor.
const SHAPE: Record<string, readonly [number, number, number]> = {
  "pid-04": [34, 18, 0.7], "pid-05": [86, 3, 0.05], "pid-06": [1, 4, 1.3], "pid-07": [2, 1, 0.1], "pid-0b": [48, 22, 0.7],
  "pid-0c": [1750, 800, 0.45], "pid-0d": [52, 26, 0.2], "pid-0e": [14, 9, 0.9], "pid-0f": [27, 3, 0.08], "pid-10": [14, 9, 0.6],
  "pid-11": [21, 12, 0.8], "pid-1f": [0, 0, 0], "pid-2f": [62, 0.4, 0.02], "pid-33": [101, 0.3, 0.02], "pid-42": [14.1, 0.25, 0.3],
  "pid-46": [19, 0.5, 0.02], "pid-5c": [94, 2, 0.04], lambda: [1, 0.08, 1.1],
};

/** One made-up reading `seconds` into a recording. The same time always gives the same value. */
export function simValue(id: string, seconds: number): number {
  if (id === "pid-1f") return Math.round(600 + seconds);
  if (id === "boost") return Math.round((simValue("pid-0b", seconds) - simValue("pid-33", seconds)) * 14.5038) / 100;
  const [mid, swing, speed] = SHAPE[id] ?? [0, 0, 0];
  const wave = Math.sin(seconds * speed + mid) * 0.8 + Math.sin(seconds * speed * 2.7 + swing) * 0.2;
  const step = id === "pid-0c" || id === "pid-0d" ? 1 : id === "lambda" ? 100 : 10;
  return Math.round((mid + swing * wave) * step) / step;
}

export interface Sample {
  /** Milliseconds since 1970. */
  at: number;
  seconds: number;
  values: Record<string, number>;
}

/** Thirty minutes at two a second. The oldest go first. */
export const MAX_SAMPLES = 3600;

export function takeSample(ids: readonly string[], startedAt: number, at: number): Sample {
  const seconds = Math.round((at - startedAt) / 100) / 10;
  return { at, seconds, values: Object.fromEntries(ids.map((id) => [id, simValue(id, seconds)])) };
}

export const addSample = (samples: readonly Sample[], s: Sample): Sample[] => [...samples.slice(-(MAX_SAMPLES - 1)), s];

/** One reading in the reader's unit, or blank. */
export const shownValue = (id: string, v: number | undefined, u?: Units): number | "" => (v === undefined ? "" : convert(v, signal(id).unit, u).value);

/** Every sensor that has any reading gets a column; a sensor added later leaves earlier cells empty. */
export function toCsv(samples: readonly Sample[], u?: Units): string {
  const used = SIGNALS.filter((s) => samples.some((x) => s.id in x.values));
  const head = ["time", "seconds", ...used.map((s) => `${s.name} (${unitName(s.unit, u)}) simulated`)];
  const rows = samples.map((x) => [new Date(x.at).toISOString(), x.seconds, ...used.map((s) => shownValue(s.id, x.values[s.id], u))]);
  return [head, ...rows].map((r) => r.join(",")).join("\n") + "\n";
}

/** Lowest and highest reading of one channel. */
export function range(samples: readonly Sample[], id: string): readonly [number, number] | undefined {
  let lo = Infinity, hi = -Infinity;
  for (const x of samples) {
    const v = x.values[id];
    if (v === undefined) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return lo <= hi ? [lo, hi] : undefined;
}

/** The reading closest to a time, for the cursor. */
export function indexAt(samples: readonly Sample[], seconds: number): number {
  let best = 0;
  for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i]!.seconds - seconds) <= Math.abs(samples[best]!.seconds - seconds)) best = i;
  return best;
}

export const PLOT_W = 1000;
export const PLOT_H = 100;

/** Where a reading sits in the plot. Every channel is scaled to its own range, as units differ. */
export function place(samples: readonly Sample[], id: string, i: number, span: readonly [number, number]): readonly [number, number] {
  const first = samples[0]!.seconds, length = samples.at(-1)!.seconds - first;
  const x = length ? ((samples[i]!.seconds - first) / length) * PLOT_W : 0;
  const y = span[1] === span[0] ? PLOT_H / 2 : PLOT_H - 4 - ((samples[i]!.values[id]! - span[0]) / (span[1] - span[0])) * (PLOT_H - 8);
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

export function linePath(samples: readonly Sample[], id: string): string {
  const span = range(samples, id);
  if (!span) return "";
  let d = "";
  samples.forEach((x, i) => { if (id in x.values) d += `${d ? "L" : "M"}${place(samples, id, i, span).join(" ")}`; });
  return d;
}

export interface SavedLog {
  /** When it started, in milliseconds since 1970. */
  at: number;
  samples: Sample[];
}

export const LOGS_KEY = "opendiag.coder.datalogs";
export const MAX_LOGS = 5;

export const addLog = (logs: readonly SavedLog[], log: SavedLog): SavedLog[] => [log, ...logs].slice(0, MAX_LOGS);

/** Saved logs from storage. Anything that is not the expected shape is left out. */
export function readLogs(text: string | null): SavedLog[] {
  try {
    const data: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(data)) return [];
    const good = (s: Sample) => typeof s?.at === "number" && typeof s.seconds === "number" && typeof s.values === "object" && s.values !== null && Object.values(s.values).every((v) => typeof v === "number");
    return (data as SavedLog[]).filter((l) => typeof l?.at === "number" && Array.isArray(l.samples) && l.samples.length > 0 && l.samples.every(good)).slice(0, MAX_LOGS);
  } catch {
    return [];
  }
}

/** Shown first on the dashboard, and what is chosen until the reader picks something else. */
export const GAUGES = ["pid-0c", "boost", "lambda", "pid-0b", "pid-10", "pid-0f", "pid-05", "pid-5c", "pid-11", "pid-04", "pid-0e", "pid-06", "pid-07", "pid-0d", "pid-42"];

export const SELECTION_KEY = "opendiag.coder.datalog.sensors";

/** Chosen sensors, put in the order the dashboard shows them. */
export const orderIds = (ids: readonly string[]): string[] => {
  const rank = (id: string) => (GAUGES.includes(id) ? GAUGES.indexOf(id) : GAUGES.length + SIGNALS.findIndex((s) => s.id === id));
  return SIGNALS.map((s) => s.id).filter((id) => ids.includes(id)).sort((a, b) => rank(a) - rank(b));
};

/** The saved choice of sensors. Unknown ids are dropped; nothing usable gives the usual set. */
export function readSelection(text: string | null): string[] {
  try {
    const data: unknown = JSON.parse(text ?? "null");
    const ids = Array.isArray(data) ? orderIds(data.filter((v): v is string => typeof v === "string")) : [];
    return ids.length ? ids : orderIds(GAUGES);
  } catch {
    return orderIds(GAUGES);
  }
}

/** Dial: 240 degrees, open at the bottom. */
const DIAL = { cx: 50, cy: 50, r: 40, from: 150, sweep: 240 };

function arcAt(angle: number): string {
  const a = (angle * Math.PI) / 180;
  return `${Math.round((DIAL.cx + DIAL.r * Math.cos(a)) * 10) / 10} ${Math.round((DIAL.cy + DIAL.r * Math.sin(a)) * 10) / 10}`;
}

/** The arc of a dial, filled to `share` (0 to 1). Empty when there is nothing to draw. */
export function dialPath(share: number): string {
  const s = Math.min(1, Math.max(0, share)) * DIAL.sweep;
  if (s < 1) return "";
  return `M${arcAt(DIAL.from)}A${DIAL.r} ${DIAL.r} 0 ${s > 180 ? 1 : 0} 1 ${arcAt(DIAL.from + s)}`;
}

/** The low and high end of a dial: the sensor's usual swing, or what was recorded when it has none. */
export function dialScale(id: string, samples: readonly Sample[]): readonly [number, number] {
  const shape = SHAPE[id];
  if (shape && shape[1] > 0) return [shape[0] - shape[1] * 1.2, shape[0] + shape[1] * 1.2];
  const seen = range(samples, id);
  if (!seen) return [0, 1];
  const pad = Math.max((seen[1] - seen[0]) * 0.25, 1);
  return [seen[0] - pad, seen[1] + pad];
}

export const dialShare = (v: number | undefined, scale: readonly [number, number]): number => (v === undefined ? 0 : Math.min(1, Math.max(0, (v - scale[0]) / (scale[1] - scale[0]))));
