// The dashboard story in the home page hero, as a pure function of time: log, a fault appears, the cause is put right by hand,
// the code is cleared in the Mac app, the scan confirms it, and logging goes on. Every number is made up (lib/sim.ts):
// the same time always gives the same picture, nothing is random and nothing comes from a car. The picture says so.
import { makeSim } from "./sim.ts";

export const DASH_SEED = 7;
/** One whole story, then it starts again. Every page load starts at 0. */
export const CYCLE_MS = 18000;
/** The picture is redrawn this often, and the values change this often. */
export const FRAME_MS = 50;
export const VALUE_MS = 200;
/** The made-up engine runs this many times faster than real time, so there is something to watch. */
const SIM_SPEED = 2.5;
const SIM_FROM = 42;
export const DASH_W = 600;
export const DASH_H = 110;
export const LIMIT_V = 12.0;

export type Phase = "logging" | "fault" | "repair" | "clearing" | "cleared" | "resumed";
/** When each part of the story begins, in ms. */
export const PHASES: readonly { phase: Phase; at: number }[] = [
  { phase: "logging", at: 0 },
  { phase: "fault", at: 4500 },
  { phase: "repair", at: 7500 },
  { phase: "clearing", at: 9000 },
  { phase: "cleared", at: 12000 },
  { phase: "resumed", at: 14500 },
];
const startOf = (p: Phase): number => PHASES.find((x) => x.phase === p)!.at;
export const phaseAt = (ms: number): Phase => PHASES.reduce<Phase>((found, p) => (ms >= p.at ? p.phase : found), "logging");
/** The finished picture, shown without any movement when motion is reduced. */
export const STILL_MS = CYCLE_MS - 1;

const sim = makeSim(DASH_SEED);

export interface DashSample {
  volts: number;
  rpm: number;
  coolant: number;
  cabin: number;
  boost: number;
  trim: number;
  intake: number;
  oil: number;
}

/** The values `ms` into the story. The cabin sensor reads nothing (-40) from the fault until its plug is put right. */
export function dashAt(ms: number): DashSample {
  const t = SIM_FROM + (ms / 1000) * SIM_SPEED;
  const s = sim(t);
  const load = Math.max(0, s.rpm - 780) / 1500;
  const lost = ms >= startOf("fault") && ms < startOf("repair");
  return {
    volts: s.volts,
    rpm: s.rpm,
    coolant: s.coolant,
    cabin: lost ? -40 : 21.5 + Math.sin(t * 0.3) * 0.6,
    boost: load * 0.32 + Math.sin(t * 1.3) * 0.006,
    trim: Math.sin(t * 0.5 + 1) * 2.2 + Math.sin(t * 1.9) * 0.8,
    intake: 24 + 3 * (1 - Math.exp(-t / 90)) + Math.sin(t * 0.7) * 0.3,
    oil: 58 + 30 * (1 - Math.exp(-t / 60)) + Math.sin(t * 0.2) * 0.4,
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
  { key: "cabin", label: "Cabin temp", unit: "°C", digits: 0, tone: (v) => (v <= -40 ? "alert" : "ok") },
  { key: "boost", label: "Boost", unit: "bar", digits: 2, tone: () => "ok" },
  { key: "trim", label: "Fuel trim", unit: "%", digits: 1, tone: (v) => (Math.abs(v) > 10 ? "alert" : Math.abs(v) > 5 ? "warn" : "ok") },
  { key: "intake", label: "Intake air", unit: "°C", digits: 0, tone: () => "ok" },
  { key: "oil", label: "Oil temp", unit: "°C", digits: 0, tone: (v) => (v > 130 ? "alert" : "ok") },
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
  key: "rpm" | "volts" | "cabin";
  label: string;
  lo: number;
  hi: number;
}
export const TRACES: readonly TraceSpec[] = [
  { key: "rpm", label: "Engine speed", lo: -300, hi: 2600 },
  { key: "volts", label: "Battery", lo: 13.3, hi: 14.5 },
  { key: "cabin", label: "Cabin temp", lo: -45, hi: 70 },
];

const r1 = (n: number): number => Math.round(n * 10) / 10;
export const xAt = (ms: number): number => r1((Math.min(Math.max(ms, 0), CYCLE_MS) / CYCLE_MS) * DASH_W);

/** One trace as an SVG path from the start of the story up to `ms`. It grows to the right and starts over with the story. */
export function tracePathAt(spec: TraceSpec, ms: number): string {
  const out: string[] = [];
  for (let at = 0; at <= ms; at += VALUE_MS) {
    const y = DASH_H - ((dashAt(at)[spec.key] - spec.lo) / (spec.hi - spec.lo)) * DASH_H * 0.8 - DASH_H * 0.1;
    out.push(`${out.length === 0 ? "M" : "L"}${xAt(at)} ${r1(y)}`);
  }
  return out.join(" ");
}

/** The lowest battery voltage recorded from the start of the story up to `ms`. */
export function lowestVolts(ms: number): number {
  let low = Infinity;
  for (let at = 0; at <= ms; at += VALUE_MS) low = Math.min(low, dashAt(at).volts);
  return low;
}
export const testPassed = (ms: number): boolean => lowestVolts(ms) >= LIMIT_V;

export const CLEAR_STEPS = ["Copy saved", "Clearing", "Scanning again"] as const;

export interface Story {
  phase: Phase;
  /** The values on the tiles. They step every VALUE_MS. */
  values: DashSample;
  seconds: number;
  readings: number;
  /** A code is stored in the car: from the fault until the scan after clearing no longer finds it. */
  stored: boolean;
  /** How many of CLEAR_STEPS have started. */
  clearStep: number;
  /** The one line under the chart, and the smaller line under it. */
  tone: Tone;
  icon: string;
  title: string;
  note: string;
}

export function storyAt(ms: number): Story {
  const at = Math.min(Math.max(ms, 0), CYCLE_MS - 1);
  const q = at - (at % VALUE_MS);
  const phase = phaseAt(at);
  const clearStep = at < startOf("clearing") ? 0 : Math.min(CLEAR_STEPS.length, 1 + Math.floor((at - startOf("clearing")) / 1000));
  const pass = testPassed(q);
  const test = { tone: pass ? "ok" : "alert", icon: pass ? "checkCircle" : "alert" } as const;
  const battery = `Battery above ${LIMIT_V.toFixed(1)} V: ${pass ? "Passed" : "Failed"}`;
  const low = `Lowest ${lowestVolts(q).toFixed(1)} V`;
  const line: Pick<Story, "tone" | "icon" | "title" | "note"> = {
    logging: { ...test, title: battery, note: low },
    fault: { tone: "alert", icon: "alert", title: "Fault: cabin temperature sensor, no signal", note: "Climate module, sample code" },
    repair: { tone: "warn", icon: "wrench", title: "Sensor plug put back by hand", note: "The code stays stored until it is cleared" },
    clearing: { tone: "warn", icon: "refresh", title: "Clearing in OpenDiag Pro, the Mac app", note: "The web app only reads" },
    cleared: { tone: "ok", icon: "checkCircle", title: "Confirmed cleared: not found on a new scan", note: "A fault still there would come back" },
    resumed: { ...test, title: battery, note: `Logging again. ${low}` },
  }[phase] as Pick<Story, "tone" | "icon" | "title" | "note">;
  return {
    phase,
    values: dashAt(q),
    seconds: Math.floor(at / 1000),
    readings: (q / VALUE_MS) * TILES.length,
    stored: at >= startOf("fault") && at < startOf("cleared"),
    clearStep,
    ...line,
  };
}

/** Where the fault and the confirmed clear sit on the chart, once the story has reached them. */
export const marksAt = (ms: number): { key: "fault" | "cleared"; x: number }[] =>
  ([["fault", startOf("fault")], ["cleared", startOf("cleared")]] as const).filter(([, at]) => ms >= at).map(([key, at]) => ({ key, x: xAt(at) }));

/**
 * A clock that can pause. While running it calls `onTime` about every FRAME_MS with the time spent running.
 * Time spent paused does not count, so the story carries on from where it stopped.
 */
export function createDashClock(onTime: (elapsedMs: number) => void) {
  let base = 0;
  let since = 0;
  let id: ReturnType<typeof setInterval> | undefined;
  return {
    start() {
      if (id !== undefined) return;
      since = Date.now();
      id = setInterval(() => onTime(base + Date.now() - since), FRAME_MS);
    },
    stop() {
      if (id === undefined) return;
      base += Date.now() - since;
      clearInterval(id);
      id = undefined;
    },
  };
}

export const DASH_ALT =
  "A moving sample of the OpenDiag dashboard in practice mode. Eight live values and a growing data log run. Then a climate sensor fault appears, the sensor plug is put back by hand, the code is cleared in the Mac app, a new scan confirms it, and logging goes on. Sample data, not from a car.";
