// Rules for the connection screen: address checks, the timing clamp, what forces a connection read only, the verdict line
// and the list of ways in. Plain TypeScript with no imports at all, so the window and the main process run the SAME code
// (main imports this file on purpose, and refuses what the window only warns about). Tested on plain Node.
// Every number marked "guess" is ours and has not been measured on a car.

export const DEFAULT_PORT = 6801;
/** The tester address on ENET. Medium-high confidence, from public pages (see scan.ts). */
export const DEFAULT_TESTER = 0xf4;
/** Central gateway. Unverified for the F30. Kept in a profile for the record: nothing here sends to it by itself. */
export const DEFAULT_GATEWAY = 0x10;

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
export const hexByte = (n: number): string => `0x${hex2(n)}`;

/* ------------------------------------------------------------------ addresses */

export type HostClass = "loopback" | "link-local" | "private" | "public" | "invalid";

/** Which kind of IPv4 address this is. Leading zeros and anything but four plain numbers are invalid, as in main. */
export function classifyHost(h: string): HostClass {
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return "invalid";
  const p = m.slice(1);
  if (p.some((s) => (s.length > 1 && s.startsWith("0")) || Number(s) > 255)) return "invalid";
  const a = Number(p[0]);
  const b = Number(p[1]);
  if (a === 127) return "loopback";
  if (a === 169 && b === 254) return "link-local";
  if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return "private";
  return "public";
}

/** One line of reason, empty when the address may be used. */
export function hostReason(h: string): string {
  const c = classifyHost(h);
  if (c === "invalid") return "not an IPv4 address, four numbers like 169.254.1.1";
  if (c === "public") return "not a local address";
  return "";
}

export function parseHexByte(s: string): number | undefined {
  const t = s.trim().replace(/^0x/i, "");
  return /^[0-9a-fA-F]{1,2}$/.test(t) ? parseInt(t, 16) : undefined;
}

export function hexReason(s: string): string {
  return parseHexByte(s) === undefined ? "hex 00-FF" : "";
}

export function parsePortText(s: string): number | undefined {
  const t = s.trim();
  if (!/^\d{1,5}$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 1 && n <= 65535 ? n : undefined;
}

export const portReason = (s: string): string => (parsePortText(s) === undefined ? "port 1-65535" : "");

/** The tester address must sit in the block the scan never sends to (0xF0 to 0xFF), so a typed value can never name a module. */
export const testerReason = (n: number): string => (n >= 0xf0 && n <= 0xff ? "" : "tester address 0xF0-0xFF");
/** The gateway address is a module address: not the broadcast 0xDF and not the tester block. */
export const gatewayReason = (n: number): string => (n >= 0x00 && n <= 0xef && n !== 0xdf ? "" : "gateway address 0x00-0xEF, not 0xDF");

/* ------------------------------------------------------------------ timing */

export interface Timing {
  /** Tester present interval. Only runs while a module is held in a non-default session. */
  testerPresentMs: number;
  /** Session timeout of the module. A reference value: it limits the tester present interval. */
  s3Ms: number;
  /** First answer wait. A reference value in this build: each caller picks its own wait. */
  p2Ms: number;
  /** Wait after a "response pending" answer (P2*). */
  p2StarMs: number;
  /** Most "response pending" answers one request accepts. */
  pendingLimit: number;
  /** Longest one request may take. */
  deadlineMs: number;
  connectTimeoutMs: number;
  /** Reconnect back-off. Reconnect is off in Pro, so this is kept for the record. */
  backoffMs: number[];
}

export const TIMING_DEFAULT: Readonly<Timing> = Object.freeze({
  testerPresentMs: 2000,
  s3Ms: 5000,
  p2Ms: 50,
  p2StarMs: 5000,
  pendingLimit: 100,
  deadlineMs: 30_000,
  connectTimeoutMs: 5000,
  backoffMs: [250, 500, 1000, 2000, 4000],
});

type Scalar = Exclude<keyof Timing, "backoffMs">;

export interface TimingField {
  key: keyof Timing;
  de: string;
  en: string;
  unit: "ms" | "n" | "list";
  /** Inside this range is normal. Outside it, still inside `hard`, is amber. A guess. */
  std: readonly [number, number];
  /** The clamp. Outside it the editor shows the clamped value and main refuses the connect. A guess. */
  hard: readonly [number, number];
  /** True when the link really uses the value. False: shown and saved, used for the clamp or for the record only. */
  wired: boolean;
  note: string;
}

export const TIMING_FIELDS: readonly TimingField[] = [
  { key: "testerPresentMs", de: "Tester present", en: "tester present", unit: "ms", std: [1000, 2500], hard: [250, 2500], wired: true, note: "at most half of S3" },
  { key: "s3Ms", de: "S3 Sitzung", en: "S3 session", unit: "ms", std: [4500, 5500], hard: [1000, 10_000], wired: false, note: "reference: limits tester present" },
  { key: "p2Ms", de: "P2 Antwort", en: "P2 answer", unit: "ms", std: [20, 100], hard: [10, 1000], wired: false, note: "reference: each request picks its own wait" },
  { key: "p2StarMs", de: "P2* nach pending", en: "P2* after pending", unit: "ms", std: [3000, 6000], hard: [1000, 30_000], wired: true, note: "" },
  { key: "pendingLimit", de: "Pending Grenze", en: "pending limit", unit: "n", std: [50, 100], hard: [1, 200], wired: true, note: "" },
  { key: "deadlineMs", de: "Frist je Anfrage", en: "request deadline", unit: "ms", std: [10_000, 30_000], hard: [5000, 120_000], wired: true, note: "" },
  { key: "connectTimeoutMs", de: "Verbindungsfrist", en: "connect wait", unit: "ms", std: [2000, 8000], hard: [1000, 15_000], wired: true, note: "" },
  { key: "backoffMs", de: "Wiederverbinden", en: "reconnect back-off", unit: "list", std: [100, 5000], hard: [50, 10_000], wired: false, note: "reconnect is off in Pro" },
];

export const BACKOFF_MAX_LEN = 8;

const fieldOf = (key: keyof Timing): TimingField => TIMING_FIELDS.find((x) => x.key === key) as TimingField;

/** Where the editor allows a value: the hard range, and for tester present never more than half of S3. */
export function allowedRange(t: Timing, key: Scalar): readonly [number, number] {
  const f = fieldOf(key);
  return key === "testerPresentMs" ? [f.hard[0], Math.min(f.hard[1], Math.floor(t.s3Ms / 2))] : f.hard;
}

export interface Clamped {
  key: keyof Timing;
  from: number | number[];
  to: number | number[];
}

/** Pulls every value inside its hard range. S3 first, because tester present depends on it. */
export function clampTiming(t: Timing): { value: Timing; notes: Clamped[] } {
  const notes: Clamped[] = [];
  const out: Timing = { ...t, backoffMs: [...t.backoffMs] };
  const fit = (key: Scalar): void => {
    const [lo, hi] = allowedRange(out, key);
    const v = Number.isFinite(out[key]) ? Math.round(out[key]) : TIMING_DEFAULT[key];
    const c = Math.min(hi, Math.max(lo, v));
    if (c !== t[key]) notes.push({ key, from: t[key], to: c });
    out[key] = c;
  };
  for (const k of ["s3Ms", "p2Ms", "p2StarMs", "pendingLimit", "deadlineMs", "connectTimeoutMs", "testerPresentMs"] as const) fit(k);
  const f = fieldOf("backoffMs");
  const b = (t.backoffMs.length ? t.backoffMs : [...TIMING_DEFAULT.backoffMs]).slice(0, BACKOFF_MAX_LEN).map((n) => Math.min(f.hard[1], Math.max(f.hard[0], Math.round(Number.isFinite(n) ? n : 250))));
  if (b.length !== t.backoffMs.length || b.some((n, i) => n !== t.backoffMs[i])) notes.push({ key: "backoffMs", from: [...t.backoffMs], to: b });
  out.backoffMs = b;
  return { value: out, notes };
}

/** Empty when every value is inside the clamp. Main uses this to refuse; the window uses `clampTiming` to show. */
export function timingRefusal(t: Timing): string {
  const n = clampTiming(t).notes[0];
  if (!n) return "";
  const f = fieldOf(n.key);
  const range = n.key === "backoffMs" ? `${f.hard[0]}-${f.hard[1]} ms each, up to ${BACKOFF_MAX_LEN} entries` : `${allowedRange(t, n.key as Scalar).join("-")}${f.unit === "ms" ? " ms" : ""}`;
  return `${f.en} is outside the allowed range (${range})`;
}

export type FieldState = "default" | "std" | "amber" | "clamped";

export function fieldState(t: Timing, key: keyof Timing): FieldState {
  const f = fieldOf(key);
  if (key === "backoffMs") {
    const b = t.backoffMs;
    const d = TIMING_DEFAULT.backoffMs;
    if (b.length === d.length && b.every((n, i) => n === d[i])) return "default";
    if (clampTiming(t).notes.some((n) => n.key === key)) return "clamped";
    return b.length <= 6 && b.every((n) => n >= f.std[0] && n <= f.std[1]) ? "std" : "amber";
  }
  const v = t[key];
  if (v === TIMING_DEFAULT[key]) return "default";
  const [lo, hi] = allowedRange(t, key);
  if (v < lo || v > hi) return "clamped";
  return v >= f.std[0] && v <= f.std[1] ? "std" : "amber";
}

/** Keys that differ from the defaults. */
export function changedTiming(t: Timing): (keyof Timing)[] {
  return TIMING_FIELDS.map((f) => f.key).filter((k) => fieldState(t, k) !== "default");
}

export const isDefaultTiming = (t: Timing): boolean => changedTiming(t).length === 0;

/** What the link takes. Names are the link's own option names. */
export function linkTiming(t: Timing): { testerPresentMs: number; pendingWaitMs: number; maxPending: number; deadlineMs: number; connectTimeoutMs: number; backoffMs: number[] } {
  return { testerPresentMs: t.testerPresentMs, pendingWaitMs: t.p2StarMs, maxPending: t.pendingLimit, deadlineMs: t.deadlineMs, connectTimeoutMs: t.connectTimeoutMs, backoffMs: [...t.backoffMs] };
}

/* ------------------------------------------------------------------ profiles and read only */

export interface Profile {
  name: string;
  host: string;
  port: number;
  tester: number;
  gateway: number;
  timing: Timing;
}

export const NAME_RE = /^[\p{L}\p{N} ._-]{1,40}$/u;
export const MAX_PROFILES = 24;

export const defaultProfile = (): Profile => ({ name: "ENET default", host: "", port: DEFAULT_PORT, tester: DEFAULT_TESTER, gateway: DEFAULT_GATEWAY, timing: { ...TIMING_DEFAULT, backoffMs: [...TIMING_DEFAULT.backoffMs] } });

/** Why this profile cannot be used to connect. Empty list: it can. */
export function profileProblems(p: Profile): string[] {
  const out: string[] = [];
  if (!NAME_RE.test(p.name.trim()) || !p.name.trim()) out.push("name: 1 to 40 letters, numbers, space . _ -");
  const h = hostReason(p.host);
  if (h) out.push(`host: ${h}`);
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) out.push("port: 1-65535");
  const t = testerReason(p.tester);
  if (t) out.push(t);
  const g = gatewayReason(p.gateway);
  if (g) out.push(g);
  const tr = timingRefusal(p.timing);
  if (tr) out.push(tr);
  return out;
}

export interface ReadOnlyIn {
  port: number;
  tester: number;
  gateway: number;
  timing: Timing;
  /** The gateway answered the first read on this connection. */
  handshake: boolean;
}

/**
 * Why this connection may not be switched to write, whatever else is true. Empty list: nothing here forces it, the other
 * gates (Real car mode, F-series answer, body module, checklists) still apply. Evaluated again on every connect.
 */
export function readOnlyReasons(p: ReadOnlyIn): string[] {
  const out: string[] = [];
  if (!p.handshake) out.push("the gateway has not answered yet");
  if (p.port !== DEFAULT_PORT) out.push(`custom port ${p.port}`);
  if (p.tester !== DEFAULT_TESTER) out.push(`tester address ${hexByte(p.tester)} is not the default ${hexByte(DEFAULT_TESTER)}`);
  if (p.gateway !== DEFAULT_GATEWAY) out.push(`gateway address ${hexByte(p.gateway)} is not the default ${hexByte(DEFAULT_GATEWAY)}`);
  const ch = changedTiming(p.timing);
  if (ch.length) out.push(`non-default timing: ${ch.map((k) => fieldOf(k).en).join(", ")}`);
  return out;
}

/** A profile as a small text file. No secrets: nothing in a profile is one. */
export function profileToText(p: Profile): string {
  return JSON.stringify({ profileVersion: 1, name: p.name, host: p.host, port: p.port, tester: hexByte(p.tester), gateway: hexByte(p.gateway), timing: p.timing }, null, 1);
}

export function profileFromText(text: string): { ok: true; profile: Profile } | { ok: false; reason: string } {
  if (text.length > 4000) return { ok: false, reason: "too long for a profile" };
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not a profile file" };
  }
  if (typeof j !== "object" || j === null || Array.isArray(j)) return { ok: false, reason: "not a profile file" };
  const o = j as Record<string, unknown>;
  if (o["profileVersion"] !== 1) return { ok: false, reason: "not a profile file" };
  const known = new Set(["profileVersion", "name", "host", "port", "tester", "gateway", "timing"]);
  for (const k of Object.keys(o)) if (!known.has(k)) return { ok: false, reason: `unknown field ${k}` };
  const d = defaultProfile();
  const tester = typeof o["tester"] === "string" ? parseHexByte(o["tester"]) : undefined;
  const gateway = typeof o["gateway"] === "string" ? parseHexByte(o["gateway"]) : undefined;
  if (typeof o["name"] !== "string" || typeof o["host"] !== "string" || typeof o["port"] !== "number" || tester === undefined || gateway === undefined) return { ok: false, reason: "a field is missing or the wrong kind" };
  const t = typeof o["timing"] === "object" && o["timing"] !== null && !Array.isArray(o["timing"]) ? (o["timing"] as Record<string, unknown>) : {};
  const timing: Timing = { ...d.timing, backoffMs: [...d.timing.backoffMs] };
  for (const k of Object.keys(t)) if (!(k in timing)) return { ok: false, reason: `unknown timing field ${k}` };
  for (const k of ["testerPresentMs", "s3Ms", "p2Ms", "p2StarMs", "pendingLimit", "deadlineMs", "connectTimeoutMs"] as const) {
    const v = t[k];
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, reason: `timing ${k} is not a number` };
    timing[k] = v;
  }
  if (t["backoffMs"] !== undefined) {
    const b = t["backoffMs"];
    if (!Array.isArray(b) || b.some((n) => typeof n !== "number" || !Number.isFinite(n))) return { ok: false, reason: "timing backoffMs is not a list of numbers" };
    timing.backoffMs = b as number[];
  }
  const profile: Profile = { name: o["name"].trim(), host: o["host"].trim(), port: o["port"], tester, gateway, timing };
  const bad = profileProblems(profile);
  return bad.length ? { ok: false, reason: bad[0] as string } : { ok: true, profile };
}

/* ------------------------------------------------------------------ the verdict line */

export type Word = { text: string; tone: "ok" | "warn" | "alert" | "neutral" | "info" };

export interface DiagFact {
  kind: "none" | "ok" | "no-answer" | "negative";
  target?: number;
  nrc?: number;
  nrcName?: string;
}

export interface VerdictIn {
  connected: boolean;
  kind: "none" | "sim" | "enet";
  /** The link's own state word, or `sim`. */
  state: string;
  requests: number;
  acks: number;
  responses: number;
  gatewayErrors: number;
  lastGatewayCode: number;
  lastGatewayName: string;
  diag: DiagFact;
}

export interface Verdict {
  link: Word;
  transport: Word;
  diag: Word;
  /** `LINK OK / TRANSPORT OK / DIAG NO-ANSWER 0x10` */
  line: string;
  tone: Word["tone"];
}

const W = (text: string, tone: Word["tone"]): Word => ({ text, tone });

function diagWord(d: DiagFact): Word {
  if (d.kind === "none") return W("-", "neutral");
  if (d.kind === "ok") return W("OK", "ok");
  const at = d.target === undefined ? "" : ` ${hexByte(d.target)}`;
  if (d.kind === "no-answer") return W(`NO-ANSWER${at}`, "alert");
  // A module saying "not supported" or "out of range" to a question it has no answer to is the normal reply to a look at an unknown
  // identifier. The diagnostic layer works; it is not a fault, so it is not amber. Busy, conditions and the like still are.
  const routine = d.nrc !== undefined && ROUTINE_NRCS.has(d.nrc);
  return W(`NEG${at} ${d.nrc === undefined ? "" : hexByte(d.nrc)} ${d.nrcName ?? ""}`.replace(/\s+/g, " ").trim(), routine ? "info" : "warn");
}

/** Refusals that mean "I do not have that": service, sub-function, length, out of range, and the two session ones. */
export const ROUTINE_NRCS: ReadonlySet<number> = new Set([0x11, 0x12, 0x13, 0x31, 0x7e, 0x7f]);

/** One line in codes that pins a failure to the layer it happened in. Never a sentence. */
export function linkVerdict(v: VerdictIn): Verdict {
  const done = (link: Word, transport: Word, diag: Word): Verdict => {
    const ws = [link, transport, diag];
    const tone = ws.some((w) => w.tone === "alert") ? "alert" : ws.some((w) => w.tone === "warn") ? "warn" : ws.every((w) => w.tone === "ok" || w.tone === "info") ? "ok" : "neutral";
    return { link, transport, diag, line: `LINK ${link.text} / TRANSPORT ${transport.text} / DIAG ${diag.text}`, tone };
  };
  if (!v.connected || v.kind === "none") return done(W("-", "neutral"), W("-", "neutral"), W("-", "neutral"));
  if (v.kind === "sim") return done(W("SIM", "info"), W("SIM", "info"), diagWord(v.diag));
  const link =
    v.state === "ready" ? W("OK", "ok") : v.state === "degraded" ? W("DEGRADED", "warn") : v.state === "connecting" || v.state === "finding" ? W("WAIT", "warn") : v.state === "lost" ? W("LOST", "alert") : v.state === "closed" ? W("CLOSED", "alert") : W("-", "neutral");
  // A link that is not up has no transport or diagnostic layer to talk about yet.
  if (link.tone === "alert" || link.tone === "neutral" || v.state === "connecting" || v.state === "finding") return done(link, W("-", "neutral"), W("-", "neutral"));
  let transport: Word;
  if (v.lastGatewayCode !== 0 && (v.state === "degraded" || v.diag.kind !== "ok")) transport = W(`ERR ${hexByte(v.lastGatewayCode)} ${v.lastGatewayName}`, "alert");
  else if (v.acks > 0 || v.responses > 0) transport = W("OK", "ok");
  else if (v.requests > 0) transport = W("NO-ACK", "alert");
  else transport = W("-", "neutral");
  // No acknowledge means the diagnostic layer was never reached: say nothing about it.
  return done(link, transport, transport.tone === "alert" ? W("-", "neutral") : diagWord(v.diag));
}

/* ------------------------------------------------------------------ ways in */

export type TransportTag = "HSFZ" | "DOIP" | "ELM" | "CAN" | "J2534" | "KLINE" | "REMOTE" | "REPLAY" | "SIM";

export interface WayIn {
  id: string;
  rank: number;
  de: string;
  en: string;
  tag: TransportTag;
  /** Connects from this window today. */
  supported: boolean;
  /** One line: what it needs, or why it is greyed. */
  why: string;
  /** Warning tags on the row. */
  warn: string[];
}

export const WAYS_IN: readonly WayIn[] = [
  { id: "enet-hsfz", rank: 1, de: "ENET HSFZ", en: "ENET over HSFZ", tag: "HSFZ", supported: true, why: "typed address, TCP 6801", warn: [] },
  { id: "enet-doip", rank: 2, de: "ENET DoIP", en: "ENET over DoIP", tag: "DOIP", supported: false, why: "core has the framing; Pro connects over HSFZ only", warn: [] },
  { id: "icom", rank: 3, de: "ICOM Typ", en: "ICOM-type box", tag: "HSFZ", supported: false, why: "use ENET HSFZ with the box's address; the box itself is untested", warn: ["UNVERIFIED"] },
  { id: "serial", rank: 4, de: "Seriell STN/ELM", en: "serial STN or ELM", tag: "ELM", supported: false, why: "no USB serial in core", warn: ["CLONE?"] },
  { id: "wifi-elm", rank: 5, de: "WLAN ELM", en: "Wi-Fi ELM", tag: "ELM", supported: false, why: "core has the text stream; Pro does not offer it", warn: ["OPEN-AP"] },
  { id: "ble", rank: 6, de: "BLE", en: "BLE adapter", tag: "ELM", supported: false, why: "core has a BLE link, untested on hardware", warn: ["UNVERIFIED"] },
  { id: "socketcan", rank: 7, de: "SocketCAN", en: "SocketCAN or gs_usb", tag: "CAN", supported: false, why: "no adapter code; receive-only first", warn: [] },
  { id: "j2534", rank: 8, de: "J2534", en: "J2534 pass-thru", tag: "J2534", supported: false, why: "needs a vendor driver and a helper", warn: [] },
  { id: "kline", rank: 9, de: "K-Linie", en: "K-line cable", tag: "KLINE", supported: false, why: "not planned for the F-series", warn: [] },
  { id: "remote", rank: 10, de: "Fernzugriff", en: "remote agent", tag: "REMOTE", supported: false, why: "read only in v1 and not built", warn: [] },
  { id: "replay", rank: 11, de: "Wiedergabe", en: "replay of a log", tag: "REPLAY", supported: false, why: "no replay player yet; no car, read only", warn: ["NO-CAR"] },
  { id: "sim", rank: 12, de: "Simulator", en: "simulator", tag: "SIM", supported: true, why: "pretend car, always last", warn: ["SIM"] },
];

/** Static warning that sits on the ENET row: a bridge extends the car bus. */
export const BRIDGE_WARNING = "A Wi-Fi or Ethernet bridge between the Mac and the cable extends the car bus. Never bridge.";

/* ------------------------------------------------------------------ discovery */

export interface Iface {
  name: string;
  address: string;
  netmask: string;
  linkLocal: boolean;
}
export interface Found {
  host: string;
  source: string;
  diagAddress?: number;
  /** Not in the reply we parse. Shown as `-`. */
  mac: string;
  seenAt: number;
}

export type Why = { code: "OK" | "FAIL" | "WARN" | "UNKNOWN"; line: string };

/** "Why nothing?": one line per thing that can be checked from here, and the ones that cannot say so. */
export function whyNothing(i: { interfaces: readonly Iface[]; found: readonly Found[]; ran: boolean; refused: boolean }): Why[] {
  const out: Why[] = [];
  // Before the first search nothing has been listed, so an empty list says nothing yet.
  if (!i.ran && i.interfaces.length === 0) {
    out.push({ code: "UNKNOWN", line: "interfaces are listed when you press search" });
    out.push({ code: "UNKNOWN", line: "a wrong subnet (not 169.254.x.x) is the commonest no-reply cause" });
  } else {
    out.push(i.interfaces.length ? { code: "OK", line: `${i.interfaces.length} interface${i.interfaces.length === 1 ? "" : "s"} up with an address` } : { code: "FAIL", line: "no interface has an IPv4 address: cable, adapter or dongle" });
    const ll = i.interfaces.filter((x) => x.linkLocal).length;
    out.push(ll ? { code: "OK", line: `${ll} on 169.254.x.x, the usual address with no router` } : { code: i.interfaces.length ? "WARN" : "UNKNOWN", line: "none on 169.254.x.x: a wrong subnet is the commonest no-reply cause" });
  }
  out.push(i.ran ? (i.found.length ? { code: "OK", line: `${i.found.length} answered` } : { code: "FAIL", line: "nothing answered the identify" }) : { code: "UNKNOWN", line: "no search yet  press search" });
  out.push({ code: "UNKNOWN", line: "activation line, ignition and a sleeping gateway cannot be read from here" });
  out.push(i.refused ? { code: "FAIL", line: "connection refused: another tester may hold the one slot" } : { code: "UNKNOWN", line: "another tester holding the slot shows as refused" });
  return out;
}

/* ------------------------------------------------------------------ small drawing helpers */

export interface Bin {
  lo: number;
  hi: number;
  n: number;
}

/** Counts of reply times in fixed bins. Pure, so the chart can be tested without a screen. */
export function histogram(ms: readonly number[], edges: readonly number[] = [5, 10, 20, 50, 100, 250, 1000]): Bin[] {
  const bins: Bin[] = [];
  let lo = 0;
  for (const e of edges) {
    bins.push({ lo, hi: e, n: 0 });
    lo = e;
  }
  bins.push({ lo, hi: Infinity, n: 0 });
  for (const v of ms) (bins.find((x) => v < x.hi) as Bin).n++;
  return bins;
}

export interface Lat {
  n: number;
  last: number;
  min: number;
  mean: number;
  max: number;
}

export function latency(ms: readonly number[]): Lat {
  if (!ms.length) return { n: 0, last: 0, min: 0, mean: 0, max: 0 };
  let sum = 0;
  let min = Infinity;
  let max = 0;
  for (const v of ms) {
    sum += v;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return { n: ms.length, last: ms[ms.length - 1] as number, min, mean: Math.round((sum / ms.length) * 10) / 10, max };
}

/* ------------------------------------------------------------------ what main tells the window about the link */

/** Counters of the link. Present only for a real ENET link: the pretend car has no sockets. */
export interface LinkCounters {
  requests: number;
  responses: number;
  timeouts: number;
  pendingFrames: number;
  acks: number;
  aliveChecks: number;
  gatewayErrors: number;
  linkDrops: number;
  reconnects: number;
  retries: number;
  lateReplies: number;
  strayReplies: number;
  lastGatewayCode: number;
  lastGatewayName: string;
  txBytes: number;
  rxBytes: number;
  lastMs: number;
  minMs: number;
  maxMs: number;
  totalMs: number;
}

export interface LinkInfo {
  kind: "none" | "sim" | "enet";
  /** The link's own state word, `sim` for the pretend car, `none` when nothing is open. */
  state: string;
  /** When the state last changed, ms since 1970 on the machine that runs the car code. */
  since: number;
  host: string;
  port: number;
  tester: number;
  gateway: number;
  /** What this connection was opened with. */
  timing: Timing;
  /** The first read through the gateway worked. */
  handshake: boolean;
  /** Why this connection can never be switched to write. Empty: nothing here forces it. */
  readOnly: string[];
  /** A job is running or a scan is on: nothing about the connection may change. */
  locked: boolean;
  stats: LinkCounters | null;
  diag: DiagFact;
}

export const NO_LINK: LinkInfo = Object.freeze({
  kind: "none",
  state: "none",
  since: 0,
  host: "",
  port: DEFAULT_PORT,
  tester: DEFAULT_TESTER,
  gateway: DEFAULT_GATEWAY,
  timing: TIMING_DEFAULT,
  handshake: false,
  readOnly: [],
  locked: false,
  stats: null,
  diag: { kind: "none" },
}) as LinkInfo;

export function verdictIn(i: LinkInfo): VerdictIn {
  return {
    connected: i.kind !== "none",
    kind: i.kind,
    state: i.state,
    requests: i.stats?.requests ?? 0,
    acks: i.stats?.acks ?? 0,
    responses: i.stats?.responses ?? 0,
    gatewayErrors: i.stats?.gatewayErrors ?? 0,
    lastGatewayCode: i.stats?.lastGatewayCode ?? 0,
    lastGatewayName: i.stats?.lastGatewayName ?? "",
    diag: i.diag,
  };
}

/**
 * What the last diagnostic exchange with a module that has answered on this connection came to. Silence from an address
 * that never answered is normal while scanning, so it is not read as a failure here.
 */
export function diagFactFrom(
  entries: readonly { dir: string; target: number | null; hex: string }[],
  answered: ReadonlySet<number>,
  nrcName: (n: number) => string = () => "",
): DiagFact {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i] as (typeof entries)[number];
    if (e.target === null || !answered.has(e.target)) continue;
    if (e.dir === "err") return { kind: "no-answer", target: e.target };
    if (e.dir !== "rx") continue;
    const m = /^7F ([0-9A-F]{2}) ([0-9A-F]{2})/.exec(e.hex);
    if (!m) return { kind: "ok", target: e.target };
    const nrc = parseInt(m[2] as string, 16);
    // "Response pending" is a wait, not an outcome: the real answer follows.
    if (nrc === 0x78) continue;
    return { kind: "negative", target: e.target, nrc, nrcName: nrcName(nrc) };
  }
  return { kind: "none" };
}

/** Time in a state as `12s`, `3m04s`. */
export function sinceWord(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}

/** The discovery reply main sends back. */
export interface DiscoverReply {
  interfaces: Iface[];
  found: Found[];
}

/** Bytes as `1.2 KB`. A number beats a sentence, but a long number beats nothing. */
export function bytesWord(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
