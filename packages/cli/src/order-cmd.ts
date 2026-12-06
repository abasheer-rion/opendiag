import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chassisFromOrder, parseVehicleOrder } from "../../core/src/index.ts";
import type { OrderChassis, OrderReadResult, VehicleOrder } from "../../core/src/index.ts";

function orderLines(o: VehicleOrder): string[] {
  const rows: string[] = [];
  rows.push(`  type key:    ${o.typeKey ?? "not found"}${o.typeKey ? "  (meaning unknown, shown as read)" : ""}`);
  rows.push(
    o.buildDate
      ? `  built:       ${String(o.buildDate.month).padStart(2, "0")}/${o.buildDate.year}  (code ${o.buildDate.raw}; ${o.buildDate.note})`
      : "  built:       no #MMYY date found",
  );
  if (o.seriesHint) rows.push(`  chassis:     ${o.seriesHint} (written in the text)`);
  if (o.vin) rows.push(`  VIN:         ${o.vin}`);
  rows.push(`  options:     ${o.options.length}`);
  for (const x of o.options) {
    rows.push(`    ${x.code.padEnd(5)}${x.description ? `${x.description}  (${x.descriptionConfidence} confidence, one source)` : "meaning not known to us"}`);
  }
  if (o.otherMarked.length) rows.push(`  other marked entries (unverified kind): ${o.otherMarked.join(" ")}`);
  if (o.unknown.length) rows.push(`  not understood (kept as read): ${o.unknown.join(" ")}`);
  for (const w of o.warnings) rows.push(`  warning: ${w}`);
  for (const e of o.errors) rows.push(`  problem: ${e}`);
  return rows;
}

function chassisLines(c: OrderChassis): string[] {
  const rows = ["chassis"];
  if (c.candidates.length) {
    for (const k of c.candidates) {
      rows.push(`  ${k.code}  ${k.models.join(", ")}  ${k.years.from}-${k.years.to ?? "now"}  confidence ${k.confidence}`);
      for (const b of k.basis) rows.push(`    - ${b}`);
    }
  } else rows.push("  no candidate");
  if (c.vin) {
    rows.push(`  VIN: maker ${c.vin.make ?? "not in our short list"}, model year ${c.vin.modelYears.length ? c.vin.modelYears.join(" or ") : "not given"}, check digit ${c.vin.checkDigitMatches ? "matches" : "does not match (normal outside North America)"}`);
  }
  for (const n of c.notes) rows.push(`  note: ${n}`);
  return rows;
}

export interface OrderTextResult {
  order: VehicleOrder;
  chassis: OrderChassis;
}

/** `opendiag order --text`. Offline, nothing is sent anywhere. Returns the exit code. */
export function orderTextCommand(o: { text: string; vin?: string | undefined; json: boolean; log: (l: string) => void }): number {
  const order = parseVehicleOrder(o.text);
  const chassis = chassisFromOrder(order, o.vin ? { vin: o.vin } : {});
  const result: OrderTextResult = { order, chassis };
  if (o.json) o.log(JSON.stringify(result, null, 2));
  else for (const l of ["vehicle order (offline decode, nothing left this computer)", ...orderLines(order), "", ...chassisLines(chassis), "", order.layoutNote]) o.log(l);
  return order.recognised > 0 ? 0 : 1;
}

/** Prints a read result. Returns the exit code. */
export function orderReadCommand(r: OrderReadResult, o: { json: boolean; log: (l: string) => void }): number {
  if (o.json) {
    o.log(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 1;
  }
  o.log(`vehicle order read from module ${r.target}, identifier ${r.did}`);
  o.log(`method: ${r.method.status} (${r.method.confidence} confidence). ${r.method.service}`);
  if (!r.ok) {
    o.log(`failed (${r.error.kind}): ${r.error.message}`);
    return 1;
  }
  o.log(`${r.length} bytes received`);
  if (r.moduleVin) o.log(`  module VIN:  ${r.moduleVin}`);
  for (const l of orderLines(r.order)) o.log(l);
  o.log("");
  for (const l of chassisLines(r.chassis)) o.log(l);
  o.log("");
  o.log(r.unconfirmed);
  o.log("This output contains the VIN. Keep it on this computer.");
  return 0;
}

/** Writes order.json into a private folder. Refuses to overwrite. Returns the file path. */
export function saveOrderJson(dir: string, r: OrderReadResult): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "order.json");
  if (existsSync(file)) throw new Error(`${file} already exists; nothing was overwritten`);
  writeFileSync(file, JSON.stringify(r, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return file;
}
