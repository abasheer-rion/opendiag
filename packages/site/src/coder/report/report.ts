// The car report: the details typed in. Nothing is read from a car. Pure.
import { FUELS, TUNES, type Vehicle } from "../garage/garage.ts";
import { noteRows, type CarNote } from "../settings/prefs.ts";
import { carName } from "../garage/vin.ts";

export interface Section {
  title: string;
  rows: (readonly [string, string])[];
}

export interface Report {
  note: string;
  created: string;
  sections: Section[];
}

export function buildReport(v: Vehicle, now = new Date(), note?: CarNote): Report {
  const label = (list: readonly (readonly [string, string])[], id: string) => list.find(([k]) => k === id)![1];
  const about: Section = {
    title: "Car",
    rows: [["Car", carName(v)], ["Chassis", v.code], ["VIN", v.vin ?? "Not added"], ["Fuel", label(FUELS, v.fuel)], ["Engine software", label(TUNES, v.tune)], ...noteRows(note)],
  };
  return { note: "Nothing has been read from this car. These are the details typed in.", created: now.toISOString(), sections: [about] };
}

export const reportText = (r: Report): string =>
  ["OpenDiag car report", r.note, `Made: ${r.created}`, ...r.sections.flatMap((s) => ["", s.title, ...s.rows.map(([k, v]) => `  ${k}: ${v}`)]), ""].join("\n");
