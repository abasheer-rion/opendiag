/**
 * The whole surface between the Pro window and the car code. A short, fixed list of named jobs.
 * There is no "write" call and no free "send bytes" call: the window can only ask for a job from the catalogue, and main
 * turns it into bytes. The one frame call, `lookFrame`, takes a single frame of a short list of reads and nothing else; main
 * checks the frame against that list, and the hard ceiling under the link refuses everything that could change a car. Every argument is checked here.
 * No electron import, so the tests run on plain Node.
 */
import { MAX_REPORT_NOTES, cleanNotes } from "../../../core/src/car-report.ts";
import { FEATURES, packFor } from "../../../core/src/pro/features.ts";
import { SRS_LABELS } from "../../../core/src/pro/srs.ts";
import type { SrsLabel, SrsLamp } from "../../../core/src/pro/srs.ts";
import { SRS_CASE_IDS } from "../../../core/src/pro/srs-sim.ts";
import type { SrsCaseId } from "../../../core/src/pro/srs-sim.ts";
import { IpcRejected, isLocalIpv4 } from "../contract.ts";
// The connection rules are plain TypeScript with no imports, shared with the window on purpose: the window warns, this side refuses.
import { NAME_RE, MAX_PROFILES, TIMING_DEFAULT, gatewayReason, profileProblems, testerReason, timingRefusal } from "../../pro-ui/src/expert/link-rules.ts";
import type { Profile, Timing } from "../../pro-ui/src/expert/link-rules.ts";
import { PROBE, READ_MAX as VALUE_READ_MAX } from "../../pro-ui/src/expert/did-rules.ts";
import { parseFrameText } from "../../pro-ui/src/expert/console-rules.ts";
import { checkRules } from "../../pro-ui/src/expert/rules-rules.ts";
import type { Rule } from "../../pro-ui/src/expert/rules-rules.ts";

export { IpcRejected };

export const PRO_CHANNELS = {
  status: "pro:status",
  connect: "pro:connect",
  realCar: "pro:real-car",
  vehicle: "pro:vehicle",
  faults: "pro:faults",
  checks: "pro:checks",
  clearPlan: "pro:clear-plan",
  clearRun: "pro:clear-run",
  codingList: "pro:coding-list",
  codingPlan: "pro:coding-plan",
  codingApply: "pro:coding-apply",
  codingUndo: "pro:coding-undo",
  vault: "pro:vault",
  recover: "pro:recover",
  sim: "pro:sim",
  cancel: "pro:cancel",
  disarm: "pro:disarm",
  leaveStopped: "pro:leave-stopped",
  checkResults: "pro:check-results",
  /** Look only: frames the guarded link already carried. It cannot send anything. */
  logRead: "pro:log-read",
  /** Look only: counters and state of the open link. */
  linkRead: "pro:link-read",
  /** Asks the local network who answers an identify. Sends nothing to a module. */
  findAdapters: "pro:find-adapters",
  /** Saved connection profiles: host, port, addresses, timing. No secrets. */
  profileList: "pro:profile-list",
  profileSave: "pro:profile-save",
  profileDrop: "pro:profile-drop",
  /** Look only: pings the known addresses with tester present and reads software and hardware text. */
  scanRead: "pro:scan-read",
  /** Look only: the two extra records of one stored code, read with 0x19. */
  faultRecord: "pro:fault-record",
  /** Look only: reads a short list of data identifiers with 0x22. It cannot name another service. */
  valueRead: "pro:value-read",
  /** Look only: a rate-limited sweep of a range of identifiers with 0x22. Stops on the first sign of trouble. */
  valueProbe: "pro:value-probe",
  /** Ends a running read or probe at its next identifier. */
  valueStop: "pro:value-stop",
  /** Look only: where every name and layout here comes from. */
  sourcesRead: "pro:sources-read",
  /** Look only: one frame from a short list of reads, composed by the owner. Everything that could change the car is refused in main. */
  lookFrame: "pro:look-frame",
  /** Look only: the coding blocks of one module as bytes, the saved copies of them, and a checksum check. It changes nothing. */
  codingView: "pro:coding-view",
  /** The view filters and read-skip rules for this car. Reads a small file of the owner's own words. Changes nothing on the car. */
  rulesRead: "pro:rules-read",
  /** Saves the whole list of rules for this car. Each rule is checked again here. Changes nothing on the car. */
  rulesSave: "pro:rules-save",
  /** Look only: reads the airbag module (0x19 and a few identity blocks, nothing else), and may save the read to the vault. */
  srsRead: "pro:srs-read",
  /** Look only: the saved airbag reads for this car, newest last. */
  srsHistory: "pro:srs-history",
  assistStart: "pro:assist-start",
  assistView: "pro:assist-view",
  assistStop: "pro:assist-stop",
  assistAnswer: "pro:assist-answer",
  /** Network: only on a click. Fetches one signed release file and says whether a newer version exists. Sends no car data, downloads and installs nothing. */
  updateCheck: "pro:update-check",
  /** Network: opens the download page found by the last check in the system browser. Takes no address from the window. */
  updateOpen: "pro:update-open",
  /** Look only: this car's history file check, the last scan, and how the backup at connect went. Reads this computer's files only. */
  historyStatus: "pro:history-status",
  /** Look only: the history worked out for the screen (timeline, mileage, markers). Reads this computer's files only. */
  historyView: "pro:history-view",
  /** Look only: two scans of this car side by side. Reads this computer's files only. */
  historyCompare: "pro:history-compare",
  /** Reads the car (fault lists, identity blocks, one mileage value, the known coding blocks) and files the scan in the history. Frames are reads only. */
  historyScan: "pro:history-scan",
  /** File dialog: exports the history to a file the owner picks, reads it back, then moves the older history aside. Deletes nothing. No frame to the car. */
  historyPrune: "pro:history-prune",
  /** File dialog: writes the printable car report of the newest finished scan, as one web page, to a place the owner picks. Reads this computer's files only. No frame to the car. */
  historyReport: "pro:history-report",
  /** Look only: which cars have saved copies here. Reads this computer's files only. */
  backupList: "pro:backup-list",
  /** Reads the coding blocks of the car with the read-only link, twice, and saves a verified copy. Frames are reads only. */
  backupNow: "pro:backup-now",
  /** File dialog: seals the saved copies (and the history, if asked) with a passphrase into one file in a place the owner picks. No frame to the car. */
  backupExport: "pro:backup-export",
  /** File dialog: opens a backup file with its passphrase and says what it holds. Writes nothing. No frame to the car. */
  backupPreview: "pro:backup-preview",
  /** File dialog: restores the saved copies from a backup file into the vault. Never writes to a car. */
  backupImport: "pro:backup-import",
  /** Look only: the built-in logging profiles and the owner's own, each checked. Reads this computer's files only. */
  logProfiles: "pro:log-profiles",
  /** Reads the car: starts one logging profile. Each request is a read of one data identifier through the look gate, and nothing else. */
  logStart: "pro:log-start",
  /** Ends a running log at its next request. Sends nothing. */
  logStop: "pro:log-stop",
  /** Look only: the live values, chart points and state of the log that is running or just ended. Sends nothing. */
  logLive: "pro:log-live",
  /** Look only: the recordings in this computer's logs folder, and the built-in simulated ones. Sends nothing. */
  logList: "pro:log-list",
  /** Look only: opens a recording (or a built-in simulated one) as a replay, with its threshold tests. Reads this computer's files only. */
  logOpen: "pro:log-open",
  /** File dialog: saves one recording as a spreadsheet file the owner places. Sends no frame, arms nothing. */
  logExport: "pro:log-export",
} as const;

export type ProChannel = (typeof PRO_CHANNELS)[keyof typeof PRO_CHANNELS];
export const PRO_ALLOWED: readonly string[] = Object.freeze(Object.values(PRO_CHANNELS));
export const isProChannel = (n: unknown): n is ProChannel => typeof n === "string" && PRO_ALLOWED.includes(n);

/** No channel may be named after a raw action. Checked by a test. */
export const PRO_FORBIDDEN_WORDS = /raw|bytes|send|uds|command|exec|shell|spawn|service|did\b|flash|key|security/i;

function plain(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new IpcRejected(`${what} must be an object`);
  const p = Object.getPrototypeOf(v);
  if (p !== Object.prototype && p !== null) throw new IpcRejected(`${what} must be a plain object`);
  return v as Record<string, unknown>;
}
function only(o: Record<string, unknown>, keys: readonly string[], what: string): void {
  for (const k of Object.keys(o)) if (!keys.includes(k)) throw new IpcRejected(`${what}: unknown field "${k}"`);
}
function int(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new IpcRejected(`${what} must be a whole number from ${min} to ${max}`);
  return v;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function uuid(v: unknown, what: string): string {
  if (typeof v !== "string" || !UUID.test(v)) throw new IpcRejected(`${what} is not a valid id`);
  return v;
}

export const noArgs = (v: unknown, what: string): void => {
  if (v !== undefined && v !== null) throw new IpcRejected(`${what} takes no arguments`);
};

export interface ConnectOpts {
  tester: number;
  gateway: number;
  timing: Timing;
  iface: string;
  acceptNewDevice: boolean;
}

const TIMING_KEYS = ["testerPresentMs", "s3Ms", "p2Ms", "p2StarMs", "pendingLimit", "deadlineMs", "connectTimeoutMs", "backoffMs"];

/** A timing object from the window. Missing values are the defaults. Anything outside the clamp is refused here, not trimmed. */
export function parseTiming(v: unknown, what = "timing"): Timing {
  const o = plain(v, what);
  only(o, TIMING_KEYS, what);
  const t: Timing = { ...TIMING_DEFAULT, backoffMs: [...TIMING_DEFAULT.backoffMs] };
  for (const k of TIMING_KEYS) {
    const x = o[k];
    if (x === undefined) continue;
    if (k === "backoffMs") {
      if (!Array.isArray(x) || x.length > 8 || x.some((n) => typeof n !== "number" || !Number.isFinite(n))) throw new IpcRejected(`${what}: backoffMs must be a short list of numbers`);
      t.backoffMs = x as number[];
    } else {
      if (typeof x !== "number" || !Number.isFinite(x)) throw new IpcRejected(`${what}: ${k} must be a number`);
      (t as unknown as Record<string, number>)[k] = x;
    }
  }
  const bad = timingRefusal(t);
  if (bad) throw new IpcRejected(`${what}: ${bad}`);
  return t;
}

export function parseConnect(v: unknown): { adapter: "sim" | "enet"; host?: string; port?: number; opts?: Partial<ConnectOpts> } {
  const o = plain(v, "connect");
  only(o, ["adapter", "host", "port", "tester", "gateway", "timing", "iface", "acceptNewDevice"], "connect");
  if (o.adapter === "sim") {
    if (o.iface !== undefined || o.acceptNewDevice !== undefined || o.host !== undefined || o.port !== undefined || o.tester !== undefined || o.gateway !== undefined || o.timing !== undefined) throw new IpcRejected("connect: the simulator takes no address");
    return { adapter: "sim" };
  }
  if (o.adapter !== "enet") throw new IpcRejected("connect: unknown adapter");
  if (typeof o.host !== "string" || !isLocalIpv4(o.host)) throw new IpcRejected("connect: ENET needs a local network address such as 169.254.1.1 or 192.168.0.10");
  const opts: Partial<ConnectOpts> = {};
  if (o.tester !== undefined) {
    opts.tester = int(o.tester, "tester", 0, 255);
    const r = testerReason(opts.tester);
    if (r) throw new IpcRejected(`connect: ${r}`);
  }
  if (o.gateway !== undefined) {
    opts.gateway = int(o.gateway, "gateway", 0, 255);
    const r = gatewayReason(opts.gateway);
    if (r) throw new IpcRejected(`connect: ${r}`);
  }
  if (o.timing !== undefined) opts.timing = parseTiming(o.timing);
  // The network of this computer to connect from, by its own address. Optional: with one matching network none is needed.
  if (o.iface !== undefined) {
    if (typeof o.iface !== "string" || !isLocalIpv4(o.iface)) throw new IpcRejected("connect: iface must be this computer's own network address, such as 169.254.10.2");
    opts.iface = o.iface;
  }
  // The owner's yes to an adapter or car that is not the one seen on this address before. Never a default.
  if (o.acceptNewDevice !== undefined) {
    if (o.acceptNewDevice !== true) throw new IpcRejected("connect: acceptNewDevice can only be true");
    opts.acceptNewDevice = true;
  }
  const out: { adapter: "enet"; host: string; port?: number; opts?: Partial<ConnectOpts> } = { adapter: "enet", host: o.host };
  if (o.port !== undefined) out.port = int(o.port, "port", 1, 65535);
  if (Object.keys(opts).length) out.opts = opts;
  return out;
}

/** A saved profile. Same checks the window makes, so a hand-edited file cannot get in. */
export function parseProfile(v: unknown): Profile {
  const o = plain(v, "profile");
  only(o, ["name", "host", "port", "tester", "gateway", "timing"], "profile");
  if (typeof o.name !== "string" || typeof o.host !== "string") throw new IpcRejected("profile: name and host must be text");
  const p: Profile = { name: o.name.trim(), host: o.host.trim(), port: int(o.port, "port", 1, 65535), tester: int(o.tester, "tester", 0, 255), gateway: int(o.gateway, "gateway", 0, 255), timing: parseTiming(o.timing ?? {}, "profile timing") };
  const bad = profileProblems(p);
  if (bad.length) throw new IpcRejected(`profile: ${bad[0]}`);
  return p;
}

export function parseProfileDrop(v: unknown): { name: string } {
  const o = plain(v, "profile-drop");
  only(o, ["name"], "profile-drop");
  if (typeof o.name !== "string" || !NAME_RE.test(o.name.trim())) throw new IpcRejected("profile-drop: not a profile name");
  return { name: o.name.trim() };
}

export const PROFILE_LIMIT = MAX_PROFILES;

export function parseFindAdapters(v: unknown): { host?: string } {
  if (v === undefined || v === null) return {};
  const o = plain(v, "find-adapters");
  only(o, ["host"], "find-adapters");
  if (o.host === undefined) return {};
  if (typeof o.host !== "string" || !isLocalIpv4(o.host)) throw new IpcRejected("find-adapters: give a local network address");
  return { host: o.host };
}

/** Real car mode. Turning it on needs an explicit yes. Turning it off needs nothing. */
export function parseRealCar(v: unknown): { on: boolean; fSeries: boolean } {
  const o = plain(v, "real-car");
  only(o, ["on", "confirm", "fSeries"], "real-car");
  if (typeof o.on !== "boolean") throw new IpcRejected("real-car: on must be true or false");
  if (o.on && o.confirm !== true) throw new IpcRejected("real-car: switching it on needs an explicit yes");
  if (!o.on && o.confirm !== undefined) throw new IpcRejected("real-car: switching it off takes no confirm");
  if (!o.on && o.fSeries !== undefined) throw new IpcRejected("real-car: switching it off takes no F-series answer");
  if (o.fSeries !== undefined && typeof o.fSeries !== "boolean") throw new IpcRejected("real-car: fSeries must be true or false");
  return { on: o.on, fSeries: o.fSeries === true };
}

function ackOf(o: Record<string, unknown>, what: string): boolean {
  if (o.ack === undefined) return false;
  if (typeof o.ack !== "boolean") throw new IpcRejected(`${what}: ack must be true or false`);
  return o.ack;
}

export function parseFaultsArgs(v: unknown): { target: number } {
  const o = plain(v, "faults");
  only(o, ["target"], "faults");
  const t = int(o.target, "target", 0, 0xef);
  if (t === 0xdf) throw new IpcRejected("target must not be 223");
  return { target: t };
}

const target0 = (v: unknown, what: string): number => {
  const t = int(v, "target", 0, 0xef);
  if (t === 0xdf) throw new IpcRejected(`${what}: target must not be 223`);
  return t;
};

/** One stored code, as six hex digits (the three bytes the module sent). */
export function parseFaultRecord(v: unknown): { target: number; code: string } {
  const o = plain(v, "fault-record");
  only(o, ["target", "code"], "fault-record");
  if (typeof o.code !== "string" || !/^[0-9A-F]{6}$/.test(o.code)) throw new IpcRejected("fault-record: code must be six upper-case hex digits");
  return { target: target0(o.target, "fault-record"), code: o.code };
}

/**
 * One frame the owner composed in the console. The text is checked here only for its shape (one line, hex, short). Whether
 * the service is on the list of reads is decided in main with `composeCheck`, and the hard ceiling under the link refuses
 * the rest. There is no way to name a list, a script or a repeat.
 */
export function parseLookFrame(v: unknown): { target: number; frame: string } {
  const o = plain(v, "look-frame");
  only(o, ["target", "frame"], "look-frame");
  if (typeof o.frame !== "string" || o.frame.length > 120) throw new IpcRejected("look-frame: the frame is one short line of hex");
  const p = parseFrameText(o.frame);
  if (!p.ok) throw new IpcRejected(`look-frame: ${p.why}`);
  return { target: target0(o.target, "look-frame"), frame: o.frame };
}

/** One module whose coding blocks are to be looked at. Nothing else can be named: the blocks come from our own packs. */
export function parseCodingView(v: unknown): { target: number } {
  const o = plain(v, "coding-view");
  only(o, ["target"], "coding-view");
  return { target: target0(o.target, "coding-view") };
}

/** The whole list of rules, as the Rules screen holds it. Nothing else can be sent. */
export function parseRulesSave(v: unknown): { rules: Rule[] } {
  const o = plain(v, "rules-save");
  only(o, ["rules"], "rules-save");
  const c = checkRules(o.rules);
  if (!c.ok) throw new IpcRejected(`rules-save: ${c.why}`);
  return { rules: c.rules };
}

/** A short list of identifiers to read. There is no way to name a service here: the call is a read of data and nothing else. */
export function parseValueRead(v: unknown): { target: number; dids: number[] } {
  const o = plain(v, "value-read");
  only(o, ["target", "dids"], "value-read");
  if (!Array.isArray(o.dids) || o.dids.length < 1 || o.dids.length > VALUE_READ_MAX) throw new IpcRejected(`value-read: give 1 to ${VALUE_READ_MAX} identifiers`);
  const dids = o.dids.map((x) => int(x, "identifier", 0, 0xffff));
  if (new Set(dids).size !== dids.length) throw new IpcRejected("value-read: an identifier is listed twice");
  return { target: target0(o.target, "value-read"), dids };
}

export function parseValueProbe(v: unknown): { target: number; from: number; to: number } {
  const o = plain(v, "value-probe");
  only(o, ["target", "from", "to"], "value-probe");
  const from = int(o.from, "from", 0, 0xffff);
  const to = int(o.to, "to", 0, 0xffff);
  if (to < from) throw new IpcRejected("value-probe: the range runs backwards");
  if (to - from + 1 > PROBE.maxDids) throw new IpcRejected(`value-probe: at most ${PROBE.maxDids} identifiers in one run`);
  return { target: target0(o.target, "value-probe"), from, to };
}

export type ScopeArg = { kind: "module"; address: number } | { kind: "car" };

export function parseClearPlan(v: unknown): ScopeArg {
  const o = plain(v, "clear-plan");
  only(o, ["scope", "target"], "clear-plan");
  if (o.scope === "car") {
    if (o.target !== undefined) throw new IpcRejected("clear-plan: the whole car takes no target");
    return { kind: "car" };
  }
  if (o.scope === "module") {
    const t = int(o.target, "target", 0, 0xef);
    if (t === 0xdf) throw new IpcRejected("target must not be 223");
    return { kind: "module", address: t };
  }
  throw new IpcRejected("clear-plan: scope must be module or car");
}

export const REASONS = ["repair done", "testing", "other"] as const;
export type Reason = (typeof REASONS)[number];

export function parseClearRun(v: unknown): { planId: string; reason: Reason; confirm: true } {
  const o = plain(v, "clear-run");
  only(o, ["planId", "reason", "confirm"], "clear-run");
  if (typeof o.planId !== "string" || !/^[0-9a-f]{16}$/.test(o.planId)) throw new IpcRejected("clear-run: planId is not valid");
  if (!REASONS.includes(o.reason as Reason)) throw new IpcRejected("clear-run: reason must be one of the listed answers");
  if (o.confirm !== true) throw new IpcRejected("clear-run: needs an explicit yes");
  return { planId: o.planId, reason: o.reason as Reason, confirm: true };
}

export function parseCodingPlan(v: unknown): { feature: string; value: number; ack: boolean } {
  const o = plain(v, "coding-plan");
  only(o, ["feature", "value", "ack"], "coding-plan");
  const f = FEATURES.find((x) => x.id === o.feature);
  if (!f) throw new IpcRejected("coding-plan: unknown feature");
  const opt = packFor(f).coding.find((c) => c.id === f.optionId);
  const value = int(o.value, "value", 0, 255);
  if (!opt?.values?.some((x) => x.raw === value)) throw new IpcRejected("coding-plan: that value is not on the list for this feature");
  return { feature: f.id, value, ack: ackOf(o, "coding-plan") };
}

export function parseCodingApply(v: unknown): { proposalId: string; name: string; confirm: true; ack: boolean } {
  const o = plain(v, "coding-apply");
  only(o, ["proposalId", "name", "confirm", "ack"], "coding-apply");
  const proposalId = uuid(o.proposalId, "proposalId");
  if (typeof o.name !== "string" || !/^[\p{L}\p{N} .'-]{1,40}$/u.test(o.name.trim()) || !o.name.trim()) throw new IpcRejected("coding-apply: give your name, up to 40 letters");
  if (o.confirm !== true) throw new IpcRejected("coding-apply: needs an explicit yes");
  return { proposalId, name: o.name.trim(), confirm: true, ack: ackOf(o, "coding-apply") };
}

export function parseCodingUndo(v: unknown): { backupId: string; feature: string; ack: boolean } {
  const o = plain(v, "coding-undo");
  only(o, ["backupId", "feature", "ack"], "coding-undo");
  const f = FEATURES.find((x) => x.id === o.feature);
  if (!f) throw new IpcRejected("coding-undo: unknown feature");
  return { backupId: uuid(o.backupId, "backupId"), feature: f.id, ack: ackOf(o, "coding-undo") };
}

/**
 * Closing a stopped put-back. Both answers must be an explicit true: close it, and "I know the module may
 * hold a value this app did not write". When the saved copy is not in the vault, a third separate answer
 * is needed too, and the session refuses without it.
 */
export function parseLeaveStopped(v: unknown): { confirm: true; understood: true; copyMissingUnderstood: boolean } {
  const o = plain(v, "leave-stopped");
  only(o, ["confirm", "understood", "copyMissingUnderstood"], "leave-stopped");
  if (o.confirm !== true) throw new IpcRejected("leave-stopped: needs an explicit yes");
  if (o.understood !== true) throw new IpcRejected("leave-stopped: you must confirm you know the module may hold a value this app did not write");
  if (o.copyMissingUnderstood !== undefined && typeof o.copyMissingUnderstood !== "boolean") throw new IpcRejected("leave-stopped: copyMissingUnderstood must be true or false");
  return { confirm: true, understood: true, copyMissingUnderstood: o.copyMissingUnderstood === true };
}

/** Frames after a position. Nothing else can be asked of the log: no filter text, no frame, no write. */
export function parseLogRead(v: unknown): { since: number } {
  if (v === undefined || v === null) return { since: 0 };
  const o = plain(v, "log-read");
  only(o, ["since"], "log-read");
  return { since: o.since === undefined ? 0 : int(o.since, "since", 0, 2_000_000_000) };
}

export interface SimArgs {
  /** Puts a made-up case on the pretend car's airbag module. */
  srs?: SrsCaseId;
  battery?: number;
  ignition?: boolean;
  engine?: boolean;
  fault?: "corrupt-next-write" | "none";
}

/** Controls for the pretend car only. On a real car they are refused. */
export function parseSim(v: unknown): SimArgs {
  const o = plain(v, "sim");
  only(o, ["battery", "ignition", "engine", "fault", "srs"], "sim");
  const out: SimArgs = {};
  if (o.srs !== undefined) {
    if (typeof o.srs !== "string" || !(SRS_CASE_IDS as readonly string[]).includes(o.srs)) throw new IpcRejected("sim: unknown airbag case");
    out.srs = o.srs as SrsCaseId;
  }
  if (o.battery !== undefined) {
    if (typeof o.battery !== "number" || !Number.isFinite(o.battery) || o.battery < 8 || o.battery > 15) throw new IpcRejected("sim: battery must be 8 to 15 volts");
    out.battery = o.battery;
  }
  for (const k of ["ignition", "engine"] as const) {
    if (o[k] !== undefined) {
      if (typeof o[k] !== "boolean") throw new IpcRejected(`sim: ${k} must be true or false`);
      out[k] = o[k] as boolean;
    }
  }
  if (o.fault !== undefined) {
    if (o.fault !== "corrupt-next-write" && o.fault !== "none") throw new IpcRejected("sim: unknown fault");
    out.fault = o.fault;
  }
  return out;
}

/**
 * The assisted job has one button and almost no arguments. The window cannot pick a feature, a module or
 * a step: the session decides those. It gives the value (from the feature's own list), the owner's name
 * for the record, the agreement for an unverified entry, and an explicit yes.
 */
export function parseAssistStart(v: unknown): { value: number; name: string; ack: boolean; canaryOnly: boolean } {
  const o = plain(v, "assist-start");
  only(o, ["value", "name", "ack", "confirm", "canaryOnly"], "assist-start");
  if (o.canaryOnly !== undefined && typeof o.canaryOnly !== "boolean") throw new IpcRejected("assist-start: canaryOnly must be true or false");
  const value = int(o.value, "value", 0, 3);
  if (typeof o.name !== "string" || !/^[\p{L}\p{N} .'-]{1,40}$/u.test(o.name.trim()) || !o.name.trim()) throw new IpcRejected("assist-start: give your name, up to 40 letters");
  if (o.confirm !== true) throw new IpcRejected("assist-start: needs an explicit yes");
  return { value, name: o.name.trim(), ack: ackOf(o, "assist-start"), canaryOnly: o.canaryOnly === true };
}

/** Keep the change, or put the saved copy back. Putting it back writes, so it needs an explicit yes. */
export function parseAssistAnswer(v: unknown): { choice: "keep" | "put-back" } {
  const o = plain(v, "assist-answer");
  only(o, ["choice", "confirm"], "assist-answer");
  if (o.choice !== "keep" && o.choice !== "put-back") throw new IpcRejected("assist-answer: choice must be keep or put-back");
  if (o.confirm !== true) throw new IpcRejected("assist-answer: needs an explicit yes");
  return { choice: o.choice };
}

/**
 * The airbag investigation. Read only: it has no service, no module and no code to name. The window says which label to save
 * the read under, whether to save it, whether the owner says the airbag light is on, and which saved read to compare with.
 */
export function parseSrsRead(v: unknown): { label: SrsLabel; save: boolean; lamp: SrsLamp; compareTo?: string } {
  const o = v === undefined || v === null ? {} : plain(v, "srs-read");
  only(o, ["label", "save", "lamp", "compareTo"], "srs-read");
  if (o.label !== undefined && !(SRS_LABELS as readonly string[]).includes(o.label as string)) throw new IpcRejected("srs-read: unknown label");
  if (o.save !== undefined && typeof o.save !== "boolean") throw new IpcRejected("srs-read: save must be true or false");
  if (o.lamp !== undefined && o.lamp !== "on" && o.lamp !== "off" && o.lamp !== "unknown") throw new IpcRejected("srs-read: lamp must be on, off or unknown");
  const out: { label: SrsLabel; save: boolean; lamp: SrsLamp; compareTo?: string } = { label: (o.label as SrsLabel | undefined) ?? "re-check", save: o.save === true, lamp: (o.lamp as SrsLamp | undefined) ?? "unknown" };
  if (o.compareTo !== undefined) out.compareTo = uuid(o.compareTo, "compareTo");
  return out;
}

const VIN_17 = /^[A-HJ-NPR-Z0-9]{17}$/;
function pass(v: unknown, what: string): string {
  if (typeof v !== "string" || v.length < 1 || v.length > 256) throw new IpcRejected(`${what} must be text of 1 to 256 characters`);
  return v;
}

export function parseHistoryCompare(v: unknown): { a: number; b: number } {
  const o = plain(v, "history-compare");
  only(o, ["a", "b"], "history-compare");
  return { a: int(o.a, "a", 1, 2_000_000_000), b: int(o.b, "b", 1, 2_000_000_000) };
}

/** The passphrase is text in the call and nowhere else: it is never put in an error message, a log or a file. */
export function parseBackupExport(v: unknown): { vin: string; history: boolean; passphrase: string; again: string } {
  const o = plain(v, "backup-export");
  only(o, ["vin", "history", "passphrase", "again"], "backup-export");
  if (typeof o.vin !== "string" || !VIN_17.test(o.vin)) throw new IpcRejected("backup-export: pick a car");
  if (typeof o.history !== "boolean") throw new IpcRejected("backup-export: history must be true or false");
  return { vin: o.vin, history: o.history, passphrase: pass(o.passphrase, "passphrase"), again: pass(o.again, "the second passphrase") };
}

export function parseBackupPreview(v: unknown): { passphrase: string } {
  const o = plain(v, "backup-preview");
  only(o, ["passphrase"], "backup-preview");
  return { passphrase: pass(o.passphrase, "passphrase") };
}

export function parseBackupImport(v: unknown): { passphrase: string; history: boolean } {
  const o = plain(v, "backup-import");
  only(o, ["passphrase", "history", "confirm"], "backup-import");
  if (o.confirm !== true) throw new IpcRejected("backup-import: needs an explicit yes");
  if (o.history !== undefined && typeof o.history !== "boolean") throw new IpcRejected("backup-import: history must be true or false");
  return { passphrase: pass(o.passphrase, "passphrase"), history: o.history === true };
}

/** The owner's own notes for the printed report. Plain text, capped. They are never read from the car and never sent anywhere. */
export function parseHistoryReport(v: unknown): { notes: string } {
  const o = plain(v, "history-report");
  only(o, ["notes"], "history-report");
  if (o.notes === undefined) return { notes: "" };
  if (typeof o.notes !== "string" || o.notes.length > MAX_REPORT_NOTES) throw new IpcRejected(`history-report: the notes must be text, at most ${MAX_REPORT_NOTES} characters`);
  return { notes: cleanNotes(o.notes) };
}

export function parseHistoryPrune(v: unknown): { keepLast: number; passphrase: string; again: string } {
  const o = plain(v, "history-prune");
  only(o, ["keepLast", "passphrase", "again", "confirm"], "history-prune");
  if (o.confirm !== true) throw new IpcRejected("history-prune: moving history aside needs an explicit yes");
  return { keepLast: int(o.keepLast, "keepLast", 1, 100_000), passphrase: pass(o.passphrase, "passphrase"), again: pass(o.again, "the second passphrase") };
}

const LOG_FILE = /^log-[\w.-]+\.odlog$/;
const BUILTIN_ID = /^sim-[a-z0-9-]{1,40}$/;
const PROFILE_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** A profile to run, by its id, and optionally a different length. The profile itself is never sent from the window: it is looked up and checked again in main. */
export function parseLogStart(v: unknown): { profile: string; durationS?: number | null } {
  const o = plain(v, "log-start");
  only(o, ["profile", "durationS"], "log-start");
  if (typeof o.profile !== "string" || !PROFILE_ID.test(o.profile)) throw new IpcRejected("log-start: pick a profile");
  const out: { profile: string; durationS?: number | null } = { profile: o.profile };
  if (o.durationS !== undefined) out.durationS = o.durationS === null ? null : int(o.durationS, "durationS", 1, 3600);
  return out;
}

/** One recording, by file name or by the id of a built-in simulated one. Never a path. Limits are numbers for the checks the recording has. */
export function parseLogOpen(v: unknown): { file?: string; builtin?: string; limits?: Record<string, Record<string, number>> } {
  const o = plain(v, "log-open");
  only(o, ["file", "builtin", "limits"], "log-open");
  if ((o.file === undefined) === (o.builtin === undefined)) throw new IpcRejected("log-open: name one recording");
  const out: { file?: string; builtin?: string; limits?: Record<string, Record<string, number>> } = {};
  if (o.file !== undefined) {
    if (typeof o.file !== "string" || o.file.length > 120 || !LOG_FILE.test(o.file)) throw new IpcRejected("log-open: that is not a recording name");
    out.file = o.file;
  } else {
    if (typeof o.builtin !== "string" || !BUILTIN_ID.test(o.builtin)) throw new IpcRejected("log-open: that is not a built-in recording");
    out.builtin = o.builtin;
  }
  if (o.limits !== undefined) {
    const l = plain(o.limits, "limits");
    const keys = Object.keys(l);
    if (keys.length > 16) throw new IpcRejected("limits: too many");
    const lim: Record<string, Record<string, number>> = {};
    for (const k of keys) {
      if (!/^[a-z][a-z0-9-]{0,23}$/.test(k)) throw new IpcRejected("limits: not a check name");
      const one = plain(l[k], "limits");
      only(one, ["min", "max", "value", "maxSpread", "forS", "withinS"], "limits");
      const nums: Record<string, number> = {};
      for (const [n, x] of Object.entries(one)) {
        if (typeof x !== "number" || !Number.isFinite(x)) throw new IpcRejected("limits: each limit is a number");
        nums[n] = x;
      }
      lim[k] = nums;
    }
    out.limits = lim;
  }
  return out;
}

export function parseLogExport(v: unknown): { file?: string; builtin?: string } {
  const o = parseLogOpen(v);
  if (o.limits !== undefined) throw new IpcRejected("log-export: takes no limits");
  return o;
}
