// What the Overview's two list tiles show. Pure.
import type { DtcDetail } from "../../../../core/src/dtc-detail.ts";
import type { ScanRecord } from "../car/scan.ts";
import { exactCode, meaning, type CodeText } from "../scan/results.ts";
import { readingsFor, RECENT_DAYS } from "../service/estimate.ts";
import { sortLog, type LogEntry } from "../service/log.ts";
import { addMonths, dayNumber, serviceItem, serviceLevel, serviceState, SERVICE_ITEMS, todayDay, urgency, type ServiceLevel } from "../service/service.ts";

export interface ServiceRow {
  key: string;
  name: string;
  /** Absent when there is nothing to judge it by. */
  level?: ServiceLevel;
  /** Said instead of a level. */
  note?: string;
}

export const LEVEL_WORD: Record<ServiceLevel, string> = { ok: "OK", soon: "Due soon", overdue: "Overdue" };

/** The demo car's three most urgent items. */
export function demoService(values: Readonly<Record<string, number>>, today = todayDay()): ServiceRow[] {
  return SERVICE_ITEMS.map((item) => ({ item, s: serviceState(item, values, today) }))
    .sort((a, b) => urgency(a.s.kmLeft, a.s.daysLeft) - urgency(b.s.kmLeft, b.s.daysLeft))
    .slice(0, 3)
    .map(({ item, s }) => ({ key: item.id, name: item.name, level: s.level }));
}

/** The kinds the log offers that have a usual interval. Tyres, batteries and typed-in work have none. */
const USUAL: Readonly<Record<string, string>> = { "Oil change": "svc-oil", Brakes: "svc-brake-front", "Spark plugs": "svc-plugs", Filters: "svc-microfilter", Inspection: "svc-check" };

/** The owner's car: only what they logged, the latest of each kind, judged against the usual interval. */
export function ownService(car: { id: string; vin?: string }, cars: number, entries: readonly LogEntry[], scans: readonly ScanRecord[], today = todayDay()): ServiceRow[] {
  const mine = sortLog(entries.filter((e) => (e.car === undefined ? cars <= 1 : e.car === car.id)));
  const known = readingsFor(car, cars, entries, scans);
  const now = known.length ? Math.max(...known.map((r) => r.km)) : undefined;
  // An old mileage can show that work is due, never that it is not: the car has been driven since.
  const fresh = known.some((r) => dayNumber(r.date) >= today - RECENT_DAYS);
  const seen = new Set<string>();
  const rows: (ServiceRow & { rank: number })[] = [];
  for (const e of mine) {
    if (seen.has(e.what)) continue;
    seen.add(e.what);
    const item = serviceItem(USUAL[e.what] ?? "");
    const left = item?.km === undefined || e.km === undefined || e.kmGuess || now === undefined ? undefined : e.km + item.km - now;
    const kmLeft = left !== undefined && !fresh && serviceLevel(left, undefined) === "ok" ? undefined : left;
    const daysLeft = item?.months === undefined ? undefined : addMonths(dayNumber(e.date), item.months) - today;
    const judged = kmLeft !== undefined || daysLeft !== undefined;
    rows.push({ key: e.id, name: e.what, rank: judged ? urgency(kmLeft, daysLeft) : Infinity, ...(judged ? { level: serviceLevel(kmLeft, daysLeft) } : { note: e.date }) });
  }
  return rows.sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank)).slice(0, 3).map(({ rank: _, ...row }) => row);
}

export interface FaultRow {
  key: string;
  code: string;
  text?: string;
}

export const MAX_FAULTS = 7;
/** Rows the tile has room for. */
export const SHOWN_FAULTS = 3;

/** Codes the last scan actually read: the engine computer's stored list, then the other computers. */
export function scanFaults(scan: ScanRecord | undefined, table: CodeText): FaultRow[] {
  if (!scan) return [];
  const all: DtcDetail[] = [...(scan.engine.stored ?? []), ...scan.modules.list.flatMap((m) => m.faults ?? [])];
  const rows = new Map<string, FaultRow>();
  for (const d of all) {
    const key = `${d.module}:${exactCode(d)}`;
    const text = meaning(d, table) ?? d.module;
    rows.set(key, { key, code: exactCode(d), text });
  }
  return [...rows.values()].slice(0, MAX_FAULTS);
}

/** The rows to draw after `step` climbs: the one leaving the top, then the ones in view. A short list stands still. */
export function ladderRows<T>(list: readonly T[], step: number): T[] {
  if (list.length < SHOWN_FAULTS) return [...list];
  return Array.from({ length: SHOWN_FAULTS + 1 }, (_, i) => list[(step + i + list.length - 1) % list.length]!);
}
