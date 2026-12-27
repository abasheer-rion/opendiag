// What the Scan and Sensors pages show and export, worked out from a scan record. No React here.
import type { DtcDetail } from "../../../../core/src/dtc-detail.ts";
import { decodeVin } from "../../../../core/src/vin.ts";
import type { ModuleRow } from "../../../../core/src/vehicles.ts";
import type { LiveRow } from "../car/live.ts";
import type { ModuleFault, ModuleRead, ScanRecord } from "../car/scan.ts";
import { convert, formatDistance, type Units } from "../settings/units.ts";

/**
 * Plain-words lines, built from core/data (see vite.config.ts). Standard codes by code: [text, how sure].
 * BMW module codes by "address:six hex digits": [text, how sure, longer note, bulletin address].
 */
export type CodeText = Readonly<Record<string, readonly [string, string, string?, string?]>>;

export const NOT_REPORTED = "Not reported";

/** A standard (SAE) code, as in core/src/dtc-text.ts. A maker's own numbers are never looked up. */
export function isGeneric(code: string): boolean {
  const d = code.charAt(1);
  if (code.charAt(0) === "P") return d === "0" || d === "2";
  return d === "0";
}

/** The code exactly as the car sent it. A module's three bytes are not the same thing as a P code. */
export const exactCode = (d: DtcDetail): string => d.udsHex ?? d.code;

/** A module's own fault number has no published meaning here, so only OBD lists are looked up. */
export function meaning(d: DtcDetail, table: CodeText): string | undefined {
  if (d.udsHex !== undefined || !isGeneric(d.code)) return undefined;
  const found = table[d.code];
  return found && `${found[0]} (unreviewed, ${found[1]} confidence)`;
}

export const NO_HELP = "No plain-words help for this code.";

export interface MakerLine {
  title: string;
  /** The whole line: what the bulletin says, and how far to trust it. */
  text: string;
  /** The public bulletin it rests on. */
  ref?: string;
}

const MAKER_CAVEAT = "unreviewed, %s confidence, and the bulletin may be for another BMW model";

/**
 * A BMW bulletin note for a module's own code. Only when the VIN says BMW, and only when both the module's address and
 * all three bytes match: the same number in another module or on another make means something else.
 */
export function makerLine(d: DtcDetail, table: CodeText, vin: string | null | undefined): MakerLine | undefined {
  if (d.udsHex === undefined || !vin) return undefined;
  const car = decodeVin(vin);
  if (!car.ok || car.maker?.make !== "BMW") return undefined;
  const found = table[`${d.module.slice(2)}:${d.udsHex}`];
  if (!found) return undefined;
  const [title, sure, note, ref] = found;
  const body = [title, note].filter(Boolean).map((s) => s!.replace(/\.$/, "")).join(". ");
  return { title, text: `BMW service bulletin note: ${body}. (${MAKER_CAVEAT.replace("%s", sure)})`, ...(ref ? { ref } : {}) };
}

const AREA: Record<string, string> = {
  "0": "fuel and air metering", "1": "fuel and air metering", "2": "fuel and air metering",
  "3": "ignition or misfire", "4": "emission controls", "5": "vehicle speed, idle control or inputs",
  "6": "engine computer or its outputs", "7": "transmission", "8": "transmission", "9": "transmission",
  A: "hybrid drive", B: "hybrid drive", C: "hybrid drive",
};
const NETWORK_AREA: Record<string, string> = {
  "0": "network power or bus problem", "1": "lost communication with a module", "2": "lost communication with a module",
  "3": "software or setup mismatch", "4": "invalid data received from a module",
};
const KIND: Record<string, string> = { P: "powertrain", C: "chassis", B: "body", U: "network" };

/** What can be said with no line for the code: only what its shape says, much as core/src/dtc-text.ts does. */
export function noLine(d: DtcDetail): string {
  // A module's three bytes are its own numbering, so their shape says nothing.
  if (d.udsHex !== undefined) return NO_HELP;
  if (!isGeneric(d.code)) return `${NO_HELP} It is not in the standard set, and we do not guess what it means.`;
  const letter = d.code.charAt(0);
  // P2 codes are not grouped by this digit the way P0 codes are (P2Axx is an oxygen sensor, not hybrid drive).
  const area = letter === "P" ? (d.code.charAt(1) === "0" ? AREA[d.code.charAt(2)] : undefined) : letter === "U" ? NETWORK_AREA[d.code.charAt(2)] : undefined;
  return `${NO_HELP} It is a standard ${KIND[letter]} code${area ? ` in this area: ${area}` : ""}.`;
}

const hasData = (r: ScanRecord) => !!r.vin || !!r.engine.stored || r.modules.list.length > 0;

/** The newest scan worth showing for a car: never one read from a different VIN. */
export const lastScan = (scans: readonly ScanRecord[], vin?: string): ScanRecord | undefined =>
  scans.find((r) => hasData(r) && (!vin || !r.vin || r.vin === vin));

export const moduleFaults = (r: ScanRecord): number => r.modules.list.reduce((n, m) => n + (m.faults?.length ?? 0), 0);

/** Codes in the other computers. A list that was never read is not a zero. */
export function moduleCodes(r: ScanRecord): string {
  const read = r.modules.list.filter((m) => m.faults).length;
  if (!read) return NOT_REPORTED;
  return read === r.modules.list.length ? String(moduleFaults(r)) : `${moduleFaults(r)} (${read} of ${r.modules.list.length} computers answered)`;
}

/** The computer's short name, without the address and marks the label carries. */
export const moduleShort = (m: ModuleRead): string => m.label.replace(" [safety-critical]", "").replace(/ \(0x[0-9A-F]+(, low confidence)?\)/, "");

/** What this computer looks after, from the name table. Nothing unless every matching entry says the same: never a guess. */
export function moduleJob(m: ModuleRead, rows: readonly ModuleRow[]): string | undefined {
  const names = m.name;
  if (!names) return undefined;
  const jobs = new Set(rows.filter((r) => r.address === names.address && names.candidates.some((c) => c.short === r.short && c.families.some((f) => r.families.includes(f)))).map((r) => r.function));
  return jobs.size === 1 ? [...jobs][0] : undefined;
}

/** The small line under a computer's name. The VIN it repeats is left out: it is already at the top of the scan. */
export function moduleLine(m: ModuleRead, job: string | undefined): string {
  const said = m.identification.find((i) => i.text && i.name !== "vin")?.text;
  return [job && moduleShort(m), `Address ${m.address.toString(16).toUpperCase().padStart(2, "0")}`, said].filter(Boolean).join(" · ");
}

/** Computers with codes first (most first), then those that gave no list, then those with none. Ties keep address order. */
export const codesFirst = (list: readonly ModuleRead[]): ModuleRead[] => {
  const rank = (m: ModuleRead) => (m.faults === null ? 0.5 : m.faults.length);
  return [...list].sort((a, b) => rank(b) - rank(a));
};

/** The warning lamp the engine computer says it is asking for. Not answered is not "off". */
export const lampText = (r: ScanRecord): string => {
  const ready = r.engine.readiness?.sinceClear;
  return ready ? (ready.lampOn ? "On" : "Off") : NOT_REPORTED;
};

/** All codes read in one scan, marked when some list is missing. */
export function codeTotal(r: ScanRecord): string {
  const { stored } = r.engine;
  const missing = !stored || r.modules.list.some((m) => !m.faults);
  if (!stored && !r.modules.list.some((m) => m.faults)) return "Codes not reported";
  return `${(stored?.length ?? 0) + moduleFaults(r)} codes${missing ? ", not all read" : ""}`;
}

export const count = (list: readonly unknown[] | null): string => (list ? String(list.length) : NOT_REPORTED);

export const odometerText = (r: ScanRecord, u?: Units): string =>
  r.odometer.km !== null ? formatDistance(r.odometer.km, u) : r.odometer.why === "not-supported" ? `${NOT_REPORTED} by this car` : NOT_REPORTED;

export const scanDate = (r: ScanRecord): string => new Date(r.started).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export const OUTCOME: Record<ScanRecord["outcome"], string> = {
  complete: "Finished",
  incomplete: "Cut off before the end",
  cancelled: "Stopped before the end",
  unplugged: "The adapter was unplugged before the end",
  failed: "Failed before the end",
};

export const MODULES_NOTE: Record<ScanRecord["modules"]["status"], string> = {
  "not-reached": "The other computers were not reached.",
  reading: "Still reading.",
  done: "Every address tried was read.",
  partial: "Stopped part way, so some computers may be missing.",
  "adapter-cannot": "This adapter cannot ask the other computers. Only the engine computer was read.",
  "not-can-500": "This car's network is not the kind module reading needs. Only the engine computer was read.",
  "none-answered": "No other computer answered.",
};

const value = (v: number, unit: string, u?: Units): string => {
  const c = convert(v, unit, u);
  return `${Number(c.value.toFixed(2))} ${c.unit}`.trim();
};
export { value as readingText };

export function faultText(d: DtcDetail | ModuleFault, table: CodeText, vin?: string | null): string {
  const lines = [`${exactCode(d)}${d.udsHex ? ` (first two bytes: ${d.code})` : ""} from ${d.module}${d.listedAs ? `, ${d.listedAs}` : ""}`];
  const maker = makerLine(d, table, vin);
  lines.push(`  Bytes: ${d.rawHex}`, `  ${meaning(d, table) ?? maker?.text ?? noLine(d)}`);
  if (maker?.ref) lines.push(`  Bulletin: ${maker.ref}`);
  if ("bits" in d) {
    lines.push(`  Status byte: ${d.status?.toString(16).toUpperCase().padStart(2, "0")}`, ...d.bits.map((b) => `    bit ${b.bit} ${b.name}: ${b.set ? "yes" : "no"}`));
    for (const [name, rec] of [["Snapshot", d.snapshot], ["Extended data", d.extended]] as const) lines.push(`  ${name}: ${rec ? rec.rawHex : NOT_REPORTED}`);
  }
  return lines.join("\n");
}

export function moduleText(m: ModuleRead, table: CodeText, vin?: string | null, rows: readonly ModuleRow[] = []): string {
  const job = moduleJob(m, rows);
  return [
    `${m.label}, address ${m.address.toString(16).toUpperCase().padStart(2, "0")}`,
    ...(job ? [`Looks after: ${job}`] : []),
    ...m.identification.map((i) => `${i.name}: ${i.text ?? i.hex}`),
    `Codes: ${count(m.faults)}`,
    ...(m.faults ?? []).map((f) => faultText(f, table, vin)),
    ...(m.notRun.length ? [`Checks not yet run (not faults): ${m.notRun.map(exactCode).join(", ")}`] : []),
    ...m.errors.map((e) => `Error: ${e}`),
  ].join("\n");
}

export function engineText(r: ScanRecord, table: CodeText, u?: Units): string {
  const e = r.engine;
  const out = ["Engine computer (OBD)"];
  for (const [name, list] of [["Stored", e.stored], ["Pending", e.pending], ["Permanent", e.permanent]] as const) {
    out.push(`${name} codes: ${count(list)}`, ...(list ?? []).map((d) => faultText(d, table)));
  }
  out.push(`Freeze frame: ${e.freeze ? (e.freeze.dtc ?? "") : NOT_REPORTED}`);
  for (const v of e.freeze?.values ?? []) out.push(`  ${v.name}: ${value(v.value, v.unit, u)}`);
  for (const x of e.freeze?.unknown ?? []) out.push(`  Number ${x.pid.toString(16)}: ${x.hex} (raw)`);
  out.push(`Calibration IDs: ${e.calibrationIds?.join(", ") || NOT_REPORTED}`, `Calibration check numbers: ${e.cvns?.join(", ") || NOT_REPORTED}`);
  return out.join("\n");
}

export function scanText(r: ScanRecord, table: CodeText, u?: Units, rows: readonly ModuleRow[] = []): string {
  return [
    r.simulated ? "SIMULATED CAR. Not read from a real one." : "OpenDiag scan",
    `Date: ${scanDate(r)} (${OUTCOME[r.outcome]})`,
    `VIN: ${r.vin ?? NOT_REPORTED}`,
    `Odometer: ${odometerText(r, u)}`,
    `Engine warning light: ${lampText(r)}`,
    "",
    engineText(r, table, u),
    "",
    `Other computers: ${r.modules.list.length}. ${MODULES_NOTE[r.modules.status]}`,
    ...codesFirst(r.modules.list).flatMap((m) => ["", moduleText(m, table, r.vin, rows)]),
    ...(r.errors.length ? ["", ...r.errors.map((e) => `Error: ${e}`)] : []),
    "",
  ].join("\n");
}

export const SENSORS_KEY = "opendiag.coder.sensors";

/** The ticked sensors. Anything unreadable is nothing ticked. */
export function readSelection(text: string | null): number[] {
  try {
    const list: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(list) ? [...new Set(list.filter((p): p is number => Number.isInteger(p) && p > 0 && p <= 255))] : [];
  } catch {
    return [];
  }
}

export interface LiveSample {
  at: number;
  /** By sensor number. null: no answer. */
  values: Record<number, number | null>;
}

/** Thirty minutes at two a second. */
export const MAX_LIVE_SAMPLES = 3600;

/** An undecoded reply is written as its bytes, leading zeros kept. */
export const rawHex = (v: number, size = 1): string => {
  const h = v.toString(16).toUpperCase();
  return `0x${h.padStart(Math.max(size * 2, h.length + (h.length % 2)), "0")}`;
};

export function liveCsv(samples: readonly LiveSample[], rows: readonly Pick<LiveRow, "pid" | "name" | "unit" | "size">[], simulated: boolean, u?: Units): string {
  const cell = (v: string) => `"${v.replaceAll('"', '""')}"`;
  const head = ["time", "seconds", ...rows.map((r) => cell(`${r.name} (${convert(0, r.unit, u).unit})${simulated ? " simulated" : ""}`))];
  const first = samples[0]?.at ?? 0;
  const lines = samples.map((s) => [
    new Date(s.at).toISOString(),
    (s.at - first) / 1000,
    ...rows.map((r) => {
      const v = s.values[r.pid];
      if (v !== null && v !== undefined && r.unit === "raw") return rawHex(v, r.size);
      return v === null || v === undefined ? "" : Number(convert(v, r.unit, u).value.toFixed(3));
    }),
  ]);
  return [head, ...lines].map((l) => l.join(",")).join("\n") + "\n";
}
