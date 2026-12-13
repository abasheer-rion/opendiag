/**
 * Live gauges and their recording, with no screen and no file access. A reading that did not arrive
 * is left empty and marked, never filled in with the last one.
 */
import { LIVE_PIDS } from "./car-state.ts";
import { isSensor, sensorInfo } from "./sensors.ts";

export interface Gauge {
  pid: number;
  name: string;
  unit: string;
  /** Ends of the bar on screen. Not limits of any car. */
  min: number;
  max: number;
  decimals: number;
}

const RANGE: Record<number, [number, number, number]> = {
  0x04: [0, 100, 1],
  0x05: [-40, 130, 0],
  0x0c: [0, 8000, 0],
  0x0d: [0, 260, 0],
  0x0f: [-40, 80, 1],
  0x11: [0, 100, 1],
  0x42: [8, 16, 1],
};

/** Bar ends by unit, for sensors with no range of their own. */
const UNIT_RANGE: Record<string, [number, number, number]> = { "%": [0, 100, 1], "°C": [-40, 215, 0], kPa: [0, 255, 0], V: [0, 16, 2], "λ": [0, 2, 3], km: [0, 100_000, 0], rpm: [0, 8000, 0] };

export function gaugeFor(pid: number): Gauge {
  const s = sensorInfo(pid);
  const [min, max, decimals] = RANGE[pid] ?? UNIT_RANGE[s.unit] ?? [0, 255, 1];
  return { ...s, min, max, decimals };
}

/** The gauges shown until the person chooses. */
export const GAUGES: readonly Gauge[] = Object.freeze(LIVE_PIDS.map(gaugeFor));

/** The chosen gauges, in the order they were chosen. Unknown or repeated values are dropped. */
export function pickGauges(pids: readonly unknown[]): Gauge[] {
  return [...new Set(pids)].flatMap((p) => (typeof p === "number" && isSensor(p) ? [gaugeFor(p)] : []));
}

export const STALE_MS = 2_000;
export const STOPPED_MS = 10_000;
export type Freshness = "live" | "stale" | "stopped";

export function freshness(at: number, now: number): Freshness {
  const age = now - at;
  return age > STOPPED_MS ? "stopped" : age > STALE_MS ? "stale" : "live";
}

/** One hour at two readings a second. */
export const MAX_ROWS = 7_200;

interface Sample {
  at: number;
  values: (number | undefined)[];
}

export class Recording {
  readonly gauges: readonly Gauge[];
  private readonly samples: Sample[] = [];
  private readonly maxRows: number;

  constructor(gauges: readonly Gauge[], maxRows = MAX_ROWS) {
    this.gauges = [...gauges];
    this.maxRows = maxRows;
  }

  get rows(): number {
    return this.samples.length;
  }

  get full(): boolean {
    return this.samples.length >= this.maxRows;
  }

  get startedAt(): number | undefined {
    return this.samples[0]?.at;
  }

  /** One read of the car at time `at`. Gauges missing from `values` did not answer. Ignored when full. */
  add(at: number, values: ReadonlyMap<number, number>): void {
    if (!this.full) this.samples.push({ at, values: this.gauges.map((g) => values.get(g.pid)) });
  }

  toCsv(): string {
    const head = ["time_utc", "seconds", ...this.gauges.flatMap((g) => [`${g.name} (${g.unit})`, `${g.name} status`])];
    const start = this.startedAt ?? 0;
    const lines = this.samples.map((s) =>
      [new Date(s.at).toISOString(), ((s.at - start) / 1000).toFixed(1), ...s.values.flatMap((v) => (v === undefined ? ["", "no answer"] : [String(v), "ok"]))].join(","),
    );
    return [head.join(","), ...lines].join("\n") + "\n";
  }
}
