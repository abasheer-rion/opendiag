/**
 * The whole surface between the Pro window and the car code. A short, fixed list of named jobs.
 * There is no "send bytes" call, no "write" call and no way to name a service: the window can only
 * ask for a job from the catalogue, and main turns it into bytes. Every argument is checked here.
 * No electron import, so the tests run on plain Node.
 */
import { FEATURES, packFor } from "../../../core/src/pro/features.ts";
import { IpcRejected, isLocalIpv4 } from "../contract.ts";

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
  assistStart: "pro:assist-start",
  assistView: "pro:assist-view",
  assistStop: "pro:assist-stop",
  assistAnswer: "pro:assist-answer",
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

export function parseConnect(v: unknown): { adapter: "sim" | "enet"; host?: string; port?: number } {
  const o = plain(v, "connect");
  only(o, ["adapter", "host", "port"], "connect");
  if (o.adapter === "sim") {
    if (o.host !== undefined || o.port !== undefined) throw new IpcRejected("connect: the simulator takes no address");
    return { adapter: "sim" };
  }
  if (o.adapter !== "enet") throw new IpcRejected("connect: unknown adapter");
  if (typeof o.host !== "string" || !isLocalIpv4(o.host)) throw new IpcRejected("connect: ENET needs a local network address such as 169.254.1.1 or 192.168.0.10");
  if (o.port === undefined) return { adapter: "enet", host: o.host };
  return { adapter: "enet", host: o.host, port: int(o.port, "port", 1, 65535) };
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

export interface SimArgs {
  battery?: number;
  ignition?: boolean;
  engine?: boolean;
  fault?: "corrupt-next-write" | "none";
}

/** Controls for the pretend car only. On a real car they are refused. */
export function parseSim(v: unknown): SimArgs {
  const o = plain(v, "sim");
  only(o, ["battery", "ignition", "engine", "fault"], "sim");
  const out: SimArgs = {};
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
