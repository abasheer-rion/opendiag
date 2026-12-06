/**
 * Opt-in online VIN lookup at NHTSA vPIC. The caller passes in `fetch`, so nothing here can
 * reach the network on its own. The serial number is never sent, and nothing is cached.
 * See docs/research/sprint/rd9-vin-decoding.md.
 */
import { normalizeVin, vinProblems } from "./vin.ts";

const VPIC_BASE = "https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/";

export type VpicFetch = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class VpicError extends Error {
  override name = "VpicError";
}

export interface VpicQuery {
  /** The only part of the VIN that leaves the computer. */
  sent: string;
  url: string;
}

/**
 * Positions 1-8, "*", positions 10-11. Positions 12-17 (serial) stay here. The check digit is
 * starred too because it is calculated from the serial; vPIC documents "*" for this.
 */
export function vpicQuery(input: string): VpicQuery {
  const vin = normalizeVin(input);
  const problems = vinProblems(vin);
  if (problems.length) throw new VpicError(`not looked up: ${problems.join("; ")}`);
  const sent = `${vin.slice(0, 8)}*${vin.slice(9, 11)}`;
  return { sent, url: `${VPIC_BASE}${sent}?format=json` };
}

/** Our name for each field, and vPIC's. Anything else in the answer, echoes of the request included, is dropped. */
const FIELDS = {
  make: "Make",
  manufacturer: "Manufacturer",
  model: "Model",
  modelYear: "ModelYear",
  series: "Series",
  trim: "Trim",
  vehicleType: "VehicleType",
  bodyClass: "BodyClass",
  driveType: "DriveType",
  fuel: "FuelTypePrimary",
  displacementL: "DisplacementL",
  cylinders: "EngineCylinders",
  engineModel: "EngineModel",
  engineHp: "EngineHP",
  transmission: "TransmissionStyle",
  plantCity: "PlantCity",
  plantCountry: "PlantCountry",
} as const;

export type VpicVehicle = Partial<Record<keyof typeof FIELDS, string>>;

export interface VpicResult {
  vehicle: VpicVehicle;
  /** What vPIC says is wrong or missing. A partial VIN always draws "Incomplete VIN". */
  notes: string[];
}

function text(v: unknown): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  const s = String(v).trim();
  return s === "Not Applicable" ? "" : s;
}

export function parseVpic(body: unknown): VpicResult {
  const results = (body as { Results?: unknown } | null)?.Results;
  const row: unknown = Array.isArray(results) ? results[0] : undefined;
  if (typeof row !== "object" || row === null) throw new VpicError("NHTSA sent an answer we cannot read");
  const r = row as Record<string, unknown>;
  const vehicle: VpicVehicle = {};
  for (const [ours, theirs] of Object.entries(FIELDS)) {
    const s = text(r[theirs]);
    if (s) vehicle[ours as keyof typeof FIELDS] = s;
  }
  const notes = text(r["ErrorText"])
    .split(/;\s*(?=\d+ - )/)
    .filter((n) => n && !n.startsWith("0 - "));
  return { vehicle, notes };
}

/** One request, one try, with a time limit. */
export async function lookupVpic(vin: string, opts: { fetch: VpicFetch; timeoutMs?: number }): Promise<VpicResult> {
  const { url } = vpicQuery(vin);
  const ms = opts.timeoutMs ?? 10_000;
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new VpicError(`NHTSA did not answer within ${ms / 1000} seconds`));
    }, ms);
  });
  const ask = async (): Promise<VpicResult> => {
    let res: Awaited<ReturnType<VpicFetch>>;
    try {
      res = await opts.fetch(url, { signal: abort.signal });
    } catch (e) {
      throw new VpicError(`could not reach NHTSA: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) throw new VpicError(`NHTSA answered with HTTP ${res.status}${res.status === 429 || res.status === 403 ? " (it may be limiting requests; wait and try later)" : ""}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new VpicError("NHTSA sent an answer we cannot read");
    }
    return parseVpic(body);
  };
  try {
    return await Promise.race([ask(), late]);
  } finally {
    clearTimeout(timer);
  }
}
