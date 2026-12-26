// The live dashboard picture in the home page hero. Every value comes from a small seeded simulation (lib/sim.ts):
// the same time always gives the same numbers, nothing is random and nothing comes from a car. The picture says so.
import { makeSim } from "./sim.ts";

export const DASH_SEED = 7;
/** The recording clock starts here, so the first paint (and the static picture under reduced motion) reads 00:42. */
export const DASH_START = 42;
/** Values change once a second. */
export const TICK_MS = 1000;
/** The trace moves about 30 times a second. */
export const FRAME_MS = 33;
export const DASH_W = 600;
export const DASH_H = 110;
export const WINDOW_S = 60;
export const PPS = DASH_W / WINDOW_S;
const STEP_S = 0.5;
export const LIMIT_V = 12.0;

const sim = makeSim(DASH_SEED);

export interface DashSample {
  rpm: number;
  coolant: number;
  volts: number;
  boost: number;
  trim: number;
  intake: number;
}

export function dashAt(t: number): DashSample {
  const s = sim(t);
  const load = Math.max(0, s.rpm - 780) / 1500;
  return {
    rpm: s.rpm,
    coolant: s.coolant,
    volts: s.volts,
    boost: load * 0.32 + Math.sin(t * 1.3) * 0.006,
    trim: Math.sin(t * 0.5 + 1) * 2.2 + Math.sin(t * 1.9) * 0.8,
    intake: 24 + 3 * (1 - Math.exp(-t / 90)) + Math.sin(t * 0.7) * 0.3,
  };
}

export type Tone = "ok" | "warn" | "alert";

export interface TileSpec {
  key: keyof DashSample;
  label: string;
  unit: string;
  digits: number;
  tone: (v: number) => Tone;
}

export const TILES: readonly TileSpec[] = [
  { key: "volts", label: "Battery", unit: "V", digits: 1, tone: (v) => (v < LIMIT_V ? "alert" : v < 12.4 ? "warn" : "ok") },
  { key: "rpm", label: "Engine speed", unit: "rpm", digits: 0, tone: () => "ok" },
  { key: "coolant", label: "Coolant temp", unit: "°C", digits: 0, tone: (v) => (v > 110 ? "alert" : v > 100 ? "warn" : "ok") },
  { key: "boost", label: "Boost", unit: "bar", digits: 2, tone: () => "ok" },
  { key: "trim", label: "Fuel trim", unit: "%", digits: 1, tone: (v) => (Math.abs(v) > 10 ? "alert" : Math.abs(v) > 5 ? "warn" : "ok") },
  { key: "intake", label: "Intake air", unit: "°C", digits: 0, tone: () => "ok" },
];

export function formatTile(spec: Pick<TileSpec, "digits">, v: number): string {
  const s = v.toFixed(spec.digits);
  return s === "-0" || /^-0\.0+$/.test(s) ? s.slice(1) : s;
}

/** Whole seconds as mm:ss. */
export function clockText(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export interface TraceSpec {
  key: "rpm" | "volts";
  label: string;
  lo: number;
  hi: number;
}
export const TRACES: readonly TraceSpec[] = [
  { key: "rpm", label: "Engine speed", lo: 500, hi: 2600 },
  { key: "volts", label: "Battery", lo: 13.5, hi: 14.5 },
];

const r1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * One trace as an SVG path, from WINDOW_S seconds before `tick` to two seconds after it.
 * x = 0 is the left edge of the picture at the moment `tick` starts. The part after `tick` waits off the right edge and slides in.
 */
export function tracePathAt(spec: TraceSpec, tick: number): string {
  const from = tick - WINDOW_S;
  const out: string[] = [];
  for (let s = from; s <= tick + 2 + 1e-9; s += STEP_S) {
    const v = dashAt(s)[spec.key];
    const y = DASH_H - ((v - spec.lo) / (spec.hi - spec.lo)) * DASH_H * 0.8 - DASH_H * 0.1;
    out.push(`${out.length === 0 ? "M" : "L"}${r1((s - from) * PPS)} ${r1(y)}`);
  }
  return out.join(" ");
}

/** The lowest battery voltage in the last WINDOW_S seconds up to `tick`. */
export function lowestVolts(tick: number): number {
  let low = Infinity;
  for (let s = Math.max(0, tick - WINDOW_S); s <= tick + 1e-9; s += STEP_S) low = Math.min(low, dashAt(s).volts);
  return low;
}
export const testPassed = (tick: number): boolean => lowestVolts(tick) >= LIMIT_V;

export interface Frame {
  tick: number;
  /** 0 up to just under 1: how far into the current second we are. */
  frac: number;
}
export const frameAt = (elapsedMs: number): Frame => {
  const e = Math.max(0, elapsedMs) / TICK_MS;
  const whole = Math.floor(e);
  return { tick: DASH_START + whole, frac: e - whole };
};

/**
 * A clock that can pause. While running it calls `onFrame` about every FRAME_MS. Time spent paused does not count,
 * so the picture carries on from where it stopped.
 */
export function createDashClock(onFrame: (f: Frame) => void) {
  let base = 0;
  let since = 0;
  let id: ReturnType<typeof setInterval> | undefined;
  return {
    start() {
      if (id !== undefined) return;
      since = Date.now();
      id = setInterval(() => onFrame(frameAt(base + Date.now() - since)), FRAME_MS);
    },
    stop() {
      if (id === undefined) return;
      base += Date.now() - since;
      clearInterval(id);
      id = undefined;
    },
  };
}

export const FAULT_SUMMARY = [
  { module: "ACSM", what: "Airbag", count: "1 fault", tone: "alert" },
  { module: "FEM", what: "Body", count: "1 note", tone: "warn" },
] as const;

export const DASH_ALT =
  "A sample of the OpenDiag dashboard in practice mode: six live value tiles for battery, engine speed, coolant, boost, fuel trim and intake air, a moving trace that is being recorded, a result line saying the battery test passed, and a short fault summary. Sample data, not from a car.";
