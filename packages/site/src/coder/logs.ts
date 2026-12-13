// The log reader's data. The sensors are the standard ones OpenDiag knows how to decode; the
// readings here are made up, because a web page has no way to reach a car.
import { PIDS } from "../../../core/src/obd.ts";

export interface Signal {
  id: string;
  name: string;
  unit: string;
}

export const SIGNALS: readonly Signal[] = PIDS.map((p) => ({ id: `pid-${p.pid.toString(16).padStart(2, "0")}`, name: p.name, unit: p.unit }));

export const DEFAULT_SIGNALS = ["pid-0c", "pid-0d", "pid-05", "pid-42"];

// Middle value, swing and how fast it moves, per sensor.
const SHAPE: Record<string, readonly [number, number, number]> = {
  "pid-04": [34, 18, 0.7], "pid-05": [86, 3, 0.05], "pid-06": [1, 4, 1.3], "pid-07": [2, 1, 0.1], "pid-0b": [48, 22, 0.7],
  "pid-0c": [1750, 800, 0.45], "pid-0d": [52, 26, 0.2], "pid-0e": [14, 9, 0.9], "pid-0f": [27, 3, 0.08], "pid-10": [14, 9, 0.6],
  "pid-11": [21, 12, 0.8], "pid-1f": [0, 0, 0], "pid-2f": [62, 0.4, 0.02], "pid-33": [101, 0.3, 0.02], "pid-42": [14.1, 0.25, 0.3],
  "pid-46": [19, 0.5, 0.02], "pid-5c": [94, 2, 0.04],
};

/** One made-up reading `seconds` into a recording. The same time always gives the same value. */
export function simValue(id: string, seconds: number): number {
  if (id === "pid-1f") return Math.round(600 + seconds);
  const [mid, swing, speed] = SHAPE[id] ?? [0, 0, 0];
  const wave = Math.sin(seconds * speed + mid) * 0.8 + Math.sin(seconds * speed * 2.7 + swing) * 0.2;
  return Math.round((mid + swing * wave) * 100) / 100;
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

/** Every sensor that has any reading gets a column; a sensor added later leaves earlier cells empty. */
export function toCsv(samples: readonly Sample[]): string {
  const used = SIGNALS.filter((s) => samples.some((x) => s.id in x.values));
  const head = ["time", "seconds", ...used.map((s) => `${s.name} (${s.unit}) simulated`)];
  const rows = samples.map((x) => [new Date(x.at).toISOString(), x.seconds, ...used.map((s) => x.values[s.id] ?? "")]);
  return [head, ...rows].map((r) => r.join(",")).join("\n") + "\n";
}
