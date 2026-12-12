// A tiny deterministic engine simulation for the drawn demo. Same seed and same time always give the same numbers.
// Nothing here talks to a car. The values are invented.

/** Small seeded random number generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Reading {
  rpm: number;
  coolant: number;
  volts: number;
}

export interface GaugeSpec {
  key: keyof Reading;
  label: string;
  unit: string;
  min: number;
  max: number;
  digits: number;
}

export const GAUGES: readonly GaugeSpec[] = [
  { key: "rpm", label: "Engine speed", unit: "rpm", min: 0, max: 4000, digits: 0 },
  { key: "coolant", label: "Coolant", unit: "C", min: 40, max: 120, digits: 0 },
  { key: "volts", label: "Battery", unit: "V", min: 11, max: 15, digits: 1 },
];

/** Returns a function from seconds to a reading. Idle with slow wander and an occasional rev, coolant warming up, steady charging voltage. */
export function makeSim(seed: number): (tSec: number) => Reading {
  const r = rng(seed);
  const ph = Array.from({ length: 6 }, () => r() * Math.PI * 2);
  const revAt = 6 + r() * 3;
  return (t) => {
    const wander = Math.sin(t * 1.7 + ph[0]!) * 22 + Math.sin(t * 0.63 + ph[1]!) * 38 + Math.sin(t * 5.3 + ph[2]!) * 7;
    const rev = Math.exp(-(((t % 14) - revAt) ** 2) / 1.6) * 1500;
    const warm = 1 - Math.exp(-t / 40);
    return {
      rpm: Math.max(0, 780 + wander + rev),
      coolant: 64 + 26 * warm + Math.sin(t * 0.4 + ph[3]!) * 0.5,
      volts: 14.05 + Math.sin(t * 0.9 + ph[4]!) * 0.12 - rev / 1500 * 0.2 + Math.sin(t * 3.1 + ph[5]!) * 0.03,
    };
  };
}

/** 0 to 1 position of a value between the gauge's own min and max. */
export function fraction(spec: Pick<GaugeSpec, "min" | "max">, v: number): number {
  const f = (v - spec.min) / (spec.max - spec.min);
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

/** Needle angle in degrees, from -90 (left) to 90 (right). */
export function needleAngle(spec: Pick<GaugeSpec, "min" | "max">, v: number): number {
  return -90 + fraction(spec, v) * 180;
}

export function formatValue(spec: Pick<GaugeSpec, "digits">, v: number): string {
  return v.toFixed(spec.digits);
}

/** The last `n` samples, `stepSec` apart, ending at `tSec`. Used for the static trace under reduced motion. */
export function trace(sim: (t: number) => Reading, key: keyof Reading, tSec: number, n: number, stepSec: number): number[] {
  return Array.from({ length: n }, (_, i) => sim(Math.max(0, tSec - (n - 1 - i) * stepSec))[key]);
}

/** SVG polyline points for a trace inside a w by h box. */
export function sparkPoints(spec: Pick<GaugeSpec, "min" | "max">, values: readonly number[], w: number, h: number): string {
  const n = Math.max(values.length - 1, 1);
  return values.map((v, i) => `${((i / n) * w).toFixed(1)},${((1 - fraction(spec, v)) * (h - 2) + 1).toFixed(1)}`).join(" ");
}
