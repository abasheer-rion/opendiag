// The car report: what the page knows, as sections of name and value. Pure.
import { changeLines, FEATURES, GROUPS, stockValues, valueLabel, type Values } from "./catalogue.ts";
import { chargeEstimate, ENGINE_MEMORY, INFO_MEMORY, PENDING, PERMANENT } from "./faults.ts";
import { DEMO, FUELS, TUNES, type Vehicle } from "./garage.ts";
import { isServiceKey, SERVICE_ITEMS, serviceState, SIM_KM } from "./service.ts";
import { carName } from "./vin.ts";

export interface Section {
  title: string;
  rows: (readonly [string, string])[];
}

export interface Report {
  note: string;
  created: string;
  sections: Section[];
}

export function buildReport(v: Vehicle, car: Values, backups: readonly { label: string; created: string }[], volts: number, now = new Date()): Report {
  const label = (list: readonly (readonly [string, string])[], id: string) => list.find(([k]) => k === id)![1];
  const about: Section = {
    title: "Car",
    rows: [["Car", carName(v)], ["Chassis", v.code], ["VIN", v.vin ?? "Not added"], ["Fuel", label(FUELS, v.fuel)], ["Engine software", label(TUNES, v.tune)]],
  };
  const created = now.toISOString();
  // Readings exist for the demo car only. A report for a real car must never carry made-up faults.
  if (v.id !== DEMO.id) return { note: "Nothing has been read from this car. These are the details typed in.", created, sections: [about] };

  const stock = stockValues();
  const changed = Object.fromEntries(Object.entries(car).filter(([k, x]) => !isServiceKey(k) && stock[k] !== x));
  const faults = ([["Engine memory", ENGINE_MEMORY], ["Information memory", INFO_MEMORY], ["Permanent", PERMANENT], ["Pending", PENDING]] as const).map(([name, list]): Section => ({
    title: `Faults: ${name}`,
    rows: list.map((f) => [f.code, [f.text, ...(f.freeze ?? []).map(([k, x]) => `${k} ${x}`)].join(" · ")]),
  }));
  const settings = GROUPS.map((g): Section => ({
    title: `Settings: ${g.label}`,
    rows: FEATURES.filter((f) => f.group === g.id && f.control && car[f.id] !== undefined).map((f) => [f.name, valueLabel(f.id, car[f.id]!)]),
  })).filter((s) => s.rows.length > 0);
  const changes = changeLines(stock, changed).map((l) => [l.name, `${l.from} → ${l.to}`] as const);

  return {
    note: "SIMULATED. Made-up data, not read from a real car.",
    created,
    sections: [
      about,
      { title: "Readings", rows: [["Mileage", `${SIM_KM.toLocaleString("en-GB")} km`], ["12 V battery", `${volts.toFixed(1)} V, about ${chargeEstimate(volts)}%`]] },
      ...faults,
      { title: "Service", rows: SERVICE_ITEMS.map((i) => [i.name, serviceState(i, car).text]) },
      { title: "Changed from stock", rows: changes.length ? changes : [["Settings", "All stock"]] },
      ...settings,
      { title: "Backups", rows: backups.length ? backups.map((b) => [b.created, b.label]) : [["Backups", "None yet"]] },
    ],
  };
}

export const reportText = (r: Report): string =>
  ["OpenDiag car report", r.note, `Made: ${r.created}`, ...r.sections.flatMap((s) => ["", s.title, ...s.rows.map(([k, v]) => `  ${k}: ${v}`)]), ""].join("\n");
