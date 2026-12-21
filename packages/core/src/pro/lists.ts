import { DiagClient } from "../client.ts";
import { MemoryStorage, Vault } from "./vault.ts";
import { ChecklistSink } from "./checklist.ts";
import type { Check } from "./checklist.ts";
import {
  adapterSame, answeringAfter, batteryAfter, batterySteady, blockValid, chargerPresent, clockSane, dtcCompare, dtcSnapshot, emissionsKept,
  keepaliveWorks, linkSinceStart, linkStable, newFacts, optionDependencies, sessionMargin, stateChecks, valueOffered, vaultReady, versionKnown, vinAgreement, vinUnchanged,
} from "./checks-lib.ts";
import type { CarCtx, CodingCtx, Facts, Risk } from "./checks-lib.ts";
import type { JobLog } from "./jobs.ts";
import type { GuardedReadLink } from "./safe-link.ts";

/** What a session gives the checks besides the car: the guarded read-only link, the clocks, and who the adapter is. */
export interface JobEnv {
  /** Read-only by its type: a checklist can never be handed a link that could write. */
  link?: GuardedReadLink;
  mono?: () => number;
  wall?: () => number;
  sleep?: (ms: number) => Promise<void>;
  fingerprint?: () => string;
  s3Ms?: number;
  keepaliveMs?: number;
  /** Where check results are saved. Missing means they are only kept for the screen. */
  vault?: Vault;
}

export interface ListBase {
  reader: DiagClient;
  engine: number;
  vin: string;
  addresses: readonly number[];
  target?: number;
  risk: Risk;
  realCar: boolean;
  vault: Vault;
  env?: JobEnv | undefined;
  log?: JobLog | undefined;
  /** Plain name of a module, for messages. */
  name: (a: number) => string;
}

/** The pieces one job needs to run its three lists. */
export interface JobChecks {
  facts: Facts;
  sink: ChecklistSink;
  ctx(): CarCtx;
}

export function jobChecks(b: ListBase, job: string, label: string): JobChecks {
  const facts = newFacts();
  const env = b.env ?? {};
  const sink = new ChecklistSink({ vault: env.vault ?? new Vault(new MemoryStorage()), vin: b.vin || null, label, job, log: b.log });
  const mono = env.mono ?? (() => performance.now());
  const ctx = (): CarCtx => {
    if (facts.linkMark === undefined && env.link) facts.linkMark = env.link.snapshot();
    return {
      reader: b.reader,
      link: env.link,
      engine: b.engine,
      vin: b.vin,
      addresses: b.addresses,
      target: b.target,
      risk: b.risk,
      realCar: b.realCar,
      vault: b.vault,
      facts,
      mono,
      wall: env.wall ?? Date.now,
      sleep: env.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      fingerprint: env.fingerprint ?? (() => "none"),
      ...(env.s3Ms === undefined ? {} : { s3Ms: env.s3Ms }),
      ...(env.keepaliveMs === undefined ? {} : { keepaliveMs: env.keepaliveMs }),
    };
  };
  return { facts, sink, ctx };
}

/** A check that is shown but never stops the job. For jobs that cannot be put back anyway. */
export const soft = <C>(c: Check<C>): Check<C> => ({ ...c, blocking: false });

export interface CodingInfo extends CodingCtx {
  tested: readonly string[];
  needsTested: boolean;
  /** Plain module name. */
  role: string;
  /** Putting a saved copy back: the block may be the very thing that is broken, so only the version is checked. */
  repair?: boolean;
}

/** Checks both lists share: what the car, the link and the computer look like right now. */
function common(p: "pre" | "in", b: ListBase): Check<CarCtx>[] {
  return [
    ...stateChecks(p),
    batterySteady(p),
    chargerPresent(p, b.risk, b.realCar),
    linkStable(p),
    sessionMargin(p),
    keepaliveWorks(p),
    vinAgreement(p),
    adapterSame(p),
    vaultReady(p),
    clockSane(p),
  ];
}

/** Before anything that changes the car is sent. */
export function preList(b: ListBase, o: { coding?: CodingInfo; snapshot: readonly number[] }): Check<CarCtx>[] {
  const out = common("pre", b);
  if (o.coding) {
    const k = o.coding;
    out.push(versionKnown("pre", k.address, k.tested, k.needsTested));
    if (!k.repair) out.push(blockValid("pre", k), valueOffered("pre", k), optionDependencies("pre", k));
  }
  out.push(dtcSnapshot(o.snapshot, b.name));
  return out;
}

/** Right before the first write. Time has passed since the first list, so the car is looked at again. */
export function inList(b: ListBase): Check<CarCtx>[] {
  return common("in", b);
}

/** After a change to one module. A blocking fail here puts the saved copy back. */
export function codingPostList(b: ListBase, k: CodingInfo): Check<CarCtx>[] {
  const others = [b.engine].filter((a) => a !== k.address);
  return [
    answeringAfter(k.address, k.role, true),
    blockValid("post", k),
    versionKnown("post", k.address, k.tested, k.needsTested),
    vinUnchanged(),
    dtcCompare([k.address], others, b.name),
    batteryAfter(),
    linkSinceStart("post"),
    adapterSame("post"),
    clockSane("post"),
  ];
}

/** After a clear. Nothing here can undo a clear, so every check only informs. */
export function clearPostList(b: ListBase, modules: readonly number[]): Check<CarCtx>[] {
  return [
    soft(answeringAfter(b.engine, b.name(b.engine), false)),
    soft(vinUnchanged()),
    soft(dtcCompare(modules, [], b.name, { clearing: true })),
    emissionsKept(modules, b.name),
    batteryAfter(),
    linkSinceStart("post"),
    adapterSame("post"),
    clockSane("post"),
  ];
}
