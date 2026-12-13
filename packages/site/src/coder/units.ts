// Units. Values are stored and worked out in one base unit; these convert for showing and typing only. Pure.

export const DISTANCE = ["km", "mi"] as const;
export const TEMPERATURE = ["C", "F"] as const;
export const PRESSURE = ["bar", "psi", "kPa"] as const;

export interface Units {
  /** Also sets speed: km/h or mph. */
  distance: (typeof DISTANCE)[number];
  temp: (typeof TEMPERATURE)[number];
  pressure: (typeof PRESSURE)[number];
}

const MILES_PER_KM = 0.621371192;
const KPA_PER_PSI = 6.894757;

/** What a browser set to this language probably wants. */
export function defaultUnits(language: string | undefined): Units {
  const region = /^[a-z]{2,3}[-_](?:[a-z]{4}[-_])?([a-z]{2})\b/i.exec(language ?? "")?.[1]?.toUpperCase();
  if (region === "US") return { distance: "mi", temp: "F", pressure: "psi" };
  // Britain drives in miles and reads Celsius.
  if (region === "GB") return { distance: "mi", temp: "C", pressure: "psi" };
  return { distance: "km", temp: "C", pressure: "bar" };
}

const round = (v: number, places: number): number => Math.round(v * 10 ** places) / 10 ** places;

/** A value held in `unit`, in the reader's unit. With no preference, or a unit not listed, it is left as it is. */
export function convert(value: number, unit: string, u?: Units): { value: number; unit: string } {
  if (!u) return { value, unit };
  if (unit === "km" && u.distance === "mi") return { value: Math.round(value * MILES_PER_KM), unit: "mi" };
  if (unit === "km/h" && u.distance === "mi") return { value: Math.round(value * MILES_PER_KM), unit: "mph" };
  if (unit === "°C" && u.temp === "F") return { value: round((value * 9) / 5 + 32, 1), unit: "°F" };
  if ((unit === "kPa" || unit === "psi") && u.pressure !== unit) {
    const kpa = unit === "psi" ? value * KPA_PER_PSI : value;
    if (u.pressure === "bar") return { value: round(kpa / 100, 2), unit: "bar" };
    return { value: round(u.pressure === "psi" ? kpa / KPA_PER_PSI : kpa, 1), unit: u.pressure };
  }
  return { value, unit };
}

export const unitName = (unit: string, u?: Units): string => convert(0, unit, u).unit;

/** A saved reading written as text, such as "60 km/h". */
export function convertText(text: string, u?: Units): string {
  const m = /^(-?\d+(?:\.\d+)?) (.+)$/.exec(text);
  if (!m) return text;
  const c = convert(Number(m[1]), m[2]!, u);
  return `${c.value} ${c.unit}`;
}

/** A stored distance in km, written in the reader's unit: "52,000 mi". */
export function formatDistance(km: number, u?: Units): string {
  const c = convert(km, "km", u);
  return `${c.value.toLocaleString("en-GB")} ${c.unit}`;
}

/** A typed distance back to whole km. Whole miles survive the round trip. */
export const toKm = (value: number, u?: Units): number => (u?.distance === "mi" ? Math.round(value / MILES_PER_KM) : value);
