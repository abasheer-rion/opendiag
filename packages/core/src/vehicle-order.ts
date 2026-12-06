/**
 * Vehicle order (FA, "Fahrzeugbestellung", also called VO): the list of options a BMW was built
 * with. Offline text parser, a read-only reader and a chassis join.
 *
 * READ docs/research/sprint/rd11-vehicle-order.md FIRST. Public sources say what the order is and
 * that it is plain text. They do NOT give the layout, the module for each generation, or the
 * UDS identifier. Everything here marked unverified is a working guess to be checked against the
 * owner's own car. Nothing in this file writes, imports or recalculates an order.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DiagClient } from "./client.ts";
import { NegativeResponse } from "./uds.ts";
import { QUICK_RANGE, ENET_EXCLUDED } from "./scan.ts";
import { readOnly } from "./transport.ts";
import type { DiagTransport } from "./transport.ts";
import { TimeoutError, ascii, toHex } from "./util.ts";
import type { Bytes } from "./util.ts";
import { VEHICLE_DATA_DIR, loadChassis } from "./vehicles.ts";
import type { ChassisRow, Confidence } from "./vehicles.ts";
import { decodeVin, vinProblems } from "./vin.ts";
import type { VinInfo } from "./vin.ts";

/** Longest text we will look at. Real orders are far shorter; this only stops runaway input. */
export const MAX_ORDER_CHARS = 16_384;

export interface SaCodeRow {
  code: string;
  /** Our own words. */
  name: string;
  source: { url: string; licence: string };
  confidence: Confidence;
  single_source: boolean;
  notes?: string;
}

export function loadSaCodes(dir = VEHICLE_DATA_DIR): SaCodeRow[] {
  return JSON.parse(readFileSync(join(dir, "bmw-sa-codes.json"), "utf8")) as SaCodeRow[];
}

export interface OrderOption {
  /** Without the marker, upper case. */
  code: string;
  /** As it appeared in the text. */
  raw: string;
  /** Present only for codes in our own sourced table. */
  description?: string;
  descriptionConfidence?: Confidence;
  descriptionSource?: string;
}

export interface OrderBuildDate {
  raw: string;
  month: number;
  /** Two digit years 00-79 are read as 20xx and 80-99 as 19xx. Our assumption. */
  year: number;
  /** A build code, not the production day (a forum answer matched it to the door sticker month, E-series era). */
  note: string;
}

export interface VehicleOrder {
  /** Four character code near the start. What it means is unknown (no clean public table). */
  typeKey?: string;
  buildDate?: OrderBuildDate;
  /** A chassis code found in the text, if one is there. */
  seriesHint?: string;
  /** A VIN found in the text. */
  vin?: string;
  options: OrderOption[];
  /** Entries with a marker we recall but cannot confirm (E, HO, Z). Kept verbatim, not interpreted. */
  otherMarked: string[];
  /** Everything else, verbatim and in order. */
  unknown: string[];
  /** Why parts could not be read. Empty means every token was placed. */
  errors: string[];
  /** Things that are odd but did not stop reading. */
  warnings: string[];
  /** How many tokens were recognised (of any kind). */
  recognised: number;
  layoutNote: string;
}

export const LAYOUT_NOTE =
  "Layout is UNVERIFIED: no public source gives it. Recognised so far: #MMYY date, $CODE options, a 17 character VIN, a chassis code, a four character type key near the start.";

const MIN_RECOGNISED_WARNING = "nothing in this text matched the layout we expect";

/** Printable ASCII only. Anything else (NULs, control bytes, high bytes) becomes a space. */
function toPrintable(input: string | Bytes): { text: string; replaced: number } {
  const raw = typeof input === "string" ? input : Array.from(input, (b) => String.fromCharCode(b)).join("");
  let replaced = 0;
  let text = "";
  for (const ch of raw) {
    const c = ch.charCodeAt(0);
    if (c === 0x0a || c === 0x0d || c === 0x09 || (c >= 0x20 && c < 0x7f)) text += ch;
    else {
      replaced++;
      text += " ";
    }
  }
  return { text, replaced };
}

const emptyOrder = (errors: string[]): VehicleOrder => ({
  options: [], otherMarked: [], unknown: [], errors, warnings: [], recognised: 0, layoutNote: LAYOUT_NOTE,
});

/**
 * Read an order text. Never throws: bad input comes back as `errors`. Unknown entries are kept
 * word for word. Order of the entries is kept as found.
 */
export function parseVehicleOrder(input: string | Bytes, opts: { codes?: SaCodeRow[]; chassisCodes?: readonly string[] } = {}): VehicleOrder {
  try {
    return parseInner(input, opts);
  } catch (e) {
    return emptyOrder([`could not read this text: ${e instanceof Error ? e.message : String(e)}`]);
  }
}

function parseInner(input: string | Bytes, opts: { codes?: SaCodeRow[]; chassisCodes?: readonly string[] }): VehicleOrder {
  if (typeof input !== "string" && !(input instanceof Uint8Array)) return emptyOrder(["input is not text"]);
  const length = input.length;
  if (length === 0) return emptyOrder(["empty text"]);
  if (length > MAX_ORDER_CHARS) return emptyOrder([`text is ${length} characters; refusing more than ${MAX_ORDER_CHARS}`]);
  // Fixed-size fields are often padded at the end with 0x00 or 0xFF. Padding is not "junk", so
  // it is cut off before judging how much of the reply is text.
  let end = input.length;
  if (typeof input !== "string") while (end > 0 && (input[end - 1] === 0x00 || input[end - 1] === 0xff)) end--;
  const trimmed: string | Bytes = typeof input === "string" || end === input.length ? input : input.subarray(0, end);
  const padding = length - trimmed.length;
  if (trimmed.length === 0) return emptyOrder(["the reply is only padding bytes"]);
  const { text, replaced } = toPrintable(trimmed);
  if (replaced > trimmed.length / 5) return emptyOrder([`${replaced} of ${trimmed.length} characters are not printable text; this does not look like a text order`]);

  const codes = new Map((opts.codes ?? loadSaCodes()).map((r) => [r.code, r]));
  const chassis = new Set((opts.chassisCodes ?? loadChassis().map((r) => r.code)).map((c) => c.toUpperCase()));
  const out = emptyOrder([]);
  if (padding > 0) out.warnings.push(`${padding} padding byte(s) at the end were ignored`);
  if (replaced > 0) out.warnings.push(`${replaced} non-printable character(s) were treated as spaces`);

  // Markers can touch the text before them ("$255$258"), so split in front of them.
  const tokens = text.replace(/([$#])/g, " $1").split(/[\s,;|]+/).filter(Boolean);
  let seenMarker = false;
  const seenCodes = new Set<string>();

  for (const raw of tokens) {
    const t = raw.toUpperCase();
    let m: RegExpMatchArray | null;
    if (t.startsWith("#")) {
      seenMarker = true;
      m = t.match(/^#(\d{2})(\d{2})$/);
      const month = m ? Number(m[1]) : 0;
      if (!m || month < 1 || month > 12) {
        out.errors.push(`date "${raw}" is not #MMYY with a month from 01 to 12`);
        out.unknown.push(raw);
      } else if (out.buildDate) {
        out.warnings.push(`second date "${raw}" ignored (first was ${out.buildDate.raw})`);
        out.unknown.push(raw);
      } else {
        const yy = Number(m[2]);
        out.buildDate = {
          raw, month, year: yy <= 79 ? 2000 + yy : 1900 + yy,
          note: "a build code (month and year), not the production day",
        };
        out.recognised++;
      }
    } else if (t.startsWith("$")) {
      seenMarker = true;
      m = t.match(/^\$([0-9A-Z]{3,4})$/);
      if (!m) {
        out.errors.push(`option "${raw}" is not $ and then 3 or 4 letters or digits`);
        out.unknown.push(raw);
      } else {
        const code = m[1] as string;
        if (seenCodes.has(code)) {
          out.warnings.push(`option ${code} appears more than once`);
          continue;
        }
        seenCodes.add(code);
        const row = codes.get(code);
        out.options.push({
          code, raw,
          ...(row ? { description: row.name, descriptionConfidence: row.confidence, descriptionSource: row.source.url } : {}),
        });
        out.recognised++;
      }
    } else if (t.length === 17 && vinProblems(t).length === 0) {
      if (out.vin) out.warnings.push(`second VIN-shaped entry ignored`);
      else {
        out.vin = t;
        out.recognised++;
      }
    } else if (chassis.has(t)) {
      if (out.seriesHint && out.seriesHint !== t) out.warnings.push(`second chassis code "${raw}" ignored (first was ${out.seriesHint})`);
      else {
        out.seriesHint = t;
        out.recognised++;
      }
    } else if (!seenMarker && !out.typeKey && /^[0-9A-Z]{4}$/.test(t) && /[0-9]/.test(t) && /[A-Z]/.test(t)) {
      out.typeKey = t;
      out.recognised++;
    } else if (/^(HO|E|Z)(?=[0-9A-Z]*[0-9])[0-9A-Z]+$/.test(t)) {
      out.otherMarked.push(raw);
      out.recognised++;
    } else out.unknown.push(raw);
  }
  if (out.recognised === 0) out.errors.push(MIN_RECOGNISED_WARNING);
  return out;
}

/* ---------- chassis join ---------- */

export interface ChassisCandidate {
  code: string;
  confidence: Confidence;
  /** Plain reasons, one per fact used. */
  basis: string[];
  models: string[];
  years: { from: number; to: number | null };
}

export interface OrderChassis {
  candidates: ChassisCandidate[];
  /** The type key is never mapped: there is no clean public table. */
  typeKey: { value: string | null; mapped: false; note: string };
  vin: { vin: string; make: string | null; modelYears: number[]; checkDigitMatches: boolean } | null;
  notes: string[];
}

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const lower = (a: Confidence, b: Confidence): Confidence => (RANK[a] <= RANK[b] ? a : b);

/**
 * Chassis candidates for an order. Only an explicit chassis code in the text (or given by the
 * caller) produces a candidate, and the confidence is capped at "low" because the text layout is
 * unverified. The build year and the VIN make and year can only agree or disagree with it.
 * Never picks one for the owner.
 */
export function chassisFromOrder(order: VehicleOrder, extra: { vin?: string; seriesHint?: string } = {}, rows: ChassisRow[] = loadChassis()): OrderChassis {
  const notes: string[] = [];
  const vinText = extra.vin ?? order.vin;
  const decoded = vinText ? decodeVin(vinText) : undefined;
  let vin: OrderChassis["vin"] = null;
  let vinInfo: VinInfo | undefined;
  if (decoded?.ok) {
    vinInfo = decoded;
    vin = {
      vin: decoded.vin,
      make: decoded.maker?.make ?? null,
      modelYears: decoded.modelYear.candidates,
      checkDigitMatches: decoded.checkDigit.matches,
    };
  } else if (vinText) notes.push(`the VIN given is not usable: ${decoded && !decoded.ok ? decoded.problems.join("; ") : "unknown"}`);

  const hint = (extra.seriesHint ?? order.seriesHint)?.toUpperCase();
  const candidates: ChassisCandidate[] = [];
  if (hint) {
    for (const r of rows.filter((x) => x.code.toUpperCase() === hint)) {
      const basis = [`chassis code ${hint} written in the order text (layout unverified)`];
      // The text layout is unverified, so nothing here can be better than low.
      let conf: Confidence = "low";
      const year = order.buildDate?.year;
      if (year !== undefined) {
        const inside = year >= r.years.from - 1 && (r.years.to === null || year <= r.years.to + 1);
        if (inside) basis.push(`build year ${year} fits ${r.years.from} to ${r.years.to ?? "now"} (a year either side allowed)`);
        else {
          basis.push(`build year ${year} is OUTSIDE ${r.years.from} to ${r.years.to ?? "now"}`);
          notes.push(`build year ${year} does not fit chassis ${r.code}`);
        }
      }
      if (vinInfo?.maker) {
        if (vinInfo.maker.make === r.brand) basis.push(`VIN maker ${vinInfo.maker.make} matches the brand`);
        else {
          basis.push(`VIN maker ${vinInfo.maker.make} does NOT match the brand ${r.brand}`);
          notes.push(`VIN maker ${vinInfo.maker.make} and chassis brand ${r.brand} disagree`);
        }
      }
      conf = lower(conf, r.confidence);
      candidates.push({ code: r.code, confidence: conf, basis, models: r.models, years: r.years });
    }
    if (!candidates.length) notes.push(`chassis code ${hint} is not in our table`);
  } else notes.push("no chassis code in the order text, so no chassis candidate. The type key cannot be mapped: there is no clean public table.");

  return {
    candidates,
    typeKey: {
      value: order.typeKey ?? null,
      mapped: false,
      note: "what the type key means is unknown; it is shown as read",
    },
    vin,
    notes,
  };
}

/* ---------- read ---------- */

/**
 * The method, as far as public sources go. Always attached to a read result so nobody mistakes
 * a successful read for a confirmed method.
 */
export const ORDER_METHOD = {
  status: "unconfirmed",
  confidence: "low",
  holder: "front electronics module on F cars (medium); not known for E or G cars",
  service: "UDS ReadDataByIdentifier (0x22). The identifier is NOT known from any public source: it must come from the owner's own lawful capture.",
  note: "See docs/research/sprint/rd11-vehicle-order.md. A reply that parses is not proof the method is right; report what the car sends.",
} as const;

export const DEFAULT_ORDER_TIMEOUT_MS = 1500;

export type OrderReadErrorKind = "bad-request" | "no-answer" | "not-offered" | "locked" | "refused" | "bad-reply";

export interface OrderReadError {
  kind: OrderReadErrorKind;
  message: string;
  nrc?: number;
}

export interface OrderReadBase {
  method: typeof ORDER_METHOD;
  target: string;
  did: string;
}

export type OrderReadResult =
  | (OrderReadBase & {
      ok: true;
      /** Text as received (printable part). Contains the VIN if the car put it there: keep local. */
      text: string;
      rawHex: string;
      length: number;
      order: VehicleOrder;
      /** VIN read from the same module, if it answered. */
      moduleVin: string | null;
      chassis: OrderChassis;
      unconfirmed: string;
    })
  | (OrderReadBase & { ok: false; error: OrderReadError });

const hex2 = (n: number) => "0x" + n.toString(16).toUpperCase().padStart(2, "0");

/** Why a request would not be sent at all. Same one-byte read range the session uses. */
export function orderRequestProblems(target: number, did: number): string[] {
  const out: string[] = [];
  if (!Number.isInteger(target) || target < QUICK_RANGE[0] || target > QUICK_RANGE[1] || ENET_EXCLUDED.has(target)) {
    out.push(`target must be a module address from ${hex2(QUICK_RANGE[0])} to ${hex2(QUICK_RANGE[1])} (no broadcast or tester addresses)`);
  }
  if (!Number.isInteger(did) || did < 0 || did > 0xffff) out.push("identifier must be two bytes, 0x0000 to 0xFFFF");
  return out;
}

/**
 * Ask one module for one data identifier and read the reply as an order. Read-only: the
 * transport is wrapped in the read guard here. Does NOT guess an identifier or sweep: the caller
 * supplies both. Timeouts and refusals come back as `error`; a lost link still throws.
 */
export async function readVehicleOrder(
  transport: DiagTransport,
  opts: { target: number; did: number; timeoutMs?: number; readVin?: boolean },
): Promise<OrderReadResult> {
  const base: OrderReadBase = { method: ORDER_METHOD, target: Number.isInteger(opts.target) ? hex2(opts.target) : String(opts.target), did: Number.isInteger(opts.did) ? "0x" + opts.did.toString(16).toUpperCase().padStart(4, "0") : String(opts.did) };
  const problems = orderRequestProblems(opts.target, opts.did);
  if (problems.length) return { ...base, ok: false, error: { kind: "bad-request", message: `nothing was sent: ${problems.join("; ")}` } };
  const timeoutMs = opts.timeoutMs ?? DEFAULT_ORDER_TIMEOUT_MS;
  const c = new DiagClient(readOnly(transport));
  let bytes: Bytes;
  try {
    bytes = await c.readDataByIdentifier(opts.target, opts.did, timeoutMs);
  } catch (e) {
    if (e instanceof TimeoutError) {
      return { ...base, ok: false, error: { kind: "no-answer", message: `no answer from ${base.target} within ${timeoutMs} ms: the module may be absent, asleep or not on this link` } };
    }
    if (e instanceof NegativeResponse) {
      const kind: OrderReadErrorKind = e.nrc === 0x31 ? "not-offered" : [0x11, 0x12, 0x7e, 0x7f].includes(e.nrc) ? "not-offered" : e.nrc === 0x33 ? "locked" : "refused";
      const why = e.nrc === 0x31 ? "does not have that identifier" : kind === "not-offered" ? "does not offer that read in the default session" : kind === "locked" ? "wants security access (not attempted)" : "refused the read";
      return { ...base, ok: false, error: { kind, nrc: e.nrc, message: `module ${base.target} ${why} (${e.message}). Nothing else was tried.` } };
    }
    if (e instanceof Error && /echoed the wrong DID|unexpected response/.test(e.message)) {
      return { ...base, ok: false, error: { kind: "bad-reply", message: e.message } };
    }
    throw e;
  }
  if (bytes.length === 0) return { ...base, ok: false, error: { kind: "bad-reply", message: "the module answered with no data" } };

  let moduleVin: string | null = null;
  if (opts.readVin !== false) {
    try {
      const v = ascii(await c.readDataByIdentifier(opts.target, 0xf190, timeoutMs)).trim();
      if (vinProblems(v).length === 0) moduleVin = v;
    } catch (e) {
      if (!(e instanceof TimeoutError || e instanceof NegativeResponse)) throw e;
    }
  }
  const order = parseVehicleOrder(bytes);
  return {
    ...base,
    ok: true,
    text: toPrintable(bytes).text,
    rawHex: toHex(bytes, ""),
    length: bytes.length,
    order,
    moduleVin,
    chassis: chassisFromOrder(order, moduleVin ? { vin: moduleVin } : {}),
    unconfirmed: "UNCONFIRMED method: the identifier and the text layout come from the caller and from guesses, not from a public source. Compare with the owner's own tool before trusting any field.",
  };
}
