// The cars the reader has added. Kept in this browser only. Pure apart from the storage handed in.
import { decodeVin } from "../../../core/src/vin.ts";
import { DEFAULT_CODE } from "../lib/carphoto.ts";
import type { Chassis } from "../lib/cars.ts";

export const FUELS = [["petrol", "Petrol"], ["diesel", "Diesel"], ["hybrid", "Hybrid"], ["electric", "Electric"]] as const;
/** What the reader says is on the engine computer. Nothing here can detect it. */
export const TUNES = [["stock", "Stock"], ["stage1", "Stage 1"], ["stage2", "Stage 2"], ["unsure", "Not sure"]] as const;
export type Fuel = (typeof FUELS)[number][0];
export type Tune = (typeof TUNES)[number][0];

export interface Vehicle {
  id: string;
  code: string;
  /** The badge on the car, such as 320i. */
  model: string;
  year: number;
  fuel: Fuel;
  tune: Tune;
  vin?: string;
}

/** The made-up car every visitor starts with. Its VIN is the one the repo's tests use. */
export const DEMO: Vehicle = { id: "demo", code: DEFAULT_CODE, model: "320i", year: 2017, fuel: "petrol", tune: "stock", vin: "WBA00000000000001" };

export const GARAGE_KEY = "opendiag.coder.garage";

export interface Garage {
  cars: Vehicle[];
  current: string;
}

const isVehicle = (x: unknown, codes: readonly string[]): x is Vehicle => {
  const v = x as Vehicle | null;
  return !!v && typeof v.id === "string" && v.id !== DEMO.id && codes.includes(v.code) && typeof v.model === "string" && v.model.length <= 20
    && Number.isInteger(v.year) && FUELS.some(([f]) => f === v.fuel) && TUNES.some(([t]) => t === v.tune) && (v.vin === undefined || typeof v.vin === "string");
};

/** Damaged entries are dropped. The demo car is only listed until a real one is added. */
export function readGarage(raw: string | null | undefined, codes: readonly string[]): Garage {
  let data: { cars?: unknown; current?: unknown } = {};
  try {
    data = (JSON.parse(raw ?? "{}") ?? {}) as typeof data;
  } catch {
    // Unreadable: start again with the demo car.
  }
  const own = Array.isArray(data.cars) ? data.cars.filter((c): c is Vehicle => isVehicle(c, codes)) : [];
  const cars = own.length ? own : [DEMO];
  return { cars, current: cars.find((c) => c.id === data.current)?.id ?? cars[0]!.id };
}

export const writeGarage = (g: Garage): string => JSON.stringify({ cars: g.cars.filter((c) => c.id !== DEMO.id), current: g.current });

/** The years a chassis was sold, newest first. */
export function chassisYears(c: Chassis, thisYear: number): number[] {
  const to = c.years.to ?? thisYear;
  return Array.from({ length: to - c.years.from + 1 }, (_, i) => to - i);
}

export interface VinRead {
  vin: string;
  /** Why it cannot be used. */
  problem?: string;
  year?: number;
}

/** Offline: the maker and, where the US rule applies, the model year. The chassis is not in it. */
export function readVin(input: string): VinRead {
  const r = decodeVin(input);
  if (!r.ok) return { vin: r.vin, problem: `Check it: ${r.problems.join("; ")}.` };
  if (r.maker && r.maker.make !== "BMW") return { vin: r.vin, problem: "That VIN is not a BMW. Only BMW is supported so far." };
  const year = r.modelYear.usRuleYear;
  return { vin: r.vin, ...(year === undefined ? {} : { year }) };
}
