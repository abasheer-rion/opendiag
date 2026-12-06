import { VpicError, decodeVin, lookupVpic, vpicQuery } from "../../core/src/index.ts";
import type { VinInfo, VpicFetch, VpicResult } from "../../core/src/index.ts";

export interface VehicleOptions {
  vin: string;
  online: boolean;
  json: boolean;
  fetch: VpicFetch;
  log: (line: string) => void;
  /** Where notices go when stdout has to stay valid JSON. */
  note: (line: string) => void;
}

function offlineText(v: VinInfo): string[] {
  const y = v.modelYear;
  return [
    `VIN: ${v.vin}`,
    "offline (nothing left this computer)",
    v.maker
      ? `  maker:       ${v.maker.make}  (${v.maker.manufacturer}, ${v.maker.vehicleType}; maker code ${v.wmi}, source NHTSA vPIC)`
      : `  maker:       maker code ${v.wmi} is not in our short list`,
    y.candidates.length
      ? `  model year:  ${y.candidates.join(" or ")}  (code ${y.code}; US-market rule says ${y.usRuleYear})`
      : `  model year:  not given (position 10 is ${y.code})`,
    `               ${y.note}`,
    `  check digit: ${v.checkDigit.found}, ${v.checkDigit.note}`,
    `  plant code:  ${v.plantCode} (not decoded offline)`,
    "  chassis:     not something we can read from a VIN",
  ];
}

const LABELS: [keyof VpicResult["vehicle"], string][] = [
  ["make", "make"], ["model", "model"], ["modelYear", "model year"], ["series", "series"], ["trim", "trim"],
  ["vehicleType", "type"], ["bodyClass", "body"], ["driveType", "drive"], ["fuel", "fuel"],
  ["displacementL", "litres"], ["cylinders", "cylinders"], ["engineModel", "engine"], ["engineHp", "horsepower"],
  ["transmission", "gearbox"], ["manufacturer", "manufacturer"], ["plantCity", "plant city"], ["plantCountry", "plant country"],
];

function onlineText(r: VpicResult): string[] {
  const rows = LABELS.flatMap(([k, label]) => (r.vehicle[k] ? [`  ${(label + ":").padEnd(15)}${r.vehicle[k]}`] : []));
  return [
    "NHTSA vPIC says (US registry; cars not sold in the US often show little)",
    ...(rows.length ? rows : ["  nothing about this car"]),
    ...r.notes.map((n) => `  note: ${n}`),
  ];
}

/** `opendiag vehicle`. Returns the exit code. */
export async function vehicleCommand(o: VehicleOptions): Promise<number> {
  const offline = decodeVin(o.vin);
  if (!offline.ok) {
    if (o.json) o.log(JSON.stringify({ offline }, null, 2));
    else o.log(`not a VIN: ${offline.problems.join("; ")}`);
    return 1;
  }
  if (!o.json) for (const l of offlineText(offline)) o.log(l);
  if (!o.online) {
    if (o.json) o.log(JSON.stringify({ offline }, null, 2));
    else o.log("\nfor model and engine, add --online (asks NHTSA; the serial number is never sent)");
    return 0;
  }
  const say = o.json ? o.note : o.log;
  const q = vpicQuery(offline.vin);
  say("");
  say("online lookup: this is what will be sent to NHTSA (a US government service)");
  say(`  GET ${q.url}`);
  say(`  of your VIN only: ${q.sent}  (the serial number and check digit are not sent)`);
  say("  NHTSA also sees your internet address, as with any web request.");
  try {
    const online = await lookupVpic(offline.vin, { fetch: o.fetch });
    if (o.json) o.log(JSON.stringify({ offline, sent: q, online }, null, 2));
    else for (const l of ["", ...onlineText(online)]) o.log(l);
    return 0;
  } catch (e) {
    if (!(e instanceof VpicError)) throw e;
    if (o.json) o.log(JSON.stringify({ offline, sent: q, onlineError: e.message }, null, 2));
    else o.log(`\nonline lookup failed: ${e.message}`);
    return 1;
  }
}
