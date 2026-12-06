/**
 * BMW and MINI chassis and control-unit tables from packages/core/data/vehicles.
 * Offline lookups only. Nothing here talks to a car or decides what may be written to one.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Generations that have module rows. MINI, U and I cars have none yet. */
export const MODULE_FAMILIES = ["E", "F", "G"] as const;
export type ModuleFamily = (typeof MODULE_FAMILIES)[number];

export type Confidence = "high" | "medium" | "low";
export type SafetyClass = "safety-critical" | "caution" | "standard";
export type PublicTransport = "enet-hsfz" | "doip" | "unknown";

export interface ChassisRow {
  code: string;
  brand: "BMW" | "MINI";
  /** The letter of the chassis code. */
  family: "E" | "F" | "G" | "I" | "J" | "R" | "U";
  /** Which module table applies, or null when we have none for this car. */
  moduleFamily: ModuleFamily | null;
  models: string[];
  /** Widest span any source gives. `to: null` means still open, or no end year sourced. */
  years: { from: number; to: number | null };
  engineFamilies: string[];
  /** What public pages report. Never verified by us. */
  transport: PublicTransport;
  transportConfidence?: Confidence;
  sources: { url: string; licence: string; supports: string[] }[];
  confidence: Confidence;
  single_source: boolean;
  notes?: string;
}

export interface ModuleRow {
  /** Diagnostic address, written like "0x12". */
  address: string;
  short: string;
  function: string;
  families: ModuleFamily[];
  safety: SafetyClass;
  sources: { url: string; licence: string }[];
  confidence: Confidence;
  single_source: boolean;
  notes?: string;
}

export const VEHICLE_DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "vehicles");

function load<T>(dir: string, name: string): T[] {
  return JSON.parse(readFileSync(join(dir, name), "utf8")) as T[];
}

export function loadChassis(dir = VEHICLE_DATA_DIR): ChassisRow[] {
  return load<ChassisRow>(dir, "bmw-chassis.json");
}

export function loadModules(dir = VEHICLE_DATA_DIR): ModuleRow[] {
  return load<ModuleRow>(dir, "bmw-modules.json");
}

export function formatAddress(address: number): string {
  if (!Number.isInteger(address) || address < 0 || address > 0xff) throw new RangeError("a module address is one byte, 0x00 to 0xFF");
  return "0x" + address.toString(16).toUpperCase().padStart(2, "0");
}

export interface ModuleLookup {
  address: string;
  family?: ModuleFamily;
  known: boolean;
  /** Every row that fits. Without a family there can be several, with different meanings. */
  matches: ModuleRow[];
  label: string;
}

/** Name for an address. Unknown stays unknown: the raw address comes back and nothing is borrowed from another family. */
export function lookupModule(address: number, family?: ModuleFamily, rows = loadModules()): ModuleLookup {
  const hex = formatAddress(address);
  const matches = rows.filter((r) => r.address === hex && (!family || r.families.includes(family)));
  const names = [...new Set(matches.map((r) => r.short))];
  let label: string;
  if (!matches.length) label = `unknown module at ${hex}`;
  else if (names.length === 1) label = `${names[0]} (${hex})`;
  else label = `${hex}: ${matches.map((r) => `${r.short} on ${r.families.join("/")}`).join(", or ")}`;
  return { address: hex, ...(family ? { family } : {}), known: matches.length > 0, matches, label };
}

const modelKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/^(bmw|mini)(?=.)/, "")
    .replace(/(?<=.)series$/, "");

/**
 * Every chassis that a model name and year could be. More than one answer is normal
 * (body styles, change-over years); the caller must not pick one for the owner.
 */
export function candidateChassis(model: string, year: number, rows = loadChassis()): ChassisRow[] {
  const key = modelKey(model);
  if (!key || !Number.isInteger(year)) return [];
  return rows.filter((r) => year >= r.years.from && (r.years.to === null || year <= r.years.to) && r.models.some((m) => modelKey(m) === key));
}
