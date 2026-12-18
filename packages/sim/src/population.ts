/**
 * Seeded generators for a whole made-up population: people, cars, garages, service logs, backups,
 * scans, datalogs, adapters and sessions. Everything is obviously fake: emails end in
 * .invalid, names are invented, and every VIN carries the letters SYNTH in positions 4 to 8, which
 * no maker uses. Nothing here is, or is derived from, a real person or car.
 */
import { vinCheckDigit } from "../../core/src/vin.ts";
import { Rng } from "./rng.ts";

export type Family = "E" | "F" | "G";
export type Fuel = "petrol" | "diesel" | "hybrid" | "electric";
export type Tune = "stock" | "stage1" | "stage2" | "unsure";

interface Model {
  code: string;
  family: Family;
  badge: string;
  fuel: Fuel;
  from: number;
  to: number;
}

export const MODELS: readonly Model[] = [
  { code: "E46", family: "E", badge: "320i", fuel: "petrol", from: 1999, to: 2006 },
  { code: "E60", family: "E", badge: "530d", fuel: "diesel", from: 2003, to: 2010 },
  { code: "E70", family: "E", badge: "X5 3.0d", fuel: "diesel", from: 2007, to: 2013 },
  { code: "E81", family: "E", badge: "118i", fuel: "petrol", from: 2004, to: 2011 },
  { code: "E90", family: "E", badge: "325i", fuel: "petrol", from: 2005, to: 2011 },
  { code: "E92", family: "E", badge: "335i", fuel: "petrol", from: 2006, to: 2013 },
  { code: "F10", family: "F", badge: "520d", fuel: "diesel", from: 2010, to: 2017 },
  { code: "F20", family: "F", badge: "118i", fuel: "petrol", from: 2011, to: 2019 },
  { code: "F30", family: "F", badge: "320i", fuel: "petrol", from: 2012, to: 2019 },
  { code: "F30", family: "F", badge: "320d", fuel: "diesel", from: 2012, to: 2019 },
  { code: "F30", family: "F", badge: "330e", fuel: "hybrid", from: 2016, to: 2019 },
  { code: "F15", family: "F", badge: "X5 xDrive40e", fuel: "hybrid", from: 2015, to: 2018 },
  { code: "F40", family: "F", badge: "118i", fuel: "petrol", from: 2019, to: 2024 },
  { code: "G20", family: "G", badge: "320i", fuel: "petrol", from: 2019, to: 2026 },
  { code: "G20", family: "G", badge: "320d", fuel: "diesel", from: 2019, to: 2026 },
  { code: "G30", family: "G", badge: "530e", fuel: "hybrid", from: 2017, to: 2023 },
  { code: "G05", family: "G", badge: "X5 45e", fuel: "hybrid", from: 2019, to: 2026 },
  { code: "I01", family: "F", badge: "i3", fuel: "electric", from: 2013, to: 2022 },
  { code: "G26", family: "G", badge: "i4 eDrive40", fuel: "electric", from: 2021, to: 2026 },
  { code: "I20", family: "G", badge: "iX xDrive40", fuel: "electric", from: 2021, to: 2026 },
];
/** Chassis codes the generators use, for handing to the site's own garage reader. */
export const CODES: readonly string[] = [...new Set(MODELS.map((m) => m.code))];

const WMIS = ["WBA", "WBS", "WBY", "WBX", "WB5"] as const;
const VIN_YEARS = "ABCDEFGHJKLMNPRSTVWXY123456789";
const PLANTS = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";

/** A VIN with a valid check digit. Positions 4 to 8 spell SYNTH so it can never be a real car. */
export function syntheticVin(rng: Rng, year: number): string {
  const body = (wmi: string, check: string) =>
    `${wmi}SYNTH${check}${VIN_YEARS[(year - 1980) % 30]}${rng.pick([...PLANTS])}`;
  const wmi = rng.pick(WMIS);
  const serial = String(rng.int(0, 999999)).padStart(6, "0");
  const draft = body(wmi, "0") + serial;
  return draft.slice(0, 8) + vinCheckDigit(draft) + draft.slice(9);
}

export const isSyntheticVin = (vin: string): boolean => vin.slice(3, 8) === "SYNTH";

const FIRST = ["Zoë", "Ørjan", "Łukasz", "山田", "Алиса", "Nguyễn", "Søren", "Åsa", "José", "Fatima", "محمد", "Chloé", "Ivan", "Priya", "Kofi", "Maëlle", "O'Brien", "Anne-Marie", "Test"];
const LAST = ["Synthetic", "Placeholder", "Mustermann-Sim", "Beispiel", "Exempel", "Fakename", "Dummy", "Ünal", "Kowalski-Test", "van der Sim", "李", "Ibrahim-Sim"];
const NASTY_NAMES = ["", " ", "\u202Eevil\u202C", "a\u200Bb", "Robert'); DROP TABLE vehicles;--", "<script>alert(1)</script>", "😀🚗", "x".repeat(300), "Ａｌｉｃｅ", "e\u0301", "\u0000null"];

export type Onboarding = "complete" | "no-car" | "unconfirmed-email" | "abandoned-at-password";

export interface SynUser {
  id: string;
  /** Always ends in @example.invalid. */
  email: string;
  displayName: string;
  createdAt: string;
  onboarding: Onboarding;
  /** Milliseconds this person's device clock is ahead (negative: behind) of the server. */
  clockSkewMs: number;
  /** Spends most of their time offline and syncs later. */
  offlineHabit: boolean;
  locale: string;
}

export interface SynCar {
  id: string;
  ownerId: string;
  code: string;
  family: Family;
  model: string;
  year: number;
  fuel: Fuel;
  tune: Tune;
  vin?: string;
  /** Missing on purpose for some cars. */
  km?: number;
  mess: string[];
}

export interface SynServiceEntry {
  id: string;
  ownerId: string;
  carId: string;
  date: string;
  km?: number;
  what: string;
  cost?: number;
  note: string;
  /** When the device wrote it, which can be wrong by the owner's clock skew. */
  deviceTime: string;
  syncedLater: boolean;
}

export interface SynBackup {
  id: string;
  ownerId: string;
  carId: string;
  module: number;
  bytes: number;
  sha256: string;
  /** True when the stored hash no longer matches the bytes. */
  corrupt: boolean;
  created: string;
}

export interface SynScan {
  id: string;
  ownerId: string;
  carId: string;
  date: string;
  modulesAnswered: number;
  modulesSilent: number;
  faultCodes: string[];
  partial: boolean;
}

export interface SynDatalog {
  id: string;
  ownerId: string;
  carId: string;
  seconds: number;
  channels: number;
  bytes: number;
  truncated: boolean;
}

export interface SynAdapter {
  id: string;
  ownerId: string;
  kind: "elm327-usb" | "elm327-ble" | "enet" | "doip";
  firmware: string;
  clone: boolean;
}

export interface SynSession {
  id: string;
  userId: string;
  device: string;
  start: string;
  minutes: number;
  offline: boolean;
}

export interface Population {
  seed: number;
  users: SynUser[];
  cars: SynCar[];
  serviceLogs: SynServiceEntry[];
  backups: SynBackup[];
  scans: SynScan[];
  datalogs: SynDatalog[];
  adapters: SynAdapter[];
  sessions: SynSession[];
  stats: Record<string, number>;
}

export interface PopulationOptions {
  seed: number;
  users: number;
  /** The "now" the data is built around. Fixed so output does not change with the day. */
  now?: string;
}

const ISO = (ms: number) => new Date(ms).toISOString();
const DAY = 86_400_000;

export function generatePopulation(o: PopulationOptions): Population {
  const root = new Rng(o.seed);
  const now = Date.parse(o.now ?? "2026-12-18T12:00:00Z");
  const users: SynUser[] = [];
  const cars: SynCar[] = [];
  const serviceLogs: SynServiceEntry[] = [];
  const backups: SynBackup[] = [];
  const scans: SynScan[] = [];
  const datalogs: SynDatalog[] = [];
  const adapters: SynAdapter[] = [];
  const sessions: SynSession[] = [];
  const usedVins: string[] = [];
  const mess = { missingKm: 0, duplicateVin: 0, nastyName: 0, skewed: 0, offline: 0, halfOnboarded: 0, noVin: 0, corruptBackup: 0, partialScan: 0 };

  for (let i = 0; i < o.users; i++) {
    const r = root.fork(`user:${i}`);
    const nasty = r.chance(0.05);
    const displayName = nasty ? r.pick(NASTY_NAMES) : `${r.pick(FIRST)} ${r.pick(LAST)}`;
    if (nasty) mess.nastyName++;
    const onboarding: Onboarding = r.weighted<Onboarding>([["complete", 80], ["no-car", 10], ["unconfirmed-email", 6], ["abandoned-at-password", 4]]);
    if (onboarding !== "complete") mess.halfOnboarded++;
    const skewed = r.chance(0.08);
    if (skewed) mess.skewed++;
    const offlineHabit = r.chance(0.1);
    if (offlineHabit) mess.offline++;
    const createdMs = now - r.int(1, 700) * DAY;
    const user: SynUser = {
      id: r.uuid(),
      email: `user${String(i).padStart(5, "0")}@example.invalid`,
      displayName,
      createdAt: ISO(createdMs),
      onboarding,
      clockSkewMs: skewed ? r.pick([-1, 1]) * r.int(2 * 60_000, 36 * 3_600_000) : r.int(-1500, 1500),
      offlineHabit,
      locale: r.pick(["en-GB", "en-US", "de-DE", "fr-FR", "pl-PL", "ja-JP", "tr-TR", "pt-BR"]),
    };
    users.push(user);

    const nCars = onboarding === "no-car" || onboarding !== "complete" ? 0 : r.weighted([[1, 55], [2, 25], [3, 12], [5, 5], [21, 0.3], [4, 2.7]]);
    const ownCars: SynCar[] = [];
    for (let c = 0; c < nCars; c++) {
      const m = r.pick(MODELS);
      const year = r.int(m.from, Math.min(m.to, 2026));
      const car: SynCar = { id: r.uuid(), ownerId: user.id, code: m.code, family: m.family, model: m.badge, year, fuel: m.fuel, tune: r.weighted<Tune>([["stock", 70], ["stage1", 15], ["stage2", 5], ["unsure", 10]]), mess: [] };
      if (r.chance(0.9)) {
        // 3% of people reuse a VIN another person holds: allowed, each account keeps its own copy.
        if (usedVins.length > 0 && r.chance(0.03)) {
          car.vin = r.pick(usedVins);
          car.mess.push("duplicate-vin-other-account");
          mess.duplicateVin++;
        } else if (ownCars.some((x) => x.vin) && r.chance(0.04)) {
          car.vin = (ownCars.find((x) => x.vin) as SynCar).vin as string;
          car.mess.push("duplicate-vin-same-account");
          mess.duplicateVin++;
        } else {
          car.vin = syntheticVin(r, year);
          usedVins.push(car.vin);
        }
      } else {
        mess.noVin++;
      }
      if (r.chance(0.2)) {
        car.mess.push("missing-mileage");
        mess.missingKm++;
      } else {
        car.km = Math.max(0, Math.round((now / DAY / 365.25 - (year - 1970 + 0)) * 365.25 / 365.25 * r.int(6000, 22000)) % 450_000);
      }
      ownCars.push(car);
      cars.push(car);

      const nLogs = r.int(0, 12);
      for (let k = 0; k < nLogs; k++) {
        const when = now - r.int(0, 900) * DAY;
        const later = user.offlineHabit && r.chance(0.5);
        serviceLogs.push({
          id: r.uuid(), ownerId: user.id, carId: car.id,
          date: new Date(when).toISOString().slice(0, 10),
          ...(car.km !== undefined && r.chance(0.8) ? { km: Math.max(0, car.km - r.int(0, 60_000)) } : {}),
          what: r.pick(["Oil and filter", "Brake pads", "Spark plugs", "Battery", "Coolant", "Tyres", "Inspection", "Gearbox oil", "Wiper blades"]),
          ...(r.chance(0.7) ? { cost: r.int(10, 900) } : {}),
          note: r.chance(0.3) ? r.pick(["", "Ünïcode note ✓", "second visit", "x".repeat(r.int(1, 400))]) : "",
          deviceTime: ISO(when + user.clockSkewMs),
          syncedLater: later,
        });
      }
      for (let k = 0; k < r.int(0, 3); k++) {
        const corrupt = r.chance(0.04);
        if (corrupt) mess.corruptBackup++;
        backups.push({ id: r.uuid(), ownerId: user.id, carId: car.id, module: r.pick([0x12, 0x18, 0x40, 0x56, 0x6b]), bytes: r.int(8, 4096), sha256: r.hex(64), corrupt, created: ISO(now - r.int(0, 400) * DAY) });
      }
      for (let k = 0; k < r.int(0, 4); k++) {
        const partial = r.chance(0.1);
        if (partial) mess.partialScan++;
        const answered = partial ? r.int(1, 8) : r.int(10, 24);
        scans.push({ id: r.uuid(), ownerId: user.id, carId: car.id, date: ISO(now - r.int(0, 300) * DAY), modulesAnswered: answered, modulesSilent: partial ? r.int(3, 12) : r.int(0, 2), faultCodes: Array.from({ length: r.int(0, 5) }, () => `${r.pick(["P", "C", "B", "U"])}${r.int(0, 3)}${String(r.int(0, 999)).padStart(3, "0")}`), partial });
      }
      for (let k = 0; k < r.int(0, 2); k++) {
        const seconds = r.int(5, 3600);
        const channels = r.int(1, 24);
        datalogs.push({ id: r.uuid(), ownerId: user.id, carId: car.id, seconds, channels, bytes: seconds * channels * 8, truncated: r.chance(0.05) });
      }
    }
    for (let k = 0; k < (nCars > 0 ? r.int(1, 2) : r.int(0, 1)); k++) {
      adapters.push({ id: r.uuid(), ownerId: user.id, kind: r.weighted([["elm327-usb", 40], ["elm327-ble", 35], ["enet", 20], ["doip", 5]]), firmware: r.pick(["1.5", "2.1", "2.2", "v1.5a", "3.0.1"]), clone: r.chance(0.3) });
    }
    for (let k = 0; k < r.int(1, 6); k++) {
      sessions.push({ id: r.uuid(), userId: user.id, device: r.pick(["laptop-mac", "laptop-win", "phone-ios", "phone-android", "tablet"]), start: ISO(now - r.int(0, 60) * DAY - r.int(0, DAY)), minutes: r.int(1, 240), offline: user.offlineHabit && r.chance(0.6) });
    }
  }
  return {
    seed: o.seed, users, cars, serviceLogs, backups, scans, datalogs, adapters, sessions,
    stats: { users: users.length, cars: cars.length, serviceLogs: serviceLogs.length, backups: backups.length, scans: scans.length, datalogs: datalogs.length, adapters: adapters.length, sessions: sessions.length, ...mess },
  };
}
