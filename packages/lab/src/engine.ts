import { DiagClient, NegativeResponse, TimeoutError, expectPositive, fromHex, hashDids, toHex, verifyBackupHash } from "../../core/src/index.ts";
import type { Backup, Bytes, DiagTransport, Pack } from "../../core/src/index.ts";
import type { ArmedLink } from "../../core/src/pro/index.ts";
import { CHANGED_BY_OTHER, HardStop, LabRefusal, RecoveryRequired, RestoreStopped, RollbackFailed } from "./errors.ts";
import type { Gate } from "./errors.ts";
import type { Journal } from "./journal.ts";
import { buildPlan, consentProblem, DEFAULT_CONFIG, identityProblem, PUT_BACK_RUNS_MAX, readVolts } from "./plan.ts";
import type { ChangeRequest, Consent, DiffPreview, LabConfig, Plan } from "./plan.ts";
import { WriteTransport } from "./write-transport.ts";

export type TxnState = "COMMITTED" | "ROLLED_BACK" | "ABORTED";

export interface Outcome {
  txn: string;
  state: TxnState;
  /** Why the write was undone, when it was. */
  reason?: string;
  preview: DiffPreview;
}

const same = (a: Bytes, b: Bytes): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** A put-back may go ahead on a value this write left. */
interface Allowed {
  hashes: Set<string>;
  before?: Bytes;
  after?: Bytes;
}
/** A write that stopped half way leaves each byte as it was before or as it was meant to be. Nothing else counts. */
const torn = (cur: Bytes, a?: Bytes, b?: Bytes): boolean => a !== undefined && b !== undefined && cur.length === a.length && a.length === b.length && cur.every((x, i) => x === a[i] || x === b[i]);
const didHash = (did: number, b: Bytes): Promise<string> => hashDids([{ did, len: b.length, hex: toHex(b, "") }]);

export interface EngineOptions {
  /** The only way in: an armed link for this one job. A plain or read-only link cannot be given here. */
  transport: ArmedLink;
  pack: Pack;
  journal: Journal;
  config?: Partial<LabConfig>;
  now?: () => Date;
  /**
   * Called before any put-back write. It throws if this session may no longer change the module (it lost
   * the car's lock). The put-back then stops with nothing written.
   */
  holdCheck?: () => void;
}

export interface PlannerOptions {
  /** A read-only link. The planner never writes, so it is never given anything else. */
  link: DiagTransport;
  pack: Pack;
  journal: Journal;
  config?: Partial<LabConfig>;
  now?: () => Date;
}

/** Preflight and diff preview with no way to write: it holds a read-only link and nothing else. */
export class LabPlanner {
  private readonly link: DiagTransport;
  private readonly client: DiagClient;
  private readonly pack: Pack;
  private readonly journal: Journal;
  private readonly cfg: LabConfig;
  private readonly now: () => Date;

  constructor(o: PlannerOptions) {
    this.link = o.link;
    this.client = new DiagClient(o.link);
    this.pack = o.pack;
    this.journal = o.journal;
    this.cfg = { ...DEFAULT_CONFIG, ...o.config };
    this.now = o.now ?? (() => new Date());
  }

  async plan(req: ChangeRequest): Promise<Plan> {
    const open = this.journal.openTxns();
    if (open.length) throw new RecoveryRequired(open);
    return buildPlan({ client: this.client, transport: this.link, pack: this.pack, cfg: this.cfg, now: this.now }, req);
  }
}

/**
 * The guarded write engine (failsafe spec sections 6 and 7), simulator only for now. Order of play:
 * recovery check, preflight, diff, consent, journal intent, 0x2E, read back, automatic rollback.
 */
export class LabEngine {
  private readonly wt: WriteTransport;
  private readonly client: DiagClient;
  private readonly pack: Pack;
  private readonly journal: Journal;
  private readonly cfg: LabConfig;
  private readonly now: () => Date;
  private readonly holdCheck: (() => void) | undefined;

  constructor(o: EngineOptions) {
    this.holdCheck = o.holdCheck;
    this.wt = WriteTransport.open(o.transport);
    this.client = new DiagClient(this.wt);
    this.pack = o.pack;
    this.journal = o.journal;
    this.cfg = { ...DEFAULT_CONFIG, ...o.config };
    this.now = o.now ?? (() => new Date());
  }

  private requireRecovered(): void {
    const open = this.journal.openTxns();
    if (open.length) throw new RecoveryRequired(open);
  }

  /** Preflight and diff preview. Sends reads only. */
  async plan(req: ChangeRequest): Promise<Plan> {
    this.requireRecovered();
    return buildPlan({ client: this.client, transport: this.wt, pack: this.pack, cfg: this.cfg, now: this.now }, req);
  }

  /** Plan, check consent, write, verify. Undoes itself on any mismatch, error or disconnect. */
  async apply(req: ChangeRequest, consent: Consent | undefined, opts: { canaryOnly?: boolean } = {}): Promise<Outcome> {
    let plan: Plan;
    try {
      plan = await this.plan(req);
      const bad = consentProblem(consent, plan.preview);
      if (bad) throw new LabRefusal([{ name: "consent", ok: false, detail: bad }]);
      // The bytes about to be sent must hash to what the user agreed to.
      const sent = await hashDids(
        req.backup.dids.map((d) => {
          const b = plan.intended.get(d.did);
          return b ? { did: d.did, len: b.length, hex: toHex(b, "") } : d;
        }),
      );
      if (sent !== (consent as Consent).intendedSha256) throw new LabRefusal([{ name: "consent", ok: false, detail: "bytes to send do not match the consent" }]);
    } catch (e) {
      if (e instanceof LabRefusal) this.noteRefusal(e);
      throw e;
    }

    const target = req.target;
    const dids = [...plan.intended.keys()].sort((a, b) => a - b);
    const txn = crypto.randomUUID();
    const hashes = async (m: Map<number, Bytes>) => Promise.all(dids.map(async (did) => ({ did, sha256: await didHash(did, m.get(did) as Bytes) })));
    // Journal first. If this throws, nothing has been sent to the module.
    this.journal.append(txn, "txn_open", {
      module: target,
      backup_sha256: req.backup.sha256,
      intended_sha256: plan.preview.intendedSha256,
      original: await hashes(plan.original),
      intended: await hashes(plan.intended),
      intended_hex: dids.map((did) => ({ did, hex: toHex(plan.intended.get(did) as Bytes, "") })),
      changes: plan.preview.changes.map((c) => ({ id: c.id, from: c.beforeRaw, to: c.afterRaw })),
      consent_by: (consent as Consent).grantedBy,
    });

    const written: number[] = [];
    let fault: string | undefined;
    // Values this write may legitimately leave on the module: before, after, and whatever we read back.
    const allowed = new Map<number, Allowed>();
    for (const did of dids) allowed.set(did, { hashes: new Set([await didHash(did, plan.original.get(did) as Bytes), await didHash(did, plan.intended.get(did) as Bytes)]), before: plan.original.get(did) as Bytes, after: plan.intended.get(did) as Bytes });
    try {
      await this.unlock(target);
      for (const did of dids) {
        const volts = await readVolts(this.wt, this.cfg.voltsTarget ?? target);
        if (volts < this.cfg.minVolts) throw new Error(`battery voltage fell to ${volts.toFixed(1)} V`);
        this.holdCheck?.(); // nothing goes out once the car's lock is gone
        written.push(did); // counted before the send: a lost reply must still be undone
        // Canary: first write back the bytes the module already holds. If the module refuses or alters even that, we
        // learn it before any real change goes out.
        await this.writeBlock(txn, target, did, plan.original.get(did) as Bytes, "canary");
        const canary = await this.client.readDataByIdentifier(target, did);
        const canaryHash = await didHash(did, canary);
        allowed.get(did)?.hashes.add(canaryHash);
        this.journal.append(txn, "observed", { did, sha256: canaryHash });
        if (!same(canary, plan.original.get(did) as Bytes)) throw new Error(`canary: block ${"0x" + did.toString(16)} changed when the bytes it already held were written back`);
        this.journal.append(txn, "canary_ok", { did });
        // A canary-only run proves the module takes a write and keeps its value. The change itself is never sent.
        if (opts.canaryOnly) continue;
        this.holdCheck?.(); // the lock is checked again between the two writes
        await this.writeBlock(txn, target, did, plan.intended.get(did) as Bytes, "write");
        const back = await this.client.readDataByIdentifier(target, did);
        const seen = await didHash(did, back);
        allowed.get(did)?.hashes.add(seen);
        this.journal.append(txn, "observed", { did, sha256: seen });
        if (!same(back, plan.intended.get(did) as Bytes)) throw new Error(`read-back of ${"0x" + did.toString(16)} differs from what was written`);
      }
      const after = await this.stateOf(target, req.backup);
      if (after !== (opts.canaryOnly ? req.backup.sha256 : plan.preview.intendedSha256)) throw new Error("final read-back does not match the agreed state");
    } catch (e) {
      if (e instanceof HardStop) throw e;
      fault = msg(e);
    }

    if (fault === undefined) {
      this.journal.append(txn, "terminal", { state: "COMMITTED", after_sha256: opts.canaryOnly ? req.backup.sha256 : plan.preview.intendedSha256, ...(opts.canaryOnly ? { canary_only: true } : {}) });
      await this.endSession(target);
      return { txn, state: "COMMITTED", preview: plan.preview };
    }

    this.journal.append(txn, "fault", { reason: fault });
    const restores = await this.rollback(txn, target, req.backup, [...written].reverse(), allowed);
    const state: TxnState = restores > 0 ? "ROLLED_BACK" : "ABORTED";
    this.journal.append(txn, "terminal", { state, reason: fault, after_sha256: req.backup.sha256 });
    await this.endSession(target);
    return { txn, state, reason: fault, preview: plan.preview };
  }

  /**
   * Put a verified backup back on the module ("restore my coding"). Needs no consent: the user already
   * accepted the risk when the backup was made. Same gates as a write, same journal, same second verify.
   */
  async restore(backup: Backup, target: number): Promise<{ txn: string; state: TxnState }> {
    this.requireRecovered();
    const gates: Gate[] = [];
    const gate = (name: string, ok: boolean, detail: string) => gates.push({ name, ok, detail: ok ? "ok" : detail });
    gate("module allowed", this.cfg.allowedModules.includes(target) && backup.module_addr === target, "module is not allowed, or the backup is for another module");
    const hashOk = backup.verified === true && Array.isArray(backup.dids) && backup.dids.length > 0 && (await verifyBackupHash(backup).catch(() => false));
    gate("verified backup", hashOk, "no verified backup with a matching hash");
    if (gates.some((g) => !g.ok)) throw new LabRefusal(gates);
    try {
      const p = await identityProblem(this.client, target, backup);
      gate("identity matches backup", p === undefined, p ?? "");
      const volts = await readVolts(this.wt, this.cfg.voltsTarget ?? target);
      gate("battery voltage", volts >= this.cfg.minVolts, `${volts.toFixed(1)} V is below the ${this.cfg.minVolts} V minimum`);
    } catch (e) {
      if (e instanceof HardStop) throw e;
      gate("module readable", false, msg(e));
    }
    if (gates.some((g) => !g.ok)) throw new LabRefusal(gates);

    const txn = crypto.randomUUID();
    const state = await Promise.all(backup.dids.map(async (d) => ({ did: d.did, sha256: await didHash(d.did, fromHex(d.hex)) })));
    this.journal.append(txn, "txn_open", { kind: "restore", module: target, backup_sha256: backup.sha256, original: state, intended: state });
    const restores = await this.rollback(txn, target, backup, backup.dids.map((d) => d.did).reverse());
    const result: TxnState = restores > 0 ? "ROLLED_BACK" : "ABORTED";
    this.journal.append(txn, "terminal", { state: result, kind: "restore", after_sha256: backup.sha256 });
    await this.endSession(target);
    return { txn, state: result };
  }

  /**
   * Finish every unfinished write found in the journal. Always reads before it writes: the module is
   * either still the original (nothing to do), already the agreed state (committed), or restored.
   * `backups` must include the backup each unfinished write used.
   */
  async recover(backups: Backup[], only?: (module: number) => boolean): Promise<{ txn: string; state: TxnState }[]> {
    const done: { txn: string; state: TxnState }[] = [];
    for (const txn of this.journal.openTxns()) {
      const open = this.journal.forTxn(txn).find((r) => r.ev === "txn_open");
      // An armed link covers one module. A write to another module needs its own link.
      if (only && typeof open?.module === "number" && !only(open.module)) continue;
      const backup = backups.find((b) => b.sha256 === open?.backup_sha256);
      if (!open || !backup) throw new LabRefusal([{ name: "recovery", ok: false, detail: `the backup for ${txn} was not supplied` }]);
      const target = open.module as number;
      // Recovery writes too. It may only touch a module this engine is allowed to write.
      if (!this.cfg.allowedModules.includes(target)) throw new LabRefusal([{ name: "recovery module", ok: false, detail: `the unfinished write is for module 0x${target.toString(16)}, which this session may not write` }]);
      const bad = await identityProblem(this.client, target, backup);
      if (bad) throw new LabRefusal([{ name: "recovery identity", ok: false, detail: bad }]);
      const original = open.original as { did: number; sha256: string }[];
      const intended = open.intended as { did: number; sha256: string }[];
      this.journal.append(txn, "recovery_start", {});
      const live = await Promise.all(original.map(async (o) => didHash(o.did, await this.client.readDataByIdentifier(target, o.did))));
      let state: TxnState;
      if (live.every((h, i) => h === original[i]?.sha256)) state = "ABORTED";
      else if (live.every((h, i) => h === intended[i]?.sha256)) state = "COMMITTED";
      else {
        // Only put back a value this write left: before, after, or what it read back. Anything else is someone else's.
        const allowed = new Map<number, Allowed>();
        const wantHex = (open.intended_hex ?? []) as { did: number; hex: string }[];
        for (const o of original) {
          const after = wantHex.find((x) => x.did === o.did);
          const before = backup.dids.find((x) => x.did === o.did);
          allowed.set(o.did, { hashes: new Set([o.sha256, ...intended.filter((x) => x.did === o.did).map((x) => x.sha256)]), ...(before && after ? { before: fromHex(before.hex), after: fromHex(after.hex) } : {}) });
        }
        for (const r of this.journal.forTxn(txn)) if (r.ev === "observed") allowed.get(r.did as number)?.hashes.add(r.sha256 as string);
        const restores = await this.rollback(txn, target, backup, original.map((o) => o.did).reverse(), allowed);
        state = restores > 0 ? "ROLLED_BACK" : "ABORTED";
      }
      this.journal.append(txn, "terminal", { state, recovered: true });
      await this.endSession(target);
      done.push({ txn, state });
    }
    return done;
  }

  private noteRefusal(e: LabRefusal): void {
    try {
      this.journal.append(crypto.randomUUID(), "refused", { gates: e.gates.filter((g) => !g.ok).map((g) => g.name) });
    } catch {
      // A broken journal must not hide the refusal itself.
    }
  }

  /**
   * Extended session, then security access if the module asks for it. One key attempt, never retried.
   * What may be sent is the armed link's call, not the engine's: a real car is armed without security
   * access, so no seed is asked for and no key ever leaves. A module that needs an unlock then refuses
   * the write itself, and the job stops with nothing changed.
   */
  private async unlock(target: number): Promise<void> {
    expectPositive(0x10, await this.wt.request(target, Uint8Array.of(0x10, 0x03)));
    const security = this.wt.armed.security;
    if (security === "none") return;
    const r = await this.wt.request(target, Uint8Array.of(0x27, 0x01));
    if (r.length === 3 && r[0] === 0x7f && r[2] === 0x11) return; // module has no security access
    const seed = expectPositive(0x27, r).subarray(1);
    if (seed.every((b) => b === 0)) return; // already unlocked
    if (security !== "sim-key") throw new Error("the module wants an unlock, and this app does not send unlock keys to a real car");
    const key = this.cfg.keyProvider?.(seed);
    if (!key) throw new Error("the module wants an unlock and no key provider is configured");
    expectPositive(0x27, await this.wt.request(target, Uint8Array.of(0x27, 0x02, ...key)));
  }

  private async endSession(target: number): Promise<void> {
    try {
      await this.wt.request(target, Uint8Array.of(0x10, 0x01));
    } catch (e) {
      if (e instanceof HardStop) throw e;
    }
  }

  /** One 0x2E with a journal record before and after. A lost reply is not an error: the read-back decides. */
  private async writeBlock(txn: string, target: number, did: number, bytes: Bytes, purpose: "write" | "restore" | "canary"): Promise<void> {
    this.journal.append(txn, "intent", { purpose, did, len: bytes.length, sha256: await didHash(did, bytes) });
    let outcome = "positive";
    let failure: unknown;
    try {
      const body = expectPositive(0x2e, await this.wt.writeDid(target, did, bytes));
      if (body.length < 2 || ((body[0] as number) << 8 | (body[1] as number)) !== did) throw new Error("write reply named the wrong DID");
    } catch (e) {
      if (e instanceof HardStop) throw e;
      if (e instanceof TimeoutError) outcome = "no reply";
      else {
        outcome = e instanceof NegativeResponse ? `nrc 0x${e.nrc.toString(16)}` : "error";
        failure = e;
      }
    }
    this.journal.append(txn, "result", { purpose, did, outcome });
    if (failure) throw failure;
  }

  /** Hash of the module's state across every block in the backup, read fresh. */
  private async stateOf(target: number, backup: Backup): Promise<string> {
    const recs = [];
    for (const d of backup.dids) {
      const b = await this.client.readDataByIdentifier(target, d.did);
      recs.push({ did: d.did, len: b.length, hex: toHex(b, "") });
    }
    return hashDids(recs);
  }

  private async readRetry(target: number, did: number): Promise<Bytes> {
    for (let i = 0; ; i++) {
      try {
        return await this.client.readDataByIdentifier(target, did);
      } catch (e) {
        if (!(e instanceof TimeoutError) || i >= 2) throw e;
      }
    }
  }

  /**
   * Put the backup bytes back, newest block first, then read everything again and compare with the
   * backup hash (the second verify). Returns how many blocks had to be rewritten. Throws RollbackFailed
   * and leaves the journal open if the backup cannot be restored.
   */
  private async rollback(txn: string, target: number, backup: Backup, dids: number[], allowed?: Map<number, Allowed>): Promise<number> {
    // A cap across runs, not only inside one: a put-back that keeps being started is hammering a module
    // that is not taking it. After the cap it stops, stays open and waits for the owner.
    const started = this.journal.forTxn(txn).filter((r) => r.ev === "rollback_start").length;
    if (started >= Math.min(this.cfg.putBackRuns, PUT_BACK_RUNS_MAX)) {
      const why = `The put-back has been tried ${started} times and the module still does not hold the saved copy. It is stopped so the module is left alone. Check the car with a proper tool.`;
      this.journal.append(txn, "rollback_stopped", { reason: why, cap: started });
      throw new RestoreStopped(why);
    }
    this.journal.append(txn, "rollback_start", { dids });
    let restores = 0;
    try {
      for (const did of dids) {
        const want = fromHex((backup.dids.find((d) => d.did === did) as { hex: string }).hex);
        for (let attempt = 0; ; attempt++) {
          const cur = await this.readRetry(target, did);
          if (same(cur, want)) break;
          if (attempt > 0) {
            // Whatever our own put-back left is ours too. Keep it, so a later recovery knows it.
            const seen = await didHash(did, cur);
            allowed?.get(did)?.hashes.add(seen);
            this.journal.append(txn, "observed", { did, sha256: seen });
          }
          if (attempt >= this.cfg.rollbackAttempts) throw new Error(`block 0x${did.toString(16)} would not go back after ${attempt} tries`);
          // Every put-back needs the lock, not only the first one.
          try {
            this.holdCheck?.();
          } catch (e) {
            throw new RestoreStopped(msg(e));
          }
          if (attempt === 0) {
            // Compare and restore: the module still holds what this write left.
            if (allowed) {
              const a = allowed.get(did);
              if (!a || !(a.hashes.has(await didHash(did, cur)) || torn(cur, a.before, a.after))) throw new RestoreStopped(CHANGED_BY_OTHER);
            }
          }
          await this.unlock(target);
          try {
            await this.writeBlock(txn, target, did, want, "restore");
          } catch (e) {
            if (e instanceof HardStop) throw e;
            if (!(e instanceof NegativeResponse)) throw e;
          }
          restores++;
        }
      }
      if ((await this.stateOf(target, backup)) !== backup.sha256) throw new Error("second verify: module does not match the backup hash");
    } catch (e) {
      if (e instanceof HardStop) throw e;
      if (e instanceof RestoreStopped) {
        this.journal.append(txn, "rollback_stopped", { reason: e.message });
        throw e;
      }
      this.journal.append(txn, "rollback_failed", { reason: msg(e) });
      throw new RollbackFailed(`could not restore the backup: ${msg(e)}. Run recovery before anything else is written.`);
    }
    this.journal.append(txn, "rollback_verified", { restores });
    return restores;
  }
}
