/**
 * The whole surface between the Pro window and the car code. A short, fixed list of named jobs.
 * There is no "send bytes" call, no "write" call and no way to name a service: the window can only
 * ask for a job from the catalogue, and main turns it into bytes. Every argument is checked here.
 * No electron import, so the tests run on plain Node.
 */
import { FEATURES } from "../../../core/src/pro/features.ts";
import { PRO_SIM_PACK } from "../../../core/src/pro/features.ts";
import { IpcRejected } from "../contract.ts";

export { IpcRejected };

export const PRO_CHANNELS = {
  status: "pro:status",
  connect: "pro:connect",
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

export function parseConnect(v: unknown): { adapter: "sim" | "enet" } {
  const o = plain(v, "connect");
  only(o, ["adapter"], "connect");
  if (o.adapter !== "sim" && o.adapter !== "enet") throw new IpcRejected("connect: unknown adapter");
  return { adapter: o.adapter };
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

export function parseCodingPlan(v: unknown): { feature: string; value: number } {
  const o = plain(v, "coding-plan");
  only(o, ["feature", "value"], "coding-plan");
  const f = FEATURES.find((x) => x.id === o.feature);
  if (!f) throw new IpcRejected("coding-plan: unknown feature");
  const opt = PRO_SIM_PACK.coding.find((c) => c.id === f.optionId);
  const value = int(o.value, "value", 0, 255);
  if (!opt?.values?.some((x) => x.raw === value)) throw new IpcRejected("coding-plan: that value is not on the list for this feature");
  return { feature: f.id, value };
}

export function parseCodingApply(v: unknown): { proposalId: string; name: string; confirm: true } {
  const o = plain(v, "coding-apply");
  only(o, ["proposalId", "name", "confirm"], "coding-apply");
  const proposalId = uuid(o.proposalId, "proposalId");
  if (typeof o.name !== "string" || !/^[\p{L}\p{N} .'-]{1,40}$/u.test(o.name.trim()) || !o.name.trim()) throw new IpcRejected("coding-apply: give your name, up to 40 letters");
  if (o.confirm !== true) throw new IpcRejected("coding-apply: needs an explicit yes");
  return { proposalId, name: o.name.trim(), confirm: true };
}

export function parseCodingUndo(v: unknown): { backupId: string; feature: string } {
  const o = plain(v, "coding-undo");
  only(o, ["backupId", "feature"], "coding-undo");
  const f = FEATURES.find((x) => x.id === o.feature);
  if (!f) throw new IpcRejected("coding-undo: unknown feature");
  return { backupId: uuid(o.backupId, "backupId"), feature: f.id };
}

export interface SimArgs {
  battery?: number;
  ignition?: boolean;
  engine?: boolean;
  fault?: "corrupt-next-write" | "none";
}

/** Controls for the pretend car only. They do nothing to a real one: there is no real one here. */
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
