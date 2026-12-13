// What was read over OBD, kept in this browser until the car is registered. Pure.
import { decodeVin } from "../../../../core/src/vin.ts";
import type { Vehicle } from "../garage/garage.ts";
import type { CarReading } from "./session.ts";

export const READ_KEY = "opendiag.coder.obd-read";

/** An unregistered reading is only good for a short while. */
export const READ_TTL = 60 * 60 * 1000;

export interface ObdRead extends CarReading {
  carId: string;
  /** When the car was read, in ms. */
  at: number;
}

/** Only a saved car whose VIN is the one that was read can be finished later. */
export function readPending(raw: string | null | undefined, cars: readonly Vehicle[], now = Date.now()): ObdRead | undefined {
  try {
    const r = JSON.parse(raw ?? "null") as ObdRead | null;
    const count = (n: unknown) => n === null || Number.isInteger(n);
    if (!r || typeof r.vin !== "string" || !Number.isFinite(r.at) || now - r.at > READ_TTL || !count(r.stored) || !count(r.pending)) return undefined;
    return cars.some((c) => c.id === r.carId && c.vin === r.vin) ? r : undefined;
  } catch {
    return undefined;
  }
}

/** "bmw" can carry on, "other" cannot, "unknown" is a maker code this app does not list. */
export function vinMaker(vin: string): { kind: "bmw" | "other" | "unknown"; year?: number } {
  const r = decodeVin(vin);
  if (!r.ok) return { kind: "unknown" };
  const kind = !r.maker ? "unknown" : r.maker.make === "BMW" ? "bmw" : "other";
  const year = r.modelYear.usRuleYear;
  return { kind, ...(year === undefined ? {} : { year }) };
}
