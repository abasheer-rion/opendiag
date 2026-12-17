// What to suggest in the mileage field, from readings already on this device. Pure.
import { dayNumber } from "./service.ts";
import { isDate, localDate } from "../records/vault.ts";
import type { LogEntry } from "./log.ts";
import type { ScanRecord } from "../car/scan.ts";

export interface Reading {
  /** YYYY-MM-DD. */
  date: string;
  km: number;
}

/**
 * "estimate": a reading from not long ago, moved on at the car's own rate when two readings give one.
 * "last": the newest reading, but it is old. "none": nothing to go on.
 */
export type Suggestion = { kind: "estimate" | "last"; km: number } | { kind: "none" };

/** Older than this, a reading is no basis for an estimate. */
export const RECENT_DAYS = 120;
/** Two readings closer together than this say little about how much the car is driven. */
const MIN_SPAN_DAYS = 14;
const RATE_WINDOW_DAYS = 730;
/** More than this a day is more likely a typo than driving. */
const MAX_KM_PER_DAY = 500;

export function estimateMileage(readings: readonly Reading[], date: string): Suggestion {
  if (!isDate(date)) return { kind: "none" };
  const day = dayNumber(date);
  // Readings from after the service date are no guide to the mileage on that day.
  const past = readings
    .filter((r) => isDate(r.date) && Number.isFinite(r.km) && r.km > 0 && dayNumber(r.date) <= day)
    .map((r) => ({ day: dayNumber(r.date), km: r.km }))
    .sort((a, b) => a.day - b.day || a.km - b.km);
  const last = past.at(-1);
  if (!last) return { kind: "none" };
  const age = day - last.day;
  if (age > RECENT_DAYS) return { kind: "last", km: Math.round(last.km) };
  const first = past.find((r) => last.day - r.day <= RATE_WINDOW_DAYS && last.day - r.day >= MIN_SPAN_DAYS);
  const rate = first ? (last.km - first.km) / (last.day - first.day) : 0;
  if (!(rate > 0 && rate <= MAX_KM_PER_DAY)) return { kind: "estimate", km: Math.round(last.km) };
  return { kind: "estimate", km: Math.round(last.km + rate * age) };
}

/**
 * The readings that belong to one car: its service entries and its saved scans, matched by VIN.
 * An entry from before entries named their car counts only when there is one car it could be.
 */
export function readingsFor(
  car: { id: string; vin?: string } | undefined,
  cars: number,
  entries: readonly LogEntry[],
  scans: readonly ScanRecord[],
): Reading[] {
  const out: Reading[] = [];
  for (const e of entries) {
    if (e.km === undefined || e.kmGuess) continue;
    if (e.car === undefined ? cars <= 1 : e.car === car?.id) out.push({ date: e.date, km: e.km });
  }
  for (const s of scans) {
    const km = s.odometer?.km;
    const at = new Date(s.started);
    if (s.simulated || !car?.vin || s.vin !== car.vin || typeof km !== "number" || Number.isNaN(at.getTime())) continue;
    out.push({ date: localDate(at), km });
  }
  return out;
}
