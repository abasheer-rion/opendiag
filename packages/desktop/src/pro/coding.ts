/**
 * Coding through the write pipeline. Read, back up to the vault, dry-run diff, confirm, write, read
 * back, verify, undo from the backup. The write engine is the lab's, loaded only from here. The
 * gate lets the simulator through always, and a real car only while Real car mode is on. A real car
 * also needs an unverified entry and the owner's "I will test this on my car".
 */
import {
  DiagClient, createBackup, readField, simTestKey, verifyBackupHash,
} from "../../../core/src/index.ts";
import type { Backup, DiagTransport, Pack } from "../../../core/src/index.ts";
import type { ModuleRow } from "../../../core/src/vehicles.ts";
import {
  AlreadyRolledBack, ChangedByOther, CheckFailed, FEATURES, JobRunner, PRO_ENGINE, REAL_CAR_ACK, SIM_MODULES,
  VerifyMismatch, assertWritesEnabled, checklistStep, codingPostList, nrcPolicy, featureNeedsAck, featureRefusal, featuresFor, inList, jobChecks, nameOf, packFor, preList, protectionOf,
  readChecks,
} from "../../../core/src/pro/index.ts";
import type { CheckTile, CodingInfo, JobChecks, JobEnv, JobLog, JobReport, ListBase, ProAdapter, ProFeature, RunOptions, Step, Vault, WriteMode } from "../../../core/src/pro/index.ts";
import { Journal, LabEngine, LabRefusal, RecoveryRequired, RestoreStopped, RollbackFailed, consentFor } from "../../../lab/src/index.ts";
import type { DiffPreview } from "../../../lab/src/index.ts";

export interface CodingDeps {
  adapter: ProAdapter;
  /** The owner's Real car mode switch. Missing means off. */
  mode?: WriteMode;
  /** Runs before every step. Throws to stop the job (Real car mode switched off, car not confirmed). */
  guard?: () => void;
  /** The owner said "I will test this on my car" for this call. Only unverified entries need it. */
  ack?: boolean;
  /** The engine computer: asked for ignition, speed, battery and the car's number. */
  engine?: number;
  /** Made-up modules treated as unprotected. Empty for a real car. */
  simModules?: ReadonlySet<number>;
  /** Link that can only read. */
  reader: DiagClient;
  /** The raw link the write engine wraps in its own narrow write door. */
  link: DiagTransport;
  vault: Vault;
  vin: string;
  rows: readonly ModuleRow[];
  journalPath: string;
  /** Where check results are saved, apart from the backups. Missing means they are only shown. */
  checklistVault?: Vault;
  /** The guarded link, clocks and adapter identity the checklists use. */
  env?: JobEnv;
  /** The owner pressed Cancel. Honoured between steps. */
  signal?: AbortSignal;
  /** Every module on the car, for the car-number check. */
  addresses?: readonly number[];
  /** The car's lock. Put-backs only run while it is held. Missing means no lock (tests of the engine alone). */
  lock?: { assertHeld(): void };
  log?: JobLog;
  now?: () => Date;
}

export interface CodingProposal {
  id: string;
  feature: ProFeature;
  address: number;
  moduleName: string;
  from: { raw: number; label: string };
  to: { raw: number; label: string };
  /** The exact bytes that would change, for the advanced view. */
  bytes: DiffPreview["bytes"];
  checks: CheckTile[];
  backupId: string;
  warnings: string[];
  createdAt: string;
}

export interface CodingDone {
  from: string;
  to: string;
  backupId: string;
  changeId: string;
}

/** Every byte is as it was before or as it was meant to be: a write that stopped half way. */
function tornBetween(cur: string, a: string, b: string): boolean {
  if (!a || !b || cur.length !== a.length || a.length !== b.length) return false;
  for (let i = 0; i < cur.length; i += 2) {
    const c = cur.slice(i, i + 2);
    if (c !== a.slice(i, i + 2) && c !== b.slice(i, i + 2)) return false;
  }
  return true;
}

/** Swaps a module's raw refusal for plain words. The code stays in the journal. */
export function plainNrc(reason: string): string {
  const m = /\(negative response to 0x[0-9a-f]+: 0x([0-9a-f]{2})[^)]*\)/i.exec(reason);
  return m ? reason.replace(m[0], `(${nrcPolicy(parseInt(m[1] ?? "0", 16)).plain})`) : reason;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Plain words for the engine's refusals. */
export function plainRefusal(e: unknown): string {
  if (e instanceof LabRefusal) {
    const bad = e.gates.filter((g) => !g.ok);
    const first = bad[0];
    if (first?.name === "changes something") return "It is already set to that.";
    if (first?.name.startsWith("battery")) return `Battery: ${first.detail}`;
    if (first?.name === "backup fresh") return "The saved copy is more than an hour old. Review again.";
    if (first?.name.startsWith("block")) return "The module changed since the copy was saved. Review again.";
    return bad.map((g) => g.detail).join(" ");
  }
  if (e instanceof RecoveryRequired) return "An earlier write did not finish. Run recovery first.";
  if (e instanceof RollbackFailed || e instanceof RestoreStopped) return `${e.message}`;
  return msg(e);
}

function engineFor(d: CodingDeps, address: number, pack: Pack): { engine: LabEngine; journal: Journal } {
  const journal = new Journal(d.journalPath, d.now);
  const engine = new LabEngine({
    transport: d.link,
    pack,
    journal,
    ...(d.lock ? { holdCheck: () => d.lock?.assertHeld() } : {}),
    // The test unlock key exists only for the simulator. A real module that wants an unlock stops the write: no key is known.
    config: { allowedModules: [address], maxTier: "T2", voltsTarget: d.engine ?? PRO_ENGINE, ...(d.adapter.grade === "simulator" ? { keyProvider: simTestKey } : {}) },
    ...(d.now ? { now: d.now } : {}),
  });
  return { engine, journal };
}

export function featureFor(id: string): ProFeature {
  const f = FEATURES.find((x) => x.id === id);
  if (!f) throw new CheckFailed("Unknown feature.");
  return f;
}

const optionOf = (f: ProFeature) => {
  const o = packFor(f).coding.find((x) => x.id === f.optionId);
  if (!o) throw new CheckFailed("This feature has no data entry.");
  return o;
};

const labelOf = (f: ProFeature, raw: number) => optionOf(f).values?.find((v) => v.raw === raw)?.label ?? `Value ${raw}`;

/** Checks every write needs, in order. Each throws plain words if it fails. */
function commonChecks(d: CodingDeps, f: ProFeature): Step[] {
  const address = f.module.address;
  return [
    { id: "gate", label: "Writes allowed for this adapter", kind: "check", async run() { assertWritesEnabled(d.adapter, d.mode); return d.adapter.label; } },
    {
      id: "fit",
      label: "Entry fits this adapter",
      kind: "check",
      async run() {
        const why = featureRefusal(f, d.adapter);
        if (why) throw new CheckFailed(why);
        return d.adapter.grade === "car" ? "Real-car entry" : "Simulator entry";
      },
    },
    {
      id: "ack",
      label: featureNeedsAck(f) ? `You agreed: "${REAL_CAR_ACK}"` : "No extra agreement needed",
      kind: "check",
      async run() {
        if (featureNeedsAck(f) && d.ack !== true) throw new CheckFailed(`This entry is unverified. Nobody has checked it on a real car. Tick "${REAL_CAR_ACK}" to go on.`);
        return featureNeedsAck(f) ? "Agreed" : "Not needed";
      },
    },
    {
      id: "safety",
      label: "Module is not a safety module",
      kind: "check",
      async run() {
        const p = protectionOf(address, d.rows, d.simModules ?? SIM_MODULES, { kind: "code", category: f.category });
        if (p.protected) throw new CheckFailed(p.reason ?? "This module is read only.");
        return "Allowed";
      },
    },
  ];
}

/** The three checklists for one coding job. The first stops the job before anything is sent. */
function codingChecks(d: CodingDeps, f: ProFeature, raw: number, job: string, label: string, repair = false): { jc: JobChecks; pre: Step; inflight: Step; post: Step } {
  const address = f.module.address;
  const engine = d.engine ?? PRO_ENGINE;
  const sims = d.simModules ?? SIM_MODULES;
  const base: ListBase = {
    reader: d.reader,
    engine,
    vin: d.vin,
    addresses: [engine, address, ...(d.addresses ?? []).filter((a) => a !== engine && a !== address)],
    target: address,
    risk: f.risk === "amber" ? "medium" : "low",
    realCar: d.adapter.grade === "car",
    vault: d.vault,
    env: { ...d.env, ...(d.checklistVault ? { vault: d.checklistVault } : {}) },
    log: d.log,
    name: (a) => (a === address ? f.module.role : nameOf(a, d.rows, sims)),
  };
  const info: CodingInfo = {
    option: optionOf(f),
    address,
    raw,
    dependencies: f.dependencies ?? [],
    tested: f.testedSoftware,
    needsTested: !featureNeedsAck(f),
    role: f.module.role,
    ...(repair ? { repair: true } : {}),
  };
  const jc = jobChecks(base, job, label);
  const mk = (id: string, title: string, phase: "pre" | "in" | "post", checks: ReturnType<typeof preList>) => checklistStep({ id, label: title, phase, checks, ctx: jc.ctx, sink: jc.sink });
  return {
    jc,
    pre: mk("preflight", "Pre-flight checklist", "pre", preList(base, { coding: info, snapshot: [...new Set([address, engine])] })),
    inflight: mk("inflight", "In-flight checklist, just before writing", "in", inList(base)),
    post: mk("postflight", "Post-flight checklist", "post", codingPostList(base, info)),
  };
}

async function readValue(d: CodingDeps, f: ProFeature): Promise<{ block: Uint8Array; raw: number }> {
  const block = await d.reader.readDataByIdentifier(f.module.address, optionOf(f).block.did);
  return { block, raw: readField(block, optionOf(f).field) };
}

/** Read-only. Backs up, then shows the exact change. Sends nothing that changes the car. */
export async function planCoding(d: CodingDeps, runner: JobRunner, featureId: string, raw: number, opts: Pick<RunOptions, "onStep"> = {}): Promise<{ job: JobReport; proposal?: CodingProposal; backup?: Backup }> {
  const f = featureFor(featureId);
  const address = f.module.address;
  let proposal: CodingProposal | undefined;
  let backup: Backup | undefined;
  let backupId = "";
  const jobId = crypto.randomUUID();
  const cc = codingChecks(d, f, raw, jobId, `Review: ${f.name}`);
  const steps: Step[] = [
    ...commonChecks(d, f),
    cc.pre,
    {
      id: "read",
      label: "Read the current value",
      kind: "read",
      async run() {
        const cur = await readValue(d, f);
        return labelOf(f, cur.raw);
      },
    },
    {
      id: "backup",
      label: "Save a copy, twice read, and read it back from disk",
      kind: "backup",
      async run() {
        const b = await createBackup(d.reader, { target: address, blocks: [{ did: optionOf(f).block.did, length: optionOf(f).block.length }], pack: packFor(f).pack_id, ...(d.now ? { now: d.now() } : {}) });
        if (!b.verified || !(await verifyBackupHash(b))) throw new CheckFailed("The two reads did not match. No safe copy, so we stop.");
        const meta = await d.vault.save("coding-backup", `${f.name}, before`, d.vin, b);
        const back = (await d.vault.load(meta.id)).payload as Backup;
        if (back.sha256 !== b.sha256) throw new CheckFailed("The saved copy did not match. Stopping.");
        backup = back;
        backupId = meta.id;
        return "Saved";
      },
    },
    {
      id: "dry-run",
      label: "Work out the exact change, send nothing",
      kind: "read",
      async run() {
        if (!backup) throw new CheckFailed("No backup.");
        const { engine } = engineFor(d, address, packFor(f));
        let plan;
        try {
          plan = await engine.plan({ target: address, backup, changes: [{ id: f.optionId, raw }] });
        } catch (e) {
          throw new CheckFailed(plainRefusal(e));
        }
        const change = plan.preview.changes[0];
        const checks = await readChecks(d.reader, d.engine ?? PRO_ENGINE);
        proposal = {
          id: crypto.randomUUID(),
          feature: f,
          address,
          moduleName: f.module.role,
          from: { raw: change?.beforeRaw ?? 0, label: change?.before ?? labelOf(f, change?.beforeRaw ?? 0) },
          to: { raw: raw, label: change?.after ?? labelOf(f, raw) },
          bytes: plan.preview.bytes,
          checks,
          backupId,
          warnings: change?.warnings ?? [],
          createdAt: (d.now?.() ?? new Date()).toISOString(),
        };
        return `${proposal.from.label} to ${proposal.to.label}`;
      },
    },
  ];
  const job = await runner.run({ id: jobId, title: `Review: ${f.name}`, steps }, { ...(d.log ? { log: d.log } : {}), ...(d.guard ? { guard: d.guard } : {}), ...(d.signal ? { signal: d.signal } : {}), ...(opts.onStep ? { onStep: opts.onStep } : {}) });
  job.checklist = cc.jc.sink.reports;
  return { job, ...(job.state === "done" && proposal ? { proposal } : {}), ...(backup ? { backup } : {}) };
}

/** Writes the reviewed change. Any mismatch puts the saved copy back. */
export async function applyCoding(d: CodingDeps, runner: JobRunner, proposal: CodingProposal, backup: Backup, name: string, opts: Pick<RunOptions, "onStep"> = {}): Promise<{ job: JobReport; done?: CodingDone }> {
  const f = proposal.feature;
  const address = proposal.address;
  const { engine } = engineFor(d, address, packFor(f));
  let done: CodingDone | undefined;
  const jobId = crypto.randomUUID();
  const cc = codingChecks(d, f, proposal.to.raw, jobId, `Write: ${f.name}`);
  const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  const did = optionOf(f).block.did;
  const backupHex = (backup.dids.find((x) => x.did === did)?.hex ?? "").toLowerCase();
  /** Block values this write may have left on the module. The put-back only goes ahead on one of these. */
  const mine = new Set<string>([backupHex]);
  let intendedHex = "";

  const steps: Step[] = [
    ...commonChecks(d, f),
    cc.pre,
    cc.inflight,
    {
      id: "write",
      label: "Write, then read the block back",
      kind: "write",
      async run() {
        let plan;
        try {
          plan = await engine.plan({ target: address, backup, changes: [{ id: f.optionId, raw: proposal.to.raw }] });
        } catch (e) {
          // Nothing has been sent yet. Say so, or the undo would put this saved copy onto whatever car is connected now.
          throw new AlreadyRolledBack(plainRefusal(e));
        }
        const consent = consentFor(plan.preview, name);
        const intended = plan.intended.get(did);
        if (intended) mine.add((intendedHex = hex(intended)));
        let out;
        try {
          out = await engine.apply({ target: address, backup, changes: [{ id: f.optionId, raw: proposal.to.raw }] }, consent);
        } catch (e) {
          // A refusal comes before any byte is sent, so there is nothing to undo.
          if (e instanceof LabRefusal) throw new AlreadyRolledBack(plainRefusal(e));
          throw e;
        }
        if (out.state !== "COMMITTED") throw new AlreadyRolledBack(out.reason ? plainNrc(`The module did not take it (${out.reason}). Your saved copy was put back and checked.`) : "Nothing was written.");
        // What this window last wrote, as read back. A later put-back is only allowed while the module still holds it.
        mine.add(hex(await d.reader.readDataByIdentifier(address, did)));
        return "Written";
      },
      async undo() {
        // Compare and restore: we still hold the car, and the module still holds a value we wrote.
        d.lock?.assertHeld();
        const cur = hex(await d.reader.readDataByIdentifier(address, did));
        if (!mine.has(cur) && !tornBetween(cur, backupHex, intendedHex)) throw new ChangedByOther();
        await engine.restore(backup, address);
      },
    },
    cc.post,
    {
      id: "verify-value",
      label: "Read the value back and compare",
      kind: "verify",
      async run() {
        const cur = await readValue(d, f);
        if (cur.raw !== proposal.to.raw) throw new VerifyMismatch(`The module reports ${labelOf(f, cur.raw)}, not ${proposal.to.label}.`);
        return labelOf(f, cur.raw);
      },
    },
    {
      id: "report",
      label: "Record the change",
      kind: "report",
      async run() {
        const meta = await d.vault.save("coding-change", `${f.name}: ${proposal.from.label} to ${proposal.to.label}`, d.vin, { feature: f.id, from: proposal.from, to: proposal.to, by: name, backupSha256: backup.sha256 });
        done = { from: proposal.from.label, to: proposal.to.label, backupId: proposal.backupId, changeId: meta.id };
        return "Recorded";
      },
    },
  ];
  const job = await runner.run({ id: jobId, title: `Write: ${f.name}`, steps }, { ...(d.log ? { log: d.log } : {}), ...(d.guard ? { guard: d.guard } : {}), ...(d.signal ? { signal: d.signal } : {}), ...(opts.onStep ? { onStep: opts.onStep } : {}) });
  job.checklist = cc.jc.sink.reports;
  return { job, ...(done ? { done } : {}) };
}

/** Puts a saved copy back, then reads it back and compares. */
export async function undoCoding(d: CodingDeps, runner: JobRunner, featureId: string, backup: Backup, opts: Pick<RunOptions, "onStep"> = {}): Promise<{ job: JobReport; restored?: string }> {
  const f = featureFor(featureId);
  const address = f.module.address;
  const { engine } = engineFor(d, address, packFor(f));
  let restored: string | undefined;
  const want = backup.dids.find((x) => x.did === optionOf(f).block.did)?.hex ?? "";
  const jobId = crypto.randomUUID();
  const cc = codingChecks(d, f, optionOf(f).default_raw ?? 0, jobId, `Undo: ${f.name}`, true);
  const steps: Step[] = [
    ...commonChecks(d, f),
    cc.pre,
    cc.inflight,
    {
      id: "restore",
      label: "Put the saved copy back",
      kind: "write",
      async run() {
        try {
          await engine.restore(backup, address);
        } catch (e) {
          if (e instanceof LabRefusal) throw new CheckFailed(plainRefusal(e));
          throw e;
        }
        return "Restored";
      },
    },
    {
      id: "verify-value",
      label: "Read it back and compare with the copy",
      kind: "verify",
      async run() {
        const cur = await readValue(d, f);
        const hex = [...cur.block].map((b) => b.toString(16).padStart(2, "0")).join("");
        if (hex !== want.toLowerCase()) throw new VerifyMismatch("The module does not match the saved copy.");
        restored = labelOf(f, cur.raw);
        return restored;
      },
    },
    {
      id: "report",
      label: "Record the undo",
      kind: "report",
      async run() {
        await d.vault.save("coding-change", `${f.name}: undone, back to ${restored}`, d.vin, { feature: f.id, restoredTo: restored, backupSha256: backup.sha256 });
        return "Recorded";
      },
    },
  ];
  const job = await runner.run({ id: jobId, title: `Undo: ${f.name}`, steps }, { ...(d.log ? { log: d.log } : {}), ...(d.guard ? { guard: d.guard } : {}), ...(d.signal ? { signal: d.signal } : {}), ...(opts.onStep ? { onStep: opts.onStep } : {}) });
  job.checklist = cc.jc.sink.reports;
  return { job, ...(restored ? { restored } : {}) };
}

/** Finishes any write that did not finish before a crash, from the saved copies. It writes, so the same gate applies. */
export async function recoverCoding(d: CodingDeps): Promise<{ txn: string; state: string }[]> {
  const first = featuresFor(d.adapter)[0];
  if (!first) return [];
  const { engine, journal } = engineFor(d, first.module.address, packFor(first));
  if (journal.openTxns().length === 0) return [];
  assertWritesEnabled(d.adapter, d.mode);
  const metas = (await d.vault.list()).filter((m) => m.kind === "coding-backup" && m.ok);
  const backups = await Promise.all(metas.map(async (m) => (await d.vault.load(m.id)).payload as Backup));
  return engine.recover(backups);
}

/**
 * A put-back that was stopped on purpose (the lock was lost, or something else had changed the module)
 * stays open and blocks every later write. This is the owner's way out: after checking the car by hand,
 * those stopped writes are closed as "left as found". Nothing is sent. Other open writes are not touched.
 */
export function leaveStoppedWrites(journalPath: string, by: string): number {
  const j = new Journal(journalPath);
  let n = 0;
  for (const txn of j.openTxns()) {
    if (!j.forTxn(txn).some((r) => r.ev === "rollback_stopped")) continue;
    j.append(txn, "terminal", { state: "ABANDONED", by, reason: "left as found by the owner after a stopped put-back" });
    n++;
  }
  return n;
}

export function openWrites(journalPath: string): number {
  return new Journal(journalPath).openTxns().length;
}
