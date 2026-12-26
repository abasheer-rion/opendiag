/**
 * Logging profiles: a named list of read-only signals, how to turn each answer into a number, how often to ask, and
 * which named checks to run over the recording afterwards.
 *
 * Look only, by construction. A signal is a module address and one data identifier. There is no field for a service,
 * a session, a routine or a frame, so a profile has nothing to put one in: the only request a profile can ever lead to is
 * "read data by identifier" (service 0x22) built by `readFrame` below, and `assertReadFrame` runs the built frame through
 * the hard ceiling and refuses anything else. A profile file is checked when it is loaded and again when a log starts.
 *
 * Clean-room. Every identifier in a built-in profile is a placeholder that has not been read from any car.
 */
import { checkFrame } from "./ceiling.ts";

export const LOG_LIMITS = Object.freeze({
  /** A profile file larger than this is refused before it is parsed. */
  maxFileBytes: 64 * 1024,
  maxSignals: 24,
  maxChecks: 16,
  maxTriggers: 8,
  maxText: 80,
  maxDescription: 400,
  /** Fastest one signal may be asked for. */
  maxHzPerSignal: 5,
  minHzPerSignal: 0.05,
  maxDurationS: 3600,
  maxByte: 15,
  maxDepth: 6,
  /** Smallest scale (either sign). Readings are kept to 6 decimals, so anything smaller would silently read as 0. */
  minScale: 1e-5,
});

/** The most requests per second one log may make, in all. A start value: a real car has not measured it. */
export const LOG_BUDGET_HZ = 10;
/** Never two requests closer than this, whatever the profile says. Not below the data browser's own rate limit (a test pins that). */
export const LOG_MIN_GAP_MS = 40;

export const LOG_TYPES = ["u8", "i8", "u16", "i16", "u32", "i32"] as const;
export type LogType = (typeof LOG_TYPES)[number];
const SIZE: Record<LogType, number> = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4 };

/** The only units a signal may carry. A unit outside the list is refused, so a wrong or made-up unit cannot be shown. */
export const LOG_UNITS = ["V", "A", "°C", "rpm", "%", "kPa", "hPa", "bar", "km/h", "λ", "ms", "s", "Nm", "°", "km", "mm", "mg/stroke", "L/h", "count"] as const;
export type LogUnit = (typeof LOG_UNITS)[number];

export interface Decode {
  type: LogType;
  endian: "big" | "little";
  /** Which byte of the answer (after the identifier) the number starts at. */
  byte: number;
  /** value = raw * scale + offset */
  scale: number;
  offset: number;
  unit: LogUnit;
  /** A value outside this range is kept but marked implausible. Not a limit on the car. */
  min?: number;
  max?: number;
}

export interface SignalDef {
  id: string;
  label: string;
  /** The module's diagnostic address. */
  module: number;
  /** The data identifier read with service 0x22. */
  did: number;
  decode: Decode;
  hz: number;
  /** Where the identifier and layout come from. Every built-in one is a guess until a real car has been read. */
  basis: "guess" | "owner" | "read-on-car";
}

export interface TriggerDef {
  signal: string;
  when: "above" | "below";
  value: number;
  /** The words put in the recording as a marker. A trigger only writes a marker into the file. It never sends anything. */
  mark: string;
}

export interface Condition {
  signal: string;
  min?: number;
  max?: number;
}

export type CheckDef =
  | { id: string; name: string; kind: "within"; signal: string; min?: number; max?: number; forS: number; when?: Condition; warnMargin?: number }
  | { id: string; name: string; kind: "reaches"; signal: string; value: number; direction: "at-least" | "at-most"; withinS: number; when?: Condition }
  | { id: string; name: string; kind: "spread"; signals: string[]; maxSpread: number; when?: Condition };

export interface LogProfile {
  schema: 1;
  id: string;
  name: string;
  version: number;
  description: string;
  /** The car family this was written for. */
  car: string;
  status: "unverified" | "owner-verified";
  /** Seconds, or null to run until stopped. */
  durationS: number | null;
  signals: SignalDef[];
  triggers: TriggerDef[];
  checks: CheckDef[];
}

export type ProfileResult = { ok: true; profile: LogProfile } | { ok: false; why: string };

const bad = (why: string): { ok: false; why: string } => ({ ok: false, why });

/** Names that would mean a profile is trying to say something other than "read this identifier". Refused by name with their own message. */
const FORBIDDEN_FIELD = /^(service|sid|sub|subfunction|session|routine|write|frame|request|bytes|data|payload|hex|command|cmd|exec|key|seed|security|reset|flash|control|actuator|output|io|clear|coding)$/i;

const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
const SIGNAL_ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
const TEXT_RE = /^[\p{L}\p{N} .,'()/%+:°λ-]+$/u;

function isPlain(v: unknown): v is Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

function strict(o: Record<string, unknown>, allowed: readonly string[], what: string): string | undefined {
  for (const k of Object.keys(o)) {
    if (FORBIDDEN_FIELD.test(k)) return `${what}: "${k}" is not something a profile can say. A profile only names identifiers to read.`;
    if (!allowed.includes(k)) return `${what}: unknown field "${k}"`;
  }
  return undefined;
}

function text(v: unknown, what: string, max: number): string | undefined {
  if (typeof v !== "string" || v.trim().length === 0 || v.length > max || !TEXT_RE.test(v)) return `${what} must be 1 to ${max} plain characters`;
  return undefined;
}

function num(v: unknown, what: string, min: number, max: number): string | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) return `${what} must be a number from ${min} to ${max}`;
  return undefined;
}

function whole(v: unknown, what: string, min: number, max: number): string | undefined {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return `${what} must be a whole number from ${min} to ${max}`;
  return undefined;
}

/** How deep a parsed value goes, to refuse a nest before walking it. */
function depth(v: unknown, d = 0): number {
  if (d > LOG_LIMITS.maxDepth + 2) return d;
  if (Array.isArray(v)) return v.reduce<number>((m, x) => Math.max(m, depth(x, d + 1)), d + 1);
  if (typeof v === "object" && v !== null) return Object.values(v).reduce<number>((m, x) => Math.max(m, depth(x, d + 1)), d + 1);
  return d;
}

function parseDecode(v: unknown, at: string): { d: Decode } | { why: string } {
  if (!isPlain(v)) return { why: `${at}: decode must be an object` };
  const f = strict(v, ["type", "endian", "byte", "scale", "offset", "unit", "min", "max"], `${at} decode`);
  if (f) return { why: f };
  if (!(LOG_TYPES as readonly unknown[]).includes(v.type)) return { why: `${at}: type must be one of ${LOG_TYPES.join(", ")}` };
  if (v.endian !== "big" && v.endian !== "little") return { why: `${at}: endian must be big or little` };
  const e1 = whole(v.byte, `${at}: byte`, 0, LOG_LIMITS.maxByte);
  if (e1) return { why: e1 };
  const e2 = num(v.scale, `${at}: scale`, -1e9, 1e9);
  if (e2) return { why: e2 };
  if (v.scale === 0) return { why: `${at}: scale cannot be zero` };
  // Values are kept to 6 decimals. A scale smaller than that would turn every reading into 0 without saying so.
  if (Math.abs(v.scale as number) < LOG_LIMITS.minScale) return { why: `${at}: scale must be at least ${LOG_LIMITS.minScale} either way, or every reading would round to 0` };
  const e3 = num(v.offset, `${at}: offset`, -1e9, 1e9);
  if (e3) return { why: e3 };
  if (!(LOG_UNITS as readonly unknown[]).includes(v.unit)) return { why: `${at}: unit must be one of ${LOG_UNITS.join(" ")}` };
  const d: Decode = { type: v.type as LogType, endian: v.endian, byte: v.byte as number, scale: v.scale as number, offset: v.offset as number, unit: v.unit as LogUnit };
  for (const k of ["min", "max"] as const) {
    if (v[k] === undefined) continue;
    const e = num(v[k], `${at}: ${k}`, -1e12, 1e12);
    if (e) return { why: e };
    d[k] = v[k] as number;
  }
  if (d.min !== undefined && d.max !== undefined && d.min > d.max) return { why: `${at}: min is above max` };
  return { d };
}

function parseCondition(v: unknown, at: string, ids: ReadonlySet<string>): { c: Condition } | { why: string } {
  if (!isPlain(v)) return { why: `${at}: when must be an object` };
  const f = strict(v, ["signal", "min", "max"], `${at} when`);
  if (f) return { why: f };
  if (typeof v.signal !== "string" || !ids.has(v.signal)) return { why: `${at}: when names a signal that is not in the profile` };
  const c: Condition = { signal: v.signal };
  for (const k of ["min", "max"] as const) {
    if (v[k] === undefined) continue;
    const e = num(v[k], `${at}: when ${k}`, -1e12, 1e12);
    if (e) return { why: e };
    c[k] = v[k] as number;
  }
  if (c.min === undefined && c.max === undefined) return { why: `${at}: when needs a min or a max` };
  return { c };
}

/**
 * Checks one profile that was already parsed from JSON. Strict: unknown fields, forbidden field names, wrong types and
 * sizes are all refused with a plain reason. It returns a fresh object, so nothing the caller still holds can change it later.
 */
export function checkProfile(raw: unknown): ProfileResult {
  if (depth(raw) > LOG_LIMITS.maxDepth) return bad("The profile is nested too deeply.");
  if (!isPlain(raw)) return bad("A profile must be an object.");
  const top = strict(raw, ["schema", "id", "name", "version", "description", "car", "status", "durationS", "signals", "triggers", "checks"], "profile");
  if (top) return bad(top);
  if (raw.schema !== 1) return bad("profile: this app reads profile schema 1 only");
  if (typeof raw.id !== "string" || !ID_RE.test(raw.id)) return bad("profile: id must be 2 to 40 lower-case letters, digits or dashes");
  for (const [k, max] of [["name", LOG_LIMITS.maxText], ["description", LOG_LIMITS.maxDescription], ["car", LOG_LIMITS.maxText]] as const) {
    const e = text(raw[k], `profile: ${k}`, max);
    if (e) return bad(e);
  }
  const ev = whole(raw.version, "profile: version", 1, 10_000);
  if (ev) return bad(ev);
  if (raw.status !== "unverified" && raw.status !== "owner-verified") return bad("profile: status must be unverified or owner-verified");
  if (raw.durationS !== null) {
    const e = whole(raw.durationS, "profile: durationS", 1, LOG_LIMITS.maxDurationS);
    if (e) return bad(e);
  }
  if (!Array.isArray(raw.signals) || raw.signals.length < 1 || raw.signals.length > LOG_LIMITS.maxSignals) return bad(`profile: give 1 to ${LOG_LIMITS.maxSignals} signals`);
  const signals: SignalDef[] = [];
  const ids = new Set<string>();
  for (const [i, s] of raw.signals.entries()) {
    const at = `signal ${i + 1}`;
    if (!isPlain(s)) return bad(`${at} must be an object`);
    const f = strict(s, ["id", "label", "module", "did", "decode", "hz", "basis"], at);
    if (f) return bad(f);
    if (typeof s.id !== "string" || !SIGNAL_ID_RE.test(s.id)) return bad(`${at}: id must be 1 to 24 lower-case letters, digits or dashes`);
    if (ids.has(s.id)) return bad(`${at}: id "${s.id}" is used twice`);
    ids.add(s.id);
    const el = text(s.label, `${at}: label`, LOG_LIMITS.maxText);
    if (el) return bad(el);
    const em = whole(s.module, `${at}: module`, 0, 0xef);
    if (em) return bad(em);
    if (s.module === 0xdf) return bad(`${at}: module 223 is not a module`);
    const ed = whole(s.did, `${at}: did`, 0, 0xffff);
    if (ed) return bad(ed);
    const eh = num(s.hz, `${at}: hz`, LOG_LIMITS.minHzPerSignal, LOG_LIMITS.maxHzPerSignal);
    if (eh) return bad(eh);
    if (s.basis !== "guess" && s.basis !== "owner" && s.basis !== "read-on-car") return bad(`${at}: basis must be guess, owner or read-on-car`);
    const dec = parseDecode(s.decode, at);
    if ("why" in dec) return bad(dec.why);
    signals.push({ id: s.id, label: (s.label as string).trim(), module: s.module as number, did: s.did as number, decode: dec.d, hz: s.hz as number, basis: s.basis });
  }
  const triggers: TriggerDef[] = [];
  if (!Array.isArray(raw.triggers) || raw.triggers.length > LOG_LIMITS.maxTriggers) return bad(`profile: triggers must be a list of at most ${LOG_LIMITS.maxTriggers}`);
  for (const [i, t] of raw.triggers.entries()) {
    const at = `trigger ${i + 1}`;
    if (!isPlain(t)) return bad(`${at} must be an object`);
    const f = strict(t, ["signal", "when", "value", "mark"], at);
    if (f) return bad(f);
    if (typeof t.signal !== "string" || !ids.has(t.signal)) return bad(`${at}: names a signal that is not in the profile`);
    if (t.when !== "above" && t.when !== "below") return bad(`${at}: when must be above or below`);
    const ev2 = num(t.value, `${at}: value`, -1e12, 1e12);
    if (ev2) return bad(ev2);
    const em = text(t.mark, `${at}: mark`, LOG_LIMITS.maxText);
    if (em) return bad(em);
    triggers.push({ signal: t.signal, when: t.when, value: t.value as number, mark: (t.mark as string).trim() });
  }
  const checks: CheckDef[] = [];
  if (!Array.isArray(raw.checks) || raw.checks.length > LOG_LIMITS.maxChecks) return bad(`profile: checks must be a list of at most ${LOG_LIMITS.maxChecks}`);
  const checkIds = new Set<string>();
  for (const [i, c] of raw.checks.entries()) {
    const at = `check ${i + 1}`;
    if (!isPlain(c)) return bad(`${at} must be an object`);
    if (typeof c.id !== "string" || !SIGNAL_ID_RE.test(c.id) || checkIds.has(c.id)) return bad(`${at}: id must be unique, 1 to 24 lower-case letters, digits or dashes`);
    checkIds.add(c.id);
    const en = text(c.name, `${at}: name`, LOG_LIMITS.maxText);
    if (en) return bad(en);
    const withWhen = (def: object): string | undefined => {
      if (c.when === undefined) {
        checks.push(def as CheckDef);
        return undefined;
      }
      const w = parseCondition(c.when, at, ids);
      if ("why" in w) return w.why;
      checks.push({ ...def, when: w.c } as CheckDef);
      return undefined;
    };
    let err: string | undefined;
    if (c.kind === "within") {
      err = strict(c, ["id", "name", "kind", "signal", "min", "max", "forS", "when", "warnMargin"], at);
      if (err) return bad(err);
      if (typeof c.signal !== "string" || !ids.has(c.signal)) return bad(`${at}: names a signal that is not in the profile`);
      err = whole(c.forS, `${at}: forS`, 1, LOG_LIMITS.maxDurationS);
      if (err) return bad(err);
      const def: CheckDef = { id: c.id, name: (c.name as string).trim(), kind: "within", signal: c.signal, forS: c.forS as number };
      for (const k of ["min", "max", "warnMargin"] as const) {
        if (c[k] === undefined) continue;
        err = num(c[k], `${at}: ${k}`, k === "warnMargin" ? 0 : -1e12, 1e12);
        if (err) return bad(err);
        (def as unknown as Record<string, number>)[k] = c[k] as number;
      }
      if (def.min === undefined && def.max === undefined) return bad(`${at}: needs a min or a max`);
      if (def.min !== undefined && def.max !== undefined && def.min > def.max) return bad(`${at}: min is above max`);
      err = withWhen(def);
    } else if (c.kind === "reaches") {
      err = strict(c, ["id", "name", "kind", "signal", "value", "direction", "withinS", "when"], at);
      if (err) return bad(err);
      if (typeof c.signal !== "string" || !ids.has(c.signal)) return bad(`${at}: names a signal that is not in the profile`);
      err = num(c.value, `${at}: value`, -1e12, 1e12) ?? whole(c.withinS, `${at}: withinS`, 1, LOG_LIMITS.maxDurationS);
      if (err) return bad(err);
      if (c.direction !== "at-least" && c.direction !== "at-most") return bad(`${at}: direction must be at-least or at-most`);
      err = withWhen({ id: c.id, name: (c.name as string).trim(), kind: "reaches", signal: c.signal, value: c.value as number, direction: c.direction, withinS: c.withinS as number });
    } else if (c.kind === "spread") {
      err = strict(c, ["id", "name", "kind", "signals", "maxSpread", "when"], at);
      if (err) return bad(err);
      if (!Array.isArray(c.signals) || c.signals.length < 2 || c.signals.length > 8 || new Set(c.signals).size !== c.signals.length || c.signals.some((x) => typeof x !== "string" || !ids.has(x))) return bad(`${at}: signals must be 2 to 8 different signals of the profile`);
      err = num(c.maxSpread, `${at}: maxSpread`, 0, 1e12);
      if (err) return bad(err);
      err = withWhen({ id: c.id, name: (c.name as string).trim(), kind: "spread", signals: [...(c.signals as string[])], maxSpread: c.maxSpread as number });
    } else return bad(`${at}: kind must be within, reaches or spread`);
    if (err) return bad(err);
  }
  return {
    ok: true,
    profile: { schema: 1, id: raw.id, name: (raw.name as string).trim(), version: raw.version as number, description: (raw.description as string).trim(), car: (raw.car as string).trim(), status: raw.status, durationS: raw.durationS as number | null, signals, triggers, checks },
  };
}

/** A profile file as text. Size first, then JSON, then the schema. A duplicate key or a prototype key is refused. */
export function parseProfileText(textIn: string): ProfileResult {
  if (typeof textIn !== "string" || Buffer.byteLength(textIn, "utf8") > LOG_LIMITS.maxFileBytes) return bad(`A profile file can be at most ${LOG_LIMITS.maxFileBytes / 1024} KB.`);
  if (/"__proto__"|"constructor"|"prototype"/.test(textIn)) return bad("The profile uses a name that is not allowed.");
  let v: unknown;
  try {
    v = JSON.parse(textIn);
  } catch {
    return bad("The profile is not valid JSON.");
  }
  return checkProfile(v);
}

/** Every user profile id starts with this, so a file cannot take the place of a built-in profile. */
export const USER_PREFIX = "my-";

/** A user file may hold one profile or a list. Each one is checked on its own and the problems are listed, never hidden. */
export function parseUserProfiles(textIn: string, builtInIds: ReadonlySet<string>): { profiles: LogProfile[]; problems: string[] } {
  const profiles: LogProfile[] = [];
  const problems: string[] = [];
  if (typeof textIn !== "string" || Buffer.byteLength(textIn, "utf8") > LOG_LIMITS.maxFileBytes) return { profiles, problems: [`A profile file can be at most ${LOG_LIMITS.maxFileBytes / 1024} KB.`] };
  if (/"__proto__"|"constructor"|"prototype"/.test(textIn)) return { profiles, problems: ["The profile file uses a name that is not allowed."] };
  let v: unknown;
  try {
    v = JSON.parse(textIn);
  } catch {
    return { profiles, problems: ["The profile file is not valid JSON."] };
  }
  const list = Array.isArray(v) ? v : isPlain(v) && Array.isArray(v.profiles) && Object.keys(v).length === 1 ? v.profiles : [v];
  if (list.length > 20) return { profiles, problems: ["The profile file holds more than 20 profiles."] };
  const seen = new Set<string>();
  for (const [i, p] of list.entries()) {
    const r = checkProfile(p);
    if (!r.ok) problems.push(`Profile ${i + 1}: ${r.why}`);
    else if (!r.profile.id.startsWith(USER_PREFIX)) problems.push(`Profile ${i + 1}: the id must start with "${USER_PREFIX}" so it cannot stand in for a built-in profile.`);
    else if (builtInIds.has(r.profile.id) || seen.has(r.profile.id)) problems.push(`Profile ${i + 1}: the id "${r.profile.id}" is already used.`);
    else {
      seen.add(r.profile.id);
      profiles.push(r.profile);
    }
  }
  return { profiles, problems };
}

/** The one request a profile can lead to: read data by identifier. */
export const readFrame = (did: number): Uint8Array => Uint8Array.from([0x22, (did >> 8) & 0xff, did & 0xff]);

/**
 * Run-time check on a frame about to be sent for a signal: it must be exactly a read of that identifier, and the hard ceiling
 * (read mode, no permission to write) must let it through. Returns a reason, or undefined when fine.
 */
export function assertReadFrame(module: number, did: number, frame: Uint8Array): string | undefined {
  if (frame.length !== 3 || frame[0] !== 0x22 || ((frame[1] as number) << 8 | (frame[2] as number)) !== did) return "A log may only read one data identifier.";
  const v = checkFrame(module, frame, undefined, 0);
  return v.ok ? undefined : v.plain;
}

/** Bytes needed after the identifier to decode this signal. */
export const bytesNeeded = (d: Decode): number => d.byte + SIZE[d.type];

export type Decoded = { ok: true; raw: number; value: number; implausible: boolean } | { ok: false; why: "short" };

/** Turns the bytes after the identifier into a number: raw * scale + offset, with the type and byte order the profile names. */
export function decodeValue(d: Decode, data: Uint8Array): Decoded {
  const n = SIZE[d.type];
  if (data.length < d.byte + n) return { ok: false, why: "short" };
  let u = 0;
  for (let i = 0; i < n; i++) {
    const b = data[d.byte + (d.endian === "big" ? i : n - 1 - i)] as number;
    u = u * 256 + b;
  }
  let raw = u;
  if (d.type[0] === "i") {
    const half = 2 ** (8 * n - 1);
    if (u >= half) raw = u - 2 ** (8 * n);
  }
  const value = Math.round((raw * d.scale + d.offset) * 1e6) / 1e6;
  const implausible = (d.min !== undefined && value < d.min) || (d.max !== undefined && value > d.max);
  return { ok: true, raw, value, implausible };
}
