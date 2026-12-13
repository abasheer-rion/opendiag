// The car report: what the page knows, as sections of name and value. Pure.
import { changeLines, FEATURES, GROUPS, stockValues, valueLabel, type Values } from "../coding/catalogue.ts";
import { chargeEstimate, inUnits, ENGINE_MEMORY, INFO_MEMORY, PENDING, PERMANENT } from "./faults.ts";
import { FUELS, TUNES, type Vehicle } from "../garage/garage.ts";
import { isServiceKey, SERVICE_ITEMS, serviceState, SIM_KM } from "../service/service.ts";
import { carName } from "../garage/vin.ts";
import { formatDistance, type Units } from "../settings/units.ts";

import type { Report, Section } from "../report/report.ts";

export function demoReport(v: Vehicle, car: Values, backups: readonly { label: string; created: string }[], volts: number, now = new Date(), u?: Units): Report {
  const label = (list: readonly (readonly [string, string])[], id: string) => list.find(([k]) => k === id)![1];
  const about: Section = {
    title: "Car",
    rows: [["Car", carName(v)], ["Chassis", v.code], ["VIN", v.vin ?? "Not added"], ["Fuel", label(FUELS, v.fuel)], ["Engine software", label(TUNES, v.tune)]],
  };
  const created = now.toISOString();
  const stock = stockValues();
  const changed = Object.fromEntries(Object.entries(car).filter(([k, x]) => !isServiceKey(k) && stock[k] !== x));
  const faults = ([["Engine memory", ENGINE_MEMORY], ["Information memory", INFO_MEMORY], ["Permanent", PERMANENT], ["Pending", PENDING]] as const).map(([name, list]): Section => ({
    title: `Faults: ${name}`,
    rows: inUnits(list, u).map((f) => [f.code, [f.text, ...(f.freeze ?? []).map(([k, x]) => `${k} ${x}`)].join(" · ")]),
  }));
  const settings = GROUPS.map((g): Section => ({
    title: `Settings: ${g.label}`,
    rows: FEATURES.filter((f) => f.group === g.id && f.control && car[f.id] !== undefined).map((f) => [f.name, valueLabel(f.id, car[f.id]!)]),
  })).filter((s) => s.rows.length > 0);
  // Only settings here: service counters were taken out above.
  const changes = changeLines(stock, changed).map((l) => [l.name, `${l.from} → ${l.to}`] as const);

  return {
    note: "DEMO. Made-up data, not read from a real car.",
    created,
    sections: [
      about,
      { title: "Readings", rows: [["Mileage", formatDistance(SIM_KM, u)], ["12 V battery", `${volts.toFixed(1)} V, about ${chargeEstimate(volts)}%`]] },
      ...faults,
      { title: "Service", rows: SERVICE_ITEMS.map((i) => [i.name, serviceState(i, car, undefined, u).text]) },
      { title: "Changed from stock", rows: changes.length ? changes : [["Settings", "All stock"]] },
      ...settings,
      { title: "Backups", rows: backups.length ? backups.map((b) => [b.created, b.label]) : [["Backups", "None yet"]] },
    ],
  };
}
