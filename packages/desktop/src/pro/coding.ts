/**
 * Coding through the write pipeline. Read, back up to the vault, dry-run diff, confirm, write, read
 * back, verify, undo from the backup. The write engine is the lab's, loaded only from here. The
 * gate lets the simulator through always, and a real car only while Real car mode is on. A real car
 * also needs an unverified entry and the owner's "I will test this on my car".
 */
import {
  DiagClient, applyChecksum, createBackup, fromHex, readField, simTestKey, verifyBackupHash,
} from "../../../core/src/index.ts";
import type { Backup, Bytes, DiagTransport, Pack, SimEcu } from "../../../core/src/index.ts";
import type { ModuleRow } from "../../../core/src/vehicles.ts";
import {
  AlreadyRolledBack, ChangedByOther, CheckFailed, FEATURES, JobRunner, PRO_ENGINE, REAL_CAR_ACK, SIM_MODULES,
  VerifyMismatch, assertWritesEnabled, checklistStep, codingPostList, nrcPolicy, featureNeedsAck, featureRefusal, featuresFor, inList, jobChecks, nameOf, packFor, preList, protectionOf,
  changeSpec, currentOperation, guardedWrite, readChecks, restoreSpec,
} from "../../../core/src/pro/index.ts";
import type { ArmedLink, BackupMirror, CheckTile, CodingInfo, GrantSpec, JobChecks, JobEnv, JobLog, JobReport, ListBase, ProAdapter, ProFeature, RunOptions, Security, Step, Vault, WriteMode } from "../../../core/src/pro/index.ts";
import { Journal, LabEngine, LabPlanner, LabRefusal, RecoveryRequired, RestoreStopped, RollbackFailed, intendedFor, rehearse } from "../../../lab/src/index.ts";
import type { LabConfig } from "../../../lab/src/index.ts";
import { consentFor } from "../../../lab/src/index.ts";
import { writeField } from "../../../lab/src/field.ts";
import type { DiffPreview } from "../../../lab/src/index.ts";

/**
 * Where armed links come from. The session owns them, so it can switch writing off from anywhere
 * (Stop, Cancel, a lost lock) and show the countdown. Nothing else can make one.
 */
export interface Armer {
  /** Writing for one change: this module, these blocks, only the bits the change flips. */
  change(spec: GrantSpec): ArmedLink;
  /** Putting a saved copy back and nothing else. */
  restore(spec: GrantSpec): ArmedLink;
}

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
  /** The read-only link behind `reader`. The review plans on it and can never write. */
  safeLink: DiagTransport;
  /** The only source of a link that can write. */
  armer: Armer;
  /** Test only: makes the rehearsal copy misbehave, to show that a bad copy stops the job. */
  twinTweak?: (ecu: SimEcu) => void;
  vault: Vault;
  /** A second copy of every saved copy, outside the vault. Missing means no second copy (tests of the engine alone). */
  mirror?: BackupMirror;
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
  /** Told about each line the write engine journals (for example "canary_ok"), after it is on disk. Only watches. */
  onEngine?: (ev: string) => void;
}

/** The engine's journal, with a watcher called after each line is safely written. The watcher cannot change what is written. */
class WatchedJournal extends Journal {
  private readonly watch: (ev: string) => void;
  constructor(path: string, now: (() => Date) | undefined, watch: (ev: string) => void) {
    super(path, now);
    this.watch = watch;
  }
  override append(txn: string, ev: string, data: Record<string, unknown> = {}) {
    const rec = super.append(txn, ev, data);
    try {
      this.watch(ev);
    } catch {
      // A watcher that fails must never stop a write or a put-back.
    }
    return rec;
  }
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

/** The engine's rules for one module. The same for the real run and for the rehearsal. */
function labConfig(d: CodingDeps, address: number): Partial<LabConfig> {
  // The test unlock key exists only for the simulator. A real car is armed without security access, so no key can leave.
  return { allowedModules: [address], maxTier: "T2", voltsTarget: d.engine ?? PRO_ENGINE, ...(d.adapter.grade === "simulator" ? { keyProvider: simTestKey } : {}) };
}

const securityOf = (d: CodingDeps): Security => (d.adapter.grade === "simulator" ? "sim-key" : "none");

/** Reads only. Holds the read-only link, so a review cannot send a write whatever happens. */
function plannerFor(d: CodingDeps, address: number, pack: Pack): LabPlanner {
  return new LabPlanner({ link: d.safeLink, pack, journal: new Journal(d.journalPath, d.now), config: labConfig(d, address), ...(d.now ? { now: d.now } : {}) });
}

/** The write engine, over the armed link made for this one job. */
function engineFor(d: CodingDeps, address: number, pack: Pack, armed: ArmedLink): { engine: LabEngine; journal: Journal } {
  const journal = d.onEngine ? new WatchedJournal(d.journalPath, d.now, d.onEngine) : new Journal(d.journalPath, d.now);
  const engine = new LabEngine({
    transport: armed,
    pack,
    journal,
    ...(d.lock ? { holdCheck: () => d.lock?.assertHeld() } : {}),
    config: labConfig(d, address),
    ...(d.now ? { now: d.now } : {}),
  });
  return { engine, journal };
}

/** The saved copy as bytes, block by block. */
const savedBlocks = (b: Backup): Map<number, Bytes> => new Map(b.dids.map((x) => [x.did, fromHex(x.hex)]));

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
        // A second copy, outside the vault: if the vault folder is damaged or moved, this one is still there.
        if (d.mirror) {
          try {
            await d.mirror.save("coding-backup", `${f.name}, before`, d.vin, back);
          } catch (e) {
            throw new CheckFailed(msg(e));
          }
        }
        backup = back;
        backupId = meta.id;
        return d.mirror ? "Saved, read back, and copied outside the vault" : "Saved";
      },
    },
    {
      id: "context",
      label: "Save the car's module list, and its build list if this change needs it",
      kind: "backup",
      async run() {
        const ctx: { backupSha256: string; modules: number[]; order?: { address: number; did: number; hex: string } } = { backupSha256: backup?.sha256 ?? "", modules: [...(d.addresses ?? [])].sort((a, b) => a - b) };
        const need = f.needsOrder;
        if (need) {
          let block: Uint8Array;
          try {
            block = await d.reader.readDataByIdentifier(need.address, need.did);
          } catch {
            throw new CheckFailed("This change needs the car's build list saved first, and the module did not give it. Nothing was changed.");
          }
          ctx.order = { address: need.address, did: need.did, hex: [...block].map((x) => x.toString(16).padStart(2, "0")).join("") };
        }
        try {
          const m = await d.vault.save("adaptations", `Car list${need ? " and build list" : ""} for ${f.name}`, d.vin, ctx);
          const back = (await d.vault.load(m.id)).payload as typeof ctx;
          if (JSON.stringify(back) !== JSON.stringify(ctx)) throw new CheckFailed("The saved car list did not match. Nothing was changed.");
          if (d.mirror) await d.mirror.save("car-context", `Car list for ${f.name}`, d.vin, ctx);
        } catch (e) {
          throw e instanceof CheckFailed ? e : new CheckFailed(msg(e));
        }
        return need ? `${ctx.modules.length} modules and the build list saved` : `${ctx.modules.length} modules saved`;
      },
    },
    {
      id: "dry-run",
      label: "Work out the exact change, send nothing",
      kind: "read",
      async run() {
        if (!backup) throw new CheckFailed("No backup.");
        let plan;
        try {
          plan = await plannerFor(d, address, packFor(f)).plan({ target: address, backup, changes: [{ id: f.optionId, raw }] });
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
export async function applyCoding(d: CodingDeps, runner: JobRunner, proposal: CodingProposal, backup: Backup, name: string, opts: Pick<RunOptions, "onStep"> & { canaryOnly?: boolean } = {}): Promise<{ job: JobReport; done?: CodingDone }> {
  const canaryOnly = opts.canaryOnly === true;
  const f = proposal.feature;
  const address = proposal.address;
  let done: CodingDone | undefined;
  /** What the job may write: set by the rehearsal, used to arm. */
  let spec: GrantSpec | undefined;
  let rehearsedSha = "";
  let armed: ArmedLink | undefined;
  let engine: LabEngine | undefined;
  let engineJournal: Journal | undefined;
  const jobId = crypto.randomUUID();
  const cc = codingChecks(d, f, proposal.to.raw, jobId, `Write: ${f.name}`);
  const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  const did = optionOf(f).block.did;
  const backupHex = (backup.dids.find((x) => x.did === did)?.hex ?? "").toLowerCase();
  /** Block values this write may have left on the module. The put-back only goes ahead on one of these. */
  const mine = new Set<string>([backupHex]);
  let intendedHex = "";
  /** The block as read back right after the write. Saved with the change, so a later Undo can tell whether the module still holds it. */
  let wroteHex = "";

  const change = { target: address, backup, changes: [{ id: f.optionId, raw: proposal.to.raw }] };
  const steps: Step[] = [
    sameCarStep(d, backup),
    ...commonChecks(d, f),
    cc.pre,
    {
      id: "rehearse",
      label: "Rehearse on a copy, nothing sent to the car",
      kind: "check",
      async run() {
        // The exact write, run on a pretend module built from the saved copy, then the put-back.
        // The saved copy alone says what the write is, so this step reads nothing from the car.
        let plan;
        try {
          plan = intendedFor(packFor(f), backup, change.changes);
        } catch (e) {
          throw new CheckFailed(plainRefusal(e));
        }
        spec = changeSpec(address, savedBlocks(backup), plan.intended, securityOf(d));
        const r = await rehearse({ pack: packFor(f), backup, target: address, changes: change.changes, spec, config: labConfig(d, address), ...(d.now ? { now: d.now } : {}), ...(d.twinTweak ? { tweak: d.twinTweak } : {}) });
        if (!r.ok) throw new CheckFailed(`The rehearsal on a copy did not match, so nothing was sent to the car. ${r.problems[0] ?? ""}`.trim());
        rehearsedSha = r.intendedSha256;
        return `Matched, ${r.frames} frames on the copy`;
      },
    },
    cc.inflight,
    {
      id: "arm",
      label: "Arm writing for this one change",
      kind: "check",
      async run() {
        if (!spec) throw new CheckFailed("No permission was prepared, so writing stays off.");
        armed = d.armer.change(spec);
        { const eng = engineFor(d, address, packFor(f), armed); engine = eng.engine; engineJournal = eng.journal; }
        return `Armed for ${Math.round(armed.status().remainingMs / 1000)} seconds`;
      },
    },
    {
      id: "write",
      label: "Write, then read the block back",
      kind: "write",
      async run() {
        if (!engine) throw new AlreadyRolledBack("Writing was not armed, so nothing was sent.");
        let plan;
        try {
          plan = await engine.plan(change);
        } catch (e) {
          // Nothing has been sent yet. Say so, or the undo would put this saved copy onto whatever car is connected now.
          throw new AlreadyRolledBack(plainRefusal(e));
        }
        if (plan.preview.intendedSha256 !== rehearsedSha) throw new AlreadyRolledBack("The change differs from the one that was rehearsed. Nothing was sent. Review again.");
        const consent = consentFor(plan.preview, name);
        const intended = plan.intended.get(did);
        if (intended) mine.add((intendedHex = hex(intended)));
        let out;
        try {
          out = await engine.apply(change, consent, canaryOnly ? { canaryOnly: true } : {});
        } catch (e) {
          // A refusal comes before any byte is sent, so there is nothing to undo.
          if (e instanceof LabRefusal) throw new AlreadyRolledBack(plainRefusal(e));
          throw e;
        }
        if (out.state !== "COMMITTED") {
          // A write that did not go through is only sent again under every guard: the failure may clear by itself, a block write
          // takes an absolute value (sending it twice leaves the same module), a read shows the module is back as it was, the
          // car's own checks still pass, writing is still armed with time left, and it is one more try at most. Each frame of
          // the second try goes through the same armed link, so the ceiling sees it like any other.
          const first = out;
          let again: typeof out | undefined;
          let thrown: unknown;
          const res = await guardedWrite(
            {
              attempt: async (n) => {
                if (n === 1) return { t: "error", error: new Error(first.reason ?? "The module did not take it.") };
                try {
                  again = await engine!.apply(change, consent, canaryOnly ? { canaryOnly: true } : {});
                } catch (e) {
                  thrown = e;
                  return { t: "error", error: e };
                }
                return again.state === "COMMITTED" ? undefined : { t: "error", error: new Error(again.reason ?? "The module did not take it.") };
              },
              readBack: async () => {
                // A module that took the write and then held something that is neither the old nor the new value is not a lost
                // write. It is not asked again: the engine's own read right after the write showed a different block.
                const seen = (engineJournal?.forTxn(first.txn) ?? []).filter((r) => r.ev === "observed").map((r) => r.sha256 as string);
                if (seen.length >= 2 && seen[1] !== seen[0]) return "other";
                const cur = hex(await d.reader.readDataByIdentifier(address, did));
                return cur === backupHex ? "unchanged" : cur === intendedHex ? "applied" : "other";
              },
              vehicleOk: async () => {
                try {
                  d.guard?.();
                  await cc.inflight.run();
                  return true;
                } catch {
                  return false;
                }
              },
              putBackCapsOk: () => {
                const st = armed?.status();
                return !!st && st.state === "armed" && st.remainingMs > 10_000;
              },
              sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
              // A tripped breaker or a spent error budget ends the second try. The saved copy going back is not held up by this.
              stopped: () => {
                const op = currentOperation();
                return op?.breaker.open ? "read-only" : op?.budget.spent ? "abort" : undefined;
              },
              note: (line) => {
                currentOperation()?.note("unknown", line, "noted");
                void Promise.resolve(d.log?.append(jobId, "write_retry", { note: line })).catch(() => {});
              },
              now: () => Date.now(),
            },
            { idempotent: true, maxAttempts: 2 },
          );
          if (thrown !== undefined) {
            if (thrown instanceof LabRefusal) throw new AlreadyRolledBack(plainRefusal(thrown));
            throw thrown;
          }
          if (again && res.attempts >= 2) out = again;
          void res;
        }
        if (out.state !== "COMMITTED") throw new AlreadyRolledBack(out.reason ? plainNrc(`The module did not take it (${out.reason}). Your saved copy was put back and checked.`) : "Nothing was written.");
        // What this window last wrote, as read back. A later put-back is only allowed while the module still holds it.
        wroteHex = hex(await d.reader.readDataByIdentifier(address, did));
        mine.add(wroteHex);
        return canaryOnly ? "Wrote back its own value. Nothing changed." : "Written";
      },
      async undo() {
        // Compare and restore: we still hold the car, and the module still holds a value we wrote.
        d.lock?.assertHeld();
        const cur = hex(await d.reader.readDataByIdentifier(address, did));
        if (!mine.has(cur) && !tornBetween(cur, backupHex, intendedHex)) throw new ChangedByOther();
        if (!engine) throw new ChangedByOther();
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
        const want = canaryOnly ? proposal.from : proposal.to;
        if (cur.raw !== want.raw) throw new VerifyMismatch(`The module reports ${labelOf(f, cur.raw)}, not ${want.label}.`);
        return labelOf(f, cur.raw);
      },
    },
    {
      id: "report",
      label: "Record the change",
      kind: "report",
      async run() {
        const to = canaryOnly ? proposal.from : proposal.to;
        const meta = await d.vault.save("coding-change", canaryOnly ? `${f.name}: canary only, nothing changed` : `${f.name}: ${proposal.from.label} to ${proposal.to.label}`, d.vin, { feature: f.id, from: proposal.from, to, by: name, backupSha256: backup.sha256, address, did, wroteHex, ...(canaryOnly ? { canaryOnly: true } : {}) });
        done = { from: proposal.from.label, to: to.label, backupId: proposal.backupId, changeId: meta.id };
        return "Recorded";
      },
    },
  ];
  let job: JobReport;
  try {
    job = await runner.run({ id: jobId, title: `Write: ${f.name}`, steps }, { ...(d.log ? { log: d.log } : {}), ...(d.guard ? { guard: d.guard } : {}), ...(d.signal ? { signal: d.signal } : {}), ...(opts.onStep ? { onStep: opts.onStep } : {}) });
  } finally {
    // The job is over, whatever happened: the armed link stops existing.
    armed?.end();
  }
  job.checklist = cc.jc.sink.reports;
  return { job, ...(done ? { done } : {}) };
}

/** A saved copy only goes back onto the car it was made on. Both the number the vault stored and the one inside the copy must be this car's. */
export function otherCarProblem(d: Pick<CodingDeps, "vin">, backup: Pick<Backup, "vin">, storedVin?: string | null): string | undefined {
  const same = d.vin !== "" && backup.vin === d.vin && (storedVin === undefined || storedVin === d.vin);
  return same ? undefined : "This saved copy was made on a different car (or the car's number is not known), so it will not be used here. Nothing was sent.";
}

const sameCarStep = (d: Pick<CodingDeps, "vin">, backup: Pick<Backup, "vin">): Step => ({
  id: "same-car",
  label: "Saved copy belongs to this car",
  kind: "check",
  async run() {
    const bad = otherCarProblem(d, backup);
    if (bad) throw new CheckFailed(bad);
    return "Same car";
  },
});

/** What a saved copy's own change record says the module should hold now, or why that cannot be known. */
export async function expectedHolding(d: CodingDeps, f: ProFeature, backup: Backup): Promise<{ hex: string; undoneAlready: boolean } | { problem: string }> {
  const did = optionOf(f).block.did;
  const backupHex = (backup.dids.find((x) => x.did === did)?.hex ?? "").toLowerCase();
  let newest: { seq: number; payload: Record<string, unknown> } | undefined;
  for (const m of await d.vault.list()) {
    if (m.kind !== "coding-change" || !m.ok) continue;
    const e = await d.vault.load(m.id);
    const p = e.payload as Record<string, unknown> | null;
    if (p && p.backupSha256 === backup.sha256 && (!newest || e.seq > newest.seq)) newest = { seq: e.seq, payload: p };
  }
  if (!newest) return { problem: "There is no record that this saved copy was used for a change, so we cannot tell whether the module still holds what that change wrote. Nothing was sent." };
  const p = newest.payload;
  // An undo record means the module was put back to the saved copy.
  if (p.restoredTo !== undefined) return { hex: backupHex, undoneAlready: true };
  if (typeof p.wroteHex === "string" && p.wroteHex !== "") return { hex: p.wroteHex.toLowerCase(), undoneAlready: false };
  // A record from an older version does not say what was written. Work it out again from the value it recorded. Sends nothing.
  const to = (p.to as { raw?: unknown } | undefined)?.raw;
  if (typeof to !== "number") return { problem: "The record of that change is from an older version and does not say what it wrote, so we cannot check the module. Nothing was sent." };
  try {
    // The same arithmetic the plan uses: the saved copy with the value written in and the checksum recalculated. Sends nothing.
    const opt = optionOf(f);
    const rule = opt.integrity?.checksum;
    if (!rule || backupHex === "") throw new Error("no rule");
    const after = Uint8Array.from(backupHex.match(/../g)!.map((h) => parseInt(h, 16)));
    writeField(after, opt.field, to);
    applyChecksum(rule, after);
    return { hex: [...after].map((b) => b.toString(16).padStart(2, "0")).join(""), undoneAlready: false };
  } catch {
    return { problem: "The record of that change is from an older version and does not say what it wrote, so we cannot check the module. Nothing was sent." };
  }
}

/** Puts a saved copy back, then reads it back and compares. Only while the module still holds what that copy's change wrote. */
export async function undoCoding(d: CodingDeps, runner: JobRunner, featureId: string, backup: Backup, opts: Pick<RunOptions, "onStep"> & { holds?: string } = {}): Promise<{ job: JobReport; restored?: string }> {
  const f = featureFor(featureId);
  const address = f.module.address;
  let spec: GrantSpec | undefined;
  let armed: ArmedLink | undefined;
  let engine: LabEngine | undefined;
  let restored: string | undefined;
  const did = optionOf(f).block.did;
  const want = backup.dids.find((x) => x.did === did)?.hex ?? "";
  const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  let holds = "";
  /** Compare and restore, same as a rollback: the car is ours, and the module holds exactly what that change left. */
  const mustHold = async (): Promise<void> => {
    d.lock?.assertHeld();
    const cur = hex(await d.reader.readDataByIdentifier(address, did));
    if (cur === want.toLowerCase()) throw new CheckFailed("The module already holds this saved copy, so there is nothing to put back. Nothing was sent.");
    if (cur !== holds) throw new CheckFailed("This saved copy cannot be put back now. The module holds a value that change did not write, so something has changed it since. Putting the copy back could undo someone else's work. Nothing was sent.");
  };
  const jobId = crypto.randomUUID();
  const cc = codingChecks(d, f, optionOf(f).default_raw ?? 0, jobId, `Undo: ${f.name}`, true);
  const steps: Step[] = [
    sameCarStep(d, backup),
    ...commonChecks(d, f),
    cc.pre,
    {
      id: "compare",
      label: "Module still holds what that change wrote",
      kind: "check",
      async run() {
        // The assisted job knows what it wrote: the block it read back and matched to its own intended value a moment ago.
        // Without that, the change record in the vault says what the module should hold.
        const e = opts.holds !== undefined ? { hex: opts.holds.toLowerCase(), undoneAlready: false } : await expectedHolding(d, f, backup);
        if ("problem" in e) throw new CheckFailed(e.problem);
        holds = e.hex;
        await mustHold();
        return "Matches the record";
      },
    },
    {
      id: "rehearse",
      label: "Rehearse the put-back on a copy, nothing sent to the car",
      kind: "check",
      async run() {
        // The copy starts from what the module holds now, then the saved copy is put back onto it.
        const saved = savedBlocks(backup);
        spec = restoreSpec(changeSpec(address, saved, saved, securityOf(d)));
        const r = await rehearse({ pack: packFor(f), backup, target: address, changes: [], current: new Map([[did, fromHex(holds)]]), spec, config: labConfig(d, address), ...(d.now ? { now: d.now } : {}), ...(d.twinTweak ? { tweak: d.twinTweak } : {}) });
        if (!r.ok) throw new CheckFailed(`The rehearsal on a copy did not match, so nothing was sent to the car. ${r.problems[0] ?? ""}`.trim());
        return `Matched, ${r.frames} frames on the copy`;
      },
    },
    cc.inflight,
    {
      id: "arm",
      label: "Arm the put-back, the saved copy only",
      kind: "check",
      async run() {
        if (!spec) throw new CheckFailed("No permission was prepared, so writing stays off.");
        armed = d.armer.restore(spec);
        engine = engineFor(d, address, packFor(f), armed).engine;
        return `Armed for ${Math.round(armed.status().remainingMs / 1000)} seconds`;
      },
    },
    {
      id: "restore",
      label: "Put the saved copy back",
      kind: "write",
      async run() {
        // Checked again right before the write: the lists above take time, and a window or tool may have changed the module meanwhile.
        await mustHold();
        if (!engine) throw new CheckFailed("Writing was not armed, so nothing was sent.");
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
        if (hex(cur.block) !== want.toLowerCase()) throw new VerifyMismatch("The module does not match the saved copy.");
        restored = labelOf(f, cur.raw);
        return restored;
      },
    },
    {
      id: "report",
      label: "Record the undo",
      kind: "report",
      async run() {
        await d.vault.save("coding-change", `${f.name}: undone, back to ${restored}`, d.vin, { feature: f.id, restoredTo: restored, backupSha256: backup.sha256, address, did, wroteHex: want.toLowerCase() });
        return "Recorded";
      },
    },
  ];
  // Once the saved copy is on its way back, Cancel is ignored: stopping half way would leave the module in between.
  let job: JobReport;
  try {
    job = await runner.run({ id: jobId, title: `Undo: ${f.name}`, steps }, { ...(d.log ? { log: d.log } : {}), ...(d.guard ? { guard: d.guard } : {}), ...(d.signal ? { signal: d.signal } : {}), finishOnceWriting: true, ...(opts.onStep ? { onStep: opts.onStep } : {}) });
  } finally {
    armed?.end();
  }
  job.checklist = cc.jc.sink.reports;
  return { job, ...(restored ? { restored } : {}) };
}

/**
 * Finishes any write that did not finish before a crash, from the saved copies. It writes, so the same
 * gate applies. Each module gets its own armed link that can only put its saved copy back.
 */
export async function recoverCoding(d: CodingDeps): Promise<{ txn: string; state: string }[]> {
  const first = featuresFor(d.adapter)[0];
  if (!first) return [];
  const journal = new Journal(d.journalPath, d.now);
  const open = journal.openTxns();
  if (open.length === 0) return [];
  assertWritesEnabled(d.adapter, d.mode);
  const metas = (await d.vault.list()).filter((m) => m.kind === "coding-backup" && m.ok);
  const backups = await Promise.all(metas.map(async (m) => (await d.vault.load(m.id)).payload as Backup));
  // An open write belongs to the car it started on. On any other car it stays open and nothing is sent.
  for (const txn of open) {
    const sha = journal.forTxn(txn).find((r) => r.ev === "txn_open")?.backup_sha256;
    const b = backups.find((x) => x.sha256 === sha);
    const bad = b ? otherCarProblem(d, b) : undefined;
    if (bad) throw new Error(`An unfinished write is still open for a different car. ${bad}`);
  }
  const out: { txn: string; state: string }[] = [];
  const modules = [...new Set(open.map((t) => journal.forTxn(t).find((r) => r.ev === "txn_open")?.module).filter((m): m is number => typeof m === "number"))];
  for (const module of modules) {
    // Each module is a fresh start: Real car mode and the F-series answer are asked again, so a switch-off between two modules stops here.
    assertWritesEnabled(d.adapter, d.mode);
    d.guard?.();
    d.lock?.assertHeld();
    const wanted = new Set(open.filter((t) => journal.forTxn(t).find((r) => r.ev === "txn_open")?.module === module).map((t) => journal.forTxn(t).find((r) => r.ev === "txn_open")?.backup_sha256));
    const mine = backups.filter((b) => wanted.has(b.sha256));
    // If two saved copies disagree on a block, the ceiling refuses the put-back that does not match the one kept here, and recovery stops with the journal open.
    const saved = new Map<number, Bytes>();
    for (const b of mine) for (const [did, bytes] of savedBlocks(b)) saved.set(did, bytes);
    if (saved.size === 0) continue;
    const armed = d.armer.restore(restoreSpec(changeSpec(module, saved, saved, securityOf(d))));
    try {
      const { engine } = engineFor({ ...d, adapter: d.adapter }, module, packFor(first), armed);
      out.push(...(await engine.recover(backups, (m) => m === module)));
    } finally {
      armed.end();
    }
  }
  return out;
}

/** One write whose put-back was stopped on purpose. It stays open and blocks every later write. */
export interface StoppedWrite {
  txn: string;
  address: number;
  /** Fingerprint of the saved copy the stopped put-back was using. */
  backupSha256: string;
  /** The engine's own words for why it stopped. */
  reason: string;
  at: string;
}

/** Every open write whose put-back stopped. Reads the journal only. */
export function stoppedWrites(journalPath: string): StoppedWrite[] {
  const j = new Journal(journalPath);
  const out: StoppedWrite[] = [];
  for (const txn of j.openTxns()) {
    const recs = j.forTxn(txn);
    const stop = [...recs].reverse().find((r) => r.ev === "rollback_stopped");
    if (!stop) continue;
    const open = recs.find((r) => r.ev === "txn_open");
    out.push({ txn, address: typeof open?.module === "number" ? open.module : 0, backupSha256: typeof open?.backup_sha256 === "string" ? open.backup_sha256 : "", reason: typeof stop.reason === "string" ? stop.reason : "", at: stop.t });
  }
  return out;
}

/**
 * A put-back that was stopped on purpose (the lock was lost, or something else had changed the module)
 * stays open and blocks every later write. This is the owner's way out: after checking the car by hand
 * and saying so, those stopped writes are closed as "left as found". Nothing is sent. Other open writes
 * are not touched. Returns the writes it closed.
 */
export function leaveStoppedWrites(journalPath: string, by: string, only?: (w: StoppedWrite) => boolean, copyMissing: ReadonlySet<string> = new Set()): StoppedWrite[] {
  const j = new Journal(journalPath);
  const closed: StoppedWrite[] = [];
  for (const w of stoppedWrites(journalPath)) {
    if (only && !only(w)) continue;
    j.append(w.txn, "terminal", { state: "ABANDONED", by, reason: "left as found by the owner after a stopped put-back", confirmed: true, copy_missing: copyMissing.has(w.txn) });
    closed.push(w);
  }
  return closed;
}

/** Is a write's own put-back running right now? It started and has not ended, stopped or failed. Reads the journal only. */
export function rollingBack(journalPath: string): boolean {
  const j = new Journal(journalPath);
  return j.openTxns().some((txn) => {
    const recs = j.forTxn(txn);
    const start = recs.map((r) => r.ev).lastIndexOf("rollback_start");
    return start >= 0 && !recs.slice(start + 1).some((r) => r.ev === "rollback_verified" || r.ev === "rollback_failed" || r.ev === "rollback_stopped");
  });
}

export function openWrites(journalPath: string): number {
  return new Journal(journalPath).openTxns().length;
}
