/**
 * Offline VIN reading: only what public rules make certain. Rules are from 49 CFR 565 (US);
 * see docs/research/sprint/rd9-vin-decoding.md. No network, nothing stored.
 */

const VIN_LENGTH = 17;
const VIN_ALLOWED = /^[A-HJ-NPR-Z0-9]*$/;

/** 49 CFR 565.15 Table III. */
const LETTER_VALUES: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
/** 49 CFR 565.15 Table IV; position 9 is the check digit itself, so it weighs nothing. */
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

/** Model year characters in order, 1980 to 2009, repeating from 2010. */
const YEAR_CODES = "ABCDEFGHJKLMNPRSTVWXY123456789";

export const WMI_SOURCE_TERMS = "NHTSA vPIC, US government service, free for public use; no formal licence named";

export interface WmiEntry {
  wmi: string;
  manufacturer: string;
  make: string;
  vehicleType: string;
  source: string;
  terms: string;
  confidence: "high";
}

const wmi = (code: string, manufacturer: string, make: string, vehicleType: string): WmiEntry => ({
  wmi: code,
  manufacturer,
  make,
  vehicleType,
  source: `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeWMI/${code}?format=json`,
  terms: WMI_SOURCE_TERMS,
  confidence: "high",
});

/** A short list, not the whole registry. Names as NHTSA records them (read 2026-12-05). */
export const WMI_LIST: readonly WmiEntry[] = [
  wmi("WBA", "BMW AG", "BMW", "Passenger Car"),
  wmi("WBS", "BMW M GMBH", "BMW", "Passenger Car"),
  wmi("WBX", "BMW AG", "BMW", "Multipurpose Passenger Vehicle (MPV)"),
  wmi("WBY", "BMW AG", "BMW", "Passenger Car"),
  wmi("WB5", "BMW AG", "BMW", "Multipurpose Passenger Vehicle (MPV)"),
  wmi("WAP", "BMW OF NORTH AMERICA, LLC", "BMW", "Passenger Car"),
  wmi("3MW", "BMW AG", "BMW", "Passenger Car"),
  wmi("3MF", "BMW AG", "BMW", "Passenger Car"),
  wmi("4US", "BMW MANUFACTURER CORPORATION / BMW NORTH AMERICA", "BMW", "Passenger Car"),
  wmi("5UM", "BMW AG", "BMW", "Passenger Car"),
  wmi("5UX", "BMW MANUFACTURER CORPORATION / BMW NORTH AMERICA", "BMW", "Multipurpose Passenger Vehicle (MPV)"),
  wmi("5YM", "BMW MANUFACTURER CORPORATION / BMW NORTH AMERICA", "BMW", "Multipurpose Passenger Vehicle (MPV)"),
  wmi("WMW", "BMW AG", "MINI", "Passenger Car"),
  wmi("WMZ", "BMW AG", "MINI", "Multipurpose Passenger Vehicle (MPV)"),
  wmi("WB1", "BMW AG MOTORCYCLES", "BMW", "Motorcycle"),
  wmi("WB3", "BMW AG MOTORCYCLES", "BMW", "Motorcycle"),
  wmi("WB4", "BMW AG MOTORCYCLES", "BMW", "Motorcycle"),
  wmi("WZ1", "BMW AG", "TOYOTA", "Passenger Car"),
  wmi("WDB", "MERCEDES-BENZ CARS", "MERCEDES-BENZ, MAYBACH", "Passenger Car"),
  wmi("WDD", "MERCEDES-BENZ CARS", "MERCEDES-BENZ", "Passenger Car"),
  wmi("W1K", "MERCEDES-BENZ CARS", "MERCEDES-BENZ", "Passenger Car"),
  wmi("W1N", "MERCEDES-BENZ, AG", "MERCEDES-BENZ", "Multipurpose Passenger Vehicle (MPV)"),
  wmi("4JG", "MERCEDES-BENZ OF NORTH AMERICA, INC.", "MERCEDES-BENZ", "Multipurpose Passenger Vehicle (MPV)"),
  wmi("JTD", "TOYOTA MOTOR CORPORATION", "TOYOTA", "Passenger Car"),
  wmi("JTH", "TOYOTA MOTOR CORPORATION", "LEXUS", "Passenger Car"),
];

/** Upper-case and trim spaces and the zero padding some modules add. Nothing inside is removed. */
export function normalizeVin(input: string): string {
  return input.replace(/^[\s\0]+|[\s\0]+$/g, "").toUpperCase();
}

/** Why this is not a VIN. Empty means the length and characters are right. */
export function vinProblems(vin: string): string[] {
  const out: string[] = [];
  if (vin.length !== VIN_LENGTH) out.push(`a VIN has ${VIN_LENGTH} characters, this has ${vin.length}`);
  if (!VIN_ALLOWED.test(vin)) out.push("a VIN uses only digits and capital letters, never I, O or Q");
  return out;
}

/** The check digit position 9 should hold under the US rule. */
export function vinCheckDigit(vin: string): string {
  if (vinProblems(vin).length) throw new RangeError("not a 17 character VIN");
  let sum = 0;
  for (let i = 0; i < VIN_LENGTH; i++) {
    const c = vin.charAt(i);
    sum += (LETTER_VALUES[c] ?? Number(c)) * (WEIGHTS[i] as number);
  }
  const r = sum % 11;
  return r === 10 ? "X" : String(r);
}

export interface VinModelYear {
  code: string;
  /** Every year this character can stand for. Empty if it is not a model year character. */
  candidates: number[];
  /** The one year the US rule picks (from position 7). Only meaningful for US-market cars and light trucks. */
  usRuleYear?: number;
  note: string;
}

export function vinModelYear(vin: string): VinModelYear {
  const code = vin.charAt(9);
  const i = code ? YEAR_CODES.indexOf(code) : -1;
  if (i < 0) {
    return { code, candidates: [], note: "position 10 holds no model year here; cars not built for North America often do not encode it" };
  }
  const candidates = [1980 + i, 2010 + i];
  const seventh = vin.charAt(6);
  return {
    code,
    candidates,
    usRuleYear: /[0-9]/.test(seventh) ? 1980 + i : 2010 + i,
    note: "the year character repeats every 30 years; the US rule uses position 7 to pick, and cars for other markets need not follow either",
  };
}

export interface VinInfo {
  vin: string;
  wmi: string;
  /** Positions 4 to 8, described by each maker in its own way. Not decoded offline. */
  descriptor: string;
  /** Position 11. Each maker chooses its own plant letters. Not decoded offline. */
  plantCode: string;
  maker?: WmiEntry;
  checkDigit: { found: string; expected: string; matches: boolean; note: string };
  modelYear: VinModelYear;
}

export type VinResult = ({ ok: true } & VinInfo) | { ok: false; vin: string; problems: string[] };

export function decodeVin(input: string): VinResult {
  const vin = normalizeVin(input);
  const problems = vinProblems(vin);
  if (problems.length) return { ok: false, vin, problems };
  const code = vin.slice(0, 3);
  const maker = WMI_LIST.find((w) => w.wmi === code);
  const found = vin.charAt(8);
  const expected = vinCheckDigit(vin);
  const matches = found === expected;
  return {
    ok: true,
    vin,
    wmi: code,
    descriptor: vin.slice(3, 8),
    plantCode: vin.charAt(10),
    ...(maker ? { maker } : {}),
    checkDigit: {
      found,
      expected,
      matches,
      note: matches
        ? "matches the North American check digit rule"
        : "does not match the North American rule: normal for many cars built for other markets (the rule is not compulsory in Europe), otherwise a typing or reading error",
    },
    modelYear: vinModelYear(vin),
  };
}
