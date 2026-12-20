import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DiagClient, ENET_FULL_RANGE, EnetLink, SimTransport, readField, scanModules, scanPlan } from "../../../core/src/index.ts";
import type { Backup, DiagTransport } from "../../../core/src/index.ts";
import type { StepRecord } from "../../../core/src/pro/index.ts";
import { loadModules } from "../../../core/src/vehicles.ts";
import {
  ADAPTATIONS, BackupMirror, CAR_FEM_ADDRESS, CarLock, GuardedLink, GuardedReadLink, LIMITS, LockBusy, SAFE_MODE_TEXT, SafeLink, arm, armClear, armRestore, CONFIDENCE_WORDS, F_SERIES_ACK, NOT_F_SERIES_MESSAGE, JobRunner, PRO_ADAPTERS, PRO_CAR_VIN, PRO_ENGINE, REAL_CAR_ACK, SIM_MODULES, STAGE_MESSAGE, Vault,
  featureNeedsAck, featuresFor, nameOf, packFor, planClear, protectionOf, proCar, readChecks, readModuleFaults, runClear,
} from "../../../core/src/pro/index.ts";
import type { ArmOptions, ArmedLink, ArmedStatus, ClearArmer, ClearPlan, ClearScope, GrantSpec, JobEnv, JobLog, LeaseStorage, LockView, ProAdapter, ProCar, WriteMode } from "../../../core/src/pro/index.ts";
import type { SimEcu } from "../../../core/src/index.ts";
import { Journal } from "../../../lab/src/index.ts";
import { applyCoding, leaveStoppedWrites, openWrites, planCoding, plainRefusal, recoverCoding, rollingBack, stoppedWrites, undoCoding } from "./coding.ts";
import type { Armer, CodingDeps, CodingProposal } from "./coding.ts";
import { uptime } from "node:os";
import { DiskLeaseStorage, DiskStorage, pidAlive } from "./disk.ts";
import { IpcRejected } from "./contract.ts";
import type { Reason, SimArgs } from "./contract.ts";

const loadRows = () => loadModules();

/** What a car-grade session talks to before it is connected: every request fails, nothing is ever sent. */
const NOT_CONNECTED: DiagTransport = {
  name: "not connected",
  open: async () => {},
  close: async () => {},
  request: async () => {
    throw new IpcRejected("Not connected to a car. Connect first.");
  },
};

/** What the running job is doing, in words the screen can use. Only "putting-back" cannot be stopped. */
export type JobPhase = "checking" | "writing" | "written" | "putting-back";
export type JobKind = "review" | "write" | "undo" | "clear" | "recover";
export interface RunningJob {
  kind: JobKind;
  phase: JobPhase;
  /** Cancel was pressed and is waiting for the next step boundary. */
  cancelling: boolean;
  /** False while the saved copy is going back: stopping half way would leave the module in between. */
  canCancel: boolean;
  /** Plain words about what stopping now means. Empty before anything has been sent. The screen asks the owner first when this is not empty. */
  cancelWarning: string;
}
export interface CancelReply {
  ok: true;
  /** True when the job will stop at its next step. False when nothing is running or it cannot be stopped now. */
  stopping: boolean;
  message: string;
}

/**
 * Where the app stands on writing, in words the screen can show. Green: read-only safe mode, which is
 * the default and the state between jobs. Yellow: armed for one job, with the time left. Red: stopped.
 */
export interface SafeModeView {
  state: "safe" | "armed" | "stopped";
  label: string;
  line: string;
  /** Time left to write, in ms, at the moment of this reply. Zero unless armed. */
  remainingMs: number;
  /** What the armed link may do. Null unless armed or stopped by a disarm. */
  scope: "change" | "restore" | "clear" | null;
  /** Stop does something right now: writing is armed and the saved copy is not already going back. */
  canStop: boolean;
}
export interface DisarmReply {
  ok: true;
  /** True when writing was armed and is now off. */
  disarmed: boolean;
  stopping: boolean;
  message: string;
}

/** Opens the real adapter. Tests pass their own. Never reconnects by itself in the middle of a job. */
export type OpenCar = (host: string, port?: number) => DiagTransport;
const defaultOpenCar: OpenCar = (host, port) => new EnetLink({ host, ...(port === undefined ? {} : { port }) });

/**
 * One Pro session. It starts on the simulated car. Connecting to a real car over ENET reads the
 * car's number and finds its modules, and always starts with Real car mode off. Nothing is written
 * to a real car until the owner switches Real car mode on for this connection.
 */
export class ProSession {
  readonly dir: string;
  adapter: ProAdapter;
  readonly pc: ProCar;
  readonly vault: Vault;
  /** Check results. A vault of its own, so the backup list stays only backups. */
  readonly checklists: Vault;
  /** A second copy of every saved copy, in a folder of its own outside the vault. */
  readonly mirror: BackupMirror;
  private readonly mirrorLabel: string;
  readonly runner = new JobRunner();
  private link: DiagTransport;
  private readonly simLink: SimTransport;
  private carLink: DiagTransport | undefined;
  private carVin = "";
  private carModules: number[] = [];
  private realCar = false;
  private fSeriesConfirmed = false;
  private readonly openCar: OpenCar;
  private readonly rows = loadRows();
  private readonly plans = new Map<string, ClearPlan>();
  private readonly proposals = new Map<string, { proposal: CodingProposal; backup: Backup }>();
  private readonly journalPath: string;
  private readonly jobLog: JobLog;
  private readonly now: () => Date;
  /** Random per session. Names this window in the car's lock. */
  readonly sessionId = crypto.randomUUID();
  private readonly leases: LeaseStorage;
  private readonly lockSetup: { pid: number; pidAlive: (pid: number) => boolean; boot: number; now: () => number; ttlMs?: number };
  private locks = new Map<string, CarLock>();
  /** Cancels the running job. Read live by the runner between steps. */
  private abort: AbortController | undefined;
  /** What the running job is doing. Fed by the job's own journal lines, so it cannot drift from what the runner does. */
  private current: { kind: JobKind; phase: JobPhase; cancelling: boolean; inWrite: boolean } | undefined;
  /** The lock the running job holds. Read live by the step guard. */
  private active: CarLock | undefined;
  /** The one armed link, while a job may write. Everything else holds the read-only link. */
  private armedLink: ArmedLink | undefined;
  /** Why writing last went off by a disarm. Shown red until the next job or connection. */
  private lastStop: { cause: string; plain: string } | undefined;
  private readonly armOverrides: Partial<ArmOptions>;
  private readonly twinTweak: ((ecu: SimEcu) => void) | undefined;
  /** Saved copies in the vault that verified, by fingerprint. Refreshed by `statusFresh` and `leaveStopped`. */
  private copiesKnown: ReadonlySet<string> | undefined;
  /** The assisted job watches each step of the jobs it starts. Watching only: it cannot change a job. */
  private watchers: { step?: (phase: "review" | "write" | "undo", rec: StepRecord) => void; engine?: (ev: string) => void } = {};
  /** An assisted job is going on. Nothing else may change the car, the connection or the switches until it is over. */
  private assistHold = false;
  /** Set for the one synchronous moment in which the assisted job itself calls in. */
  private assistCall = false;

  constructor(dir: string, opts: { adapter?: ProAdapter; now?: () => Date; openCar?: OpenCar; leases?: LeaseStorage; pid?: number; pidAlive?: (pid: number) => boolean; boot?: number; lockNow?: () => number; lockTtlMs?: number; arm?: Partial<ArmOptions>; twinTweak?: (ecu: SimEcu) => void; mirrorDir?: string } = {}) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.dir = dir;
    this.now = opts.now ?? (() => new Date());
    this.armOverrides = opts.arm ?? {};
    this.twinTweak = opts.twinTweak;
    this.adapter = opts.adapter ?? (PRO_ADAPTERS[0] as ProAdapter);
    this.openCar = opts.openCar ?? defaultOpenCar;
    this.pc = proCar();
    this.simLink = new SimTransport(this.pc.car);
    this.link = this.adapter.grade === "car" ? NOT_CONNECTED : this.simLink;
    this.vault = new Vault(new DiskStorage(join(dir, "vault")), this.now);
    this.checklists = new Vault(new DiskStorage(join(dir, "vault", "checklists")), this.now);
    this.mirrorLabel = opts.mirrorDir ?? join(dir, "backup-copies");
    this.mirror = new BackupMirror(new DiskStorage(this.mirrorLabel), this.now);
    this.leases = opts.leases ?? new DiskLeaseStorage(join(dir, "vault"), opts.lockNow);
    this.lockSetup = { pid: opts.pid ?? process.pid, boot: opts.boot ?? Math.round(Date.now() - uptime() * 1000), pidAlive: opts.pidAlive ?? pidAlive, now: opts.lockNow ?? Date.now, ...(opts.lockTtlMs === undefined ? {} : { ttlMs: opts.lockTtlMs }) };
    this.journalPath = join(dir, "write-journal.ndjson");
    const jobs = new Journal(join(dir, "jobs.ndjson"), this.now);
    this.jobLog = {
      append: (job, event, data) => {
        this.track(event, data);
        void jobs.append(job, event, data);
      },
    };
  }

  private get isCar(): boolean {
    return this.adapter.grade === "car";
  }
  /** Read live at every check, so switching Real car mode off mid-job is seen by the next step. */
  private get mode(): WriteMode {
    const s = this;
    return {
      get realCar() {
        return s.realCar;
      },
      get fSeries() {
        return s.fSeriesOk();
      },
    };
  }
  /** The owner said F-series and the body module answered the scan. */
  private fSeriesOk(): boolean {
    return this.fSeriesConfirmed && this.carModules.includes(CAR_FEM_ADDRESS);
  }
  /** Stops a real-car job before its next step if the owner switched off or the car is no longer confirmed. */
  private readonly guard = (): void => {
    this.active?.assertHeld();
    if (!this.isCar) return;
    if (!this.realCar) throw new IpcRejected(STAGE_MESSAGE);
    if (!this.fSeriesOk()) throw new IpcRejected(NOT_F_SERIES_MESSAGE);
  };
  /** Before a real-car write job: the body module must still answer now, not just at connect time. */
  private async requireFem(): Promise<void> {
    if (!this.isCar || !this.realCar) return;
    this.guard();
    const m = await readModuleFaults(this.reader, CAR_FEM_ADDRESS);
    if (!m.answered) throw new IpcRejected("The body module (FEM) did not answer, so this may not be an F-series car. Nothing was written.");
  }
  /** The lock for the car this session is connected to. The same car through another adapter is the same file. */
  private carLock(): CarLock {
    const key = `${this.vin}|${this.adapter.id}`;
    let l = this.locks.get(key);
    if (!l) {
      l = new CarLock({ storage: this.leases, car: this.vin, adapter: this.adapter.label, session: this.sessionId, ...this.lockSetup, log: (event, data) => void this.jobLog.append("car-lock", event, data) });
      this.locks.set(key, l);
    }
    return l;
  }
  /** Takes the car's lock for the whole job and gives it back on every way out. Another window holding it turns this one away. */
  private async withLease<T>(fn: () => Promise<T>): Promise<T> {
    // One write-capable operation at a time in this window. The car's lock lets the same window in twice,
    // so without this a second call (recovery, an undo) could end the first one's armed link half way.
    if (this.active || this.current) throw new IpcRejected("A job is running. Wait for it to finish.");
    const lock = this.carLock();
    try {
      lock.acquire();
    } catch (e) {
      if (e instanceof LockBusy) throw new IpcRejected(e.message);
      throw e;
    }
    lock.startHeartbeat();
    const prev = this.active;
    this.active = lock;
    try {
      return await fn();
    } finally {
      // The job is over: the armed link stops existing, so nothing can write until the next job arms again.
      this.armedLink?.end();
      this.active = prev;
      lock.release();
    }
  }
  /** Moves the running job's phase when the runner journals a step. Nothing else changes it. */
  private track(event: string, data?: Record<string, unknown>): void {
    const c = this.current;
    if (!c) return;
    if (event === "step_start" && data?.kind === "write") {
      c.inWrite = true;
      c.phase = c.kind === "undo" ? "putting-back" : "writing";
    } else if (event === "step_ok" && c.inWrite) {
      c.inWrite = false;
      if (c.kind !== "undo") c.phase = "written";
    } else if (event === "undo_start") c.phase = "putting-back";
  }

  /** Put-backs that were stopped on purpose, with the module named for the screen. Reads the journal only. */
  private stoppedView(): { id: string; address: number; module: string; reason: string; at: string; copyMissing: boolean }[] {
    return stoppedWrites(this.journalPath).map((w) => ({ id: w.txn, address: w.address, module: nameOf(w.address, this.rows, this.sims), reason: w.reason, at: w.at, copyMissing: this.copiesKnown !== undefined && !this.copiesKnown.has(w.backupSha256) }));
  }

  /** Every saved copy that verified, for this car and for any car. */
  private async savedCopies(): Promise<{ mine: Set<string>; known: Set<string> }> {
    const mine = new Set<string>();
    const known = new Set<string>();
    for (const m of await this.vault.list()) {
      if (m.kind !== "coding-backup" || !m.ok) continue;
      const e = await this.vault.load(m.id);
      const sha = (e.payload as Backup).sha256;
      known.add(sha);
      if (e.vin === null || e.vin === this.vin) mine.add(sha);
    }
    this.copiesKnown = known;
    return { mine, known };
  }

  /** The status, after looking in the vault for the saved copies of any stopped put-back. */
  async statusFresh() {
    if (stoppedWrites(this.journalPath).length > 0) await this.savedCopies();
    return this.status();
  }

  /** The write step puts the saved copy back by itself when the module stores a wrong value. That is a put-back too. */
  private syncPhase(): void {
    const c = this.current;
    if (c && c.phase === "writing" && rollingBack(this.journalPath)) c.phase = "putting-back";
  }

  /** The running job as the screen sees it, or null. */
  private jobView(): RunningJob | null {
    this.syncPhase();
    const c = this.current;
    if (!c) return null;
    const canCancel = c.phase !== "putting-back";
    const cancelWarning =
      c.phase === "checking" || c.phase === "putting-back"
        ? ""
        : c.kind === "clear"
          ? "Codes already cleared stay cleared. A clear cannot be put back. Stopping only skips the modules that are left."
          : "A change is being written or has been written. Stopping now puts the saved copy back, so your change will be undone.";
    return { kind: c.kind, phase: c.phase, cancelling: c.cancelling, canCancel, cancelWarning };
  }

  /**
   * Owner pressed Cancel. Honoured between steps. Before the first write nothing changes. After it, the
   * saved copy is put back. A clear cannot be put back. While the saved copy is going back it cannot be
   * stopped, and the reply says so instead of pretending.
   */
  cancel(): CancelReply {
    this.syncPhase();
    const c = this.current;
    if (!c) return { ok: true, stopping: false, message: "Nothing is running." };
    if (c.phase === "putting-back") return { ok: true, stopping: false, message: "The saved copy is going back. That cannot be stopped half way, so it will finish and be checked first." };
    if (c.cancelling) return { ok: true, stopping: true, message: "Already stopping." };
    c.cancelling = true;
    // Writing goes off at once, in the middle of the write step too. The saved copy can still go back.
    this.armedLink?.disarm("cancelled");
    this.abort?.abort();
    const message =
      c.phase === "checking"
        ? "Stopping at the next step. Nothing has been sent to the car yet."
        : c.kind === "clear"
          ? "Stopping after the module being cleared now. Codes already cleared stay cleared."
          : "Stopping after the step in progress. The saved copy will be put back and checked.";
    return { ok: true, stopping: true, message };
  }
  /** Runs one job with a fresh Cancel switch. */
  private async cancellable<T>(kind: JobKind, fn: () => Promise<T>): Promise<T> {
    const prev = this.abort;
    const prevCurrent = this.current;
    this.abort = new AbortController();
    this.current = { kind, phase: "checking", cancelling: false, inWrite: false };
    try {
      return await fn();
    } finally {
      this.abort = prev;
      this.current = prevCurrent;
    }
  }

  /* ------------------------------------------------------------------ safe mode and arming */

  /** Something about the car or the connection is no longer what the job was armed for. A reason in words, or undefined. */
  private driftReason(inner: DiagTransport, epoch: number | undefined): string | undefined {
    if (this.link !== inner || (this.wired && this.wired.epoch !== epoch)) return "The connection to the car changed.";
    try {
      this.active?.assertHeld();
    } catch {
      return "This window no longer holds the car's lock.";
    }
    if (this.isCar) {
      if (!this.realCar) return "Real car mode was switched off.";
      if (!this.fSeriesOk()) return "The car is no longer confirmed as an F-series.";
      const c = this.carLink;
      if (c instanceof EnetLink && c.state !== "ready" && c.state !== "degraded") return "The adapter link dropped.";
    }
    return undefined;
  }

  /** Makes the one armed link. Nothing else in the app can make one. */
  private makeArmed(spec: GrantSpec, scope: "change" | "restore" | "clear"): ArmedLink {
    // Only one at a time: a second arming ends the first.
    this.armedLink?.end();
    this.lastStop = undefined;
    const inner = this.link;
    const epoch = this.wired?.epoch;
    const enet = this.carLink instanceof EnetLink ? this.carLink : undefined;
    const o: ArmOptions = {
      sleep: this.sleep,
      // A simulated car needs no settling time and no keep-alive. A real one gets both.
      ...(this.isCar ? {} : { gapMs: 0, keepAliveMs: false as const }),
      drift: () => this.driftReason(inner, epoch),
      // The simulator session must be on a made-up car, judged by what the link is and never by a name.
      ...(this.isCar ? {} : { kind: "simulator" as const }),
      // The battery is watched through the engine computer for as long as writing is armed.
      volts: { target: PRO_ENGINE, minVolts: LIMITS.minVolts, sagVolts: LIMITS.sagVolts },
      ...(enet ? { health: () => enet.stats.strayReplies + enet.stats.lateReplies } : {}),
      onChange: (st) => this.armedChanged(st),
      log: (event, data) => void this.jobLog.append("safe-mode", event, data),
      ...this.armOverrides,
    };
    const link = scope === "change" ? arm(this.wire, spec, o) : scope === "clear" ? armClear(this.wire, spec, o) : armRestore(this.wire, spec, o);
    this.armedLink = link;
    return link;
  }

  private readonly clearArmer: ClearArmer = { clear: (spec) => this.makeArmed(spec, "clear") };

  private readonly armer: Armer = {
    change: (spec) => this.makeArmed(spec, "change"),
    restore: (spec) => this.makeArmed(spec, "restore"),
  };

  private armedChanged(st: ArmedStatus): void {
    if (st.state === "disarmed" && st.cause && st.plain) this.lastStop = { cause: st.cause, plain: st.plain };
  }

  /** Writing off, now, whatever the job is doing. The saved copy can still be put back, and that cannot be stopped half way. */
  disarm(): DisarmReply {
    const a = this.armedLink;
    if (!a?.armed) return { ok: true, disarmed: false, stopping: false, message: "Nothing is armed. The app is in read-only safe mode." };
    this.syncPhase();
    if (this.current?.phase === "putting-back") return { ok: true, disarmed: false, stopping: false, message: "The saved copy is going back. That cannot be stopped half way, so it will finish and be checked first." };
    a.disarm("owner");
    const c = this.cancel();
    return { ok: true, disarmed: true, stopping: c.stopping, message: c.stopping ? `Writing is off. ${c.message}` : "Writing is off." };
  }

  /** Green, yellow or red, with the words for it. Read on every status. */
  private safeModeView(): SafeModeView {
    const a = this.armedLink?.status();
    this.syncPhase();
    const putBack = this.current?.phase === "putting-back";
    if (a?.state === "armed") return { state: "armed", label: SAFE_MODE_TEXT.armed, line: SAFE_MODE_TEXT.armedLine, remainingMs: a.remainingMs, scope: a.scope, canStop: !putBack };
    const held = stoppedWrites(this.journalPath).length > 0;
    const stop = a?.state === "disarmed" ? { plain: a.plain ?? "" } : this.lastStop;
    if (stop) return { state: "stopped", label: SAFE_MODE_TEXT.stopped, line: stop.plain, remainingMs: 0, scope: a?.scope ?? null, canStop: false };
    if (held) return { state: "stopped", label: SAFE_MODE_TEXT.stopped, line: "A put-back was stopped on purpose. Nothing can be written until it is closed.", remainingMs: 0, scope: null, canStop: false };
    return { state: "safe", label: SAFE_MODE_TEXT.safe, line: SAFE_MODE_TEXT.safeLine, remainingMs: 0, scope: null, canStop: false };
  }

  /** Plain state of the car's lock, for read-only screens. Never takes it. */
  lockView(): LockView {
    if (this.isCar && this.vin === "") return { state: "free", message: "" };
    return this.carLock().view();
  }
  /** App quit or window close: let go of every car. */
  close(): void {
    this.armedLink?.disarm("owner");
    this.armedLink?.end();
    for (const l of this.locks.values()) l.releaseAll();
    this.active = undefined;
  }
  private get vin(): string {
    return this.isCar ? this.carVin : PRO_CAR_VIN;
  }
  private get sims(): ReadonlySet<number> {
    return this.isCar ? new Set() : SIM_MODULES;
  }
  private get addresses(): number[] {
    if (this.isCar) return [...this.carModules];
    return [...this.pc.car.ecus.keys()].filter((a) => a !== 0x7e0).sort((a, b) => a - b);
  }
  /** The link as the checks and jobs see it: replies are matched to requests, reads may be asked again within limits, writes never are. */
  private wired: { inner: DiagTransport; g: GuardedLink; epoch: number } | undefined;
  private epoch = 0;
  private get wire(): GuardedLink {
    if (!this.wired || this.wired.inner !== this.link) this.wired = { inner: this.link, g: new GuardedLink(this.link, { sleep: this.sleep }), epoch: ++this.epoch };
    return this.wired.g;
  }
  /** A simulated car needs no settling time, so waits cost nothing there. */
  private readonly sleep = (ms: number): Promise<void> => (this.isCar ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
  private get env(): JobEnv {
    return {
      link: new GuardedReadLink(this.wire),
      wall: () => this.now().getTime(),
      sleep: this.sleep,
      // Names the adapter, the car and this very connection. A swap or a reconnect mid-job changes it.
      fingerprint: () => {
        void this.wire;
        return `${this.adapter.id}|${this.vin}|${this.wired?.epoch ?? 0}`;
      },
      vault: this.checklists,
    };
  }
  /** The read-only link: the only one reads, scans, checks and plans ever hold. */
  private get safe(): SafeLink {
    return new SafeLink(this.wire);
  }
  private get reader(): DiagClient {
    return new DiagClient(this.safe);
  }
  private clearDeps() {
    return {
      adapter: this.adapter,
      mode: this.mode,
      guard: this.guard,
      adaptations: this.isCar ? [] : ADAPTATIONS,
      simModules: this.sims,
      reader: this.reader,
      signal: this.abort?.signal,
      armer: this.clearArmer,
      mirror: this.mirror,
      checklistVault: this.checklists,
      env: this.env,
      vault: this.vault,
      vin: this.vin,
      rows: this.rows,
      addresses: this.addresses,
      engine: PRO_ENGINE,
      log: this.jobLog,
      now: this.now,
    };
  }
  /** The assisted job starts or ends. While it holds, the Coding page, a reconnect or a clear cannot slip a step in between its stages. */
  holdForAssist(on: boolean): void {
    this.assistHold = on;
  }
  /** Runs one call as the assisted job's own. The check at the top of each guarded method sees the flag in the same breath. */
  asAssist<T>(fn: () => T): T {
    this.assistCall = true;
    try {
      return fn();
    } finally {
      this.assistCall = false;
    }
  }
  /** Turns away a call from anywhere but the assisted job while that job holds the car. */
  private notHeldByAssist(): void {
    const mine = this.assistCall;
    this.assistCall = false;
    if (this.assistHold && !mine) throw new IpcRejected("An assisted job is running. Stop it or wait for it to finish first.");
  }
  /** Which car this window is talking to, without the connection's count. Changes on a reconnect to another car or another adapter. */
  get carKey(): string {
    return `${this.adapter.id}|${this.vin}`;
  }
  /** A line in the job journal from the assisted job. */
  note(event: string, data?: Record<string, unknown>): void {
    void this.jobLog.append("assist", event, data);
  }
  /** Lets the assisted job see each step and each engine journal line of the jobs it starts. Pass nothing to stop watching. */
  watch(w: ProSession["watchers"] = {}): void {
    this.watchers = w;
  }
  private codingDeps(ack = false): CodingDeps {
    return { ...(this.watchers.engine ? { onEngine: this.watchers.engine } : {}), adapter: this.adapter, mode: this.mode, guard: this.guard, ack, engine: PRO_ENGINE, simModules: this.sims, reader: this.reader, safeLink: this.safe, armer: this.armer, mirror: this.mirror, ...(this.twinTweak ? { twinTweak: this.twinTweak } : {}), vault: this.vault, checklistVault: this.checklists, env: this.env, addresses: this.addresses, vin: this.vin, rows: this.rows, journalPath: this.journalPath, ...(this.abort ? { signal: this.abort.signal } : {}), ...(this.active ? { lock: this.active } : {}), log: this.jobLog, now: this.now };
  }

  status() {
    const isCar = this.isCar;
    return {
      stage: isCar ? "car" : "simulator",
      adapter: this.adapter,
      adapters: PRO_ADAPTERS,
      connected: isCar ? this.carLink !== undefined : true,
      vin: isCar ? this.carVin : "",
      realCarMode: this.realCar,
      realCarAck: REAL_CAR_ACK,
      fSeriesAck: F_SERIES_ACK,
      fSeriesConfirmed: this.fSeriesConfirmed,
      bodyModuleFound: this.isCar && this.carModules.includes(CAR_FEM_ADDRESS),
      writesEnabled: !isCar || this.realCar,
      stageMessage: STAGE_MESSAGE,
      unfinishedWrites: openWrites(this.journalPath),
      stoppedWrites: this.stoppedView(),
      job: this.jobView(),
      safeMode: this.safeModeView(),
      busy: this.runner.isBusy,
      carLock: this.lockView(),
      sim: { ...this.pc.state },
    };
  }

  /** Picks the simulator or a real car. Either way Real car mode goes back to off and open reviews are dropped. */
  async connect(adapter: "sim" | "enet", host?: string, port?: number) {
    this.notHeldByAssist();
    if (this.runner.isBusy || this.current || this.active) throw new IpcRejected("A job is running. Wait for it to finish.");
    this.realCar = false;
    this.fSeriesConfirmed = false;
    this.plans.clear();
    this.proposals.clear();
    this.armedLink?.end();
    this.armedLink = undefined;
    this.lastStop = undefined;
    await this.dropCar();
    if (adapter === "sim") {
      this.adapter = PRO_ADAPTERS.find((a) => a.id === "sim") as ProAdapter;
      this.link = this.simLink;
      return this.status();
    }
    if (host === undefined) throw new IpcRejected("connect: an ENET address is needed");
    const raw = this.openCar(host, port);
    try {
      await raw.open();
      const link = raw instanceof EnetLink ? raw.noReconnect() : raw;
      const reader = new DiagClient(new SafeLink(link));
      const vin = await reader.readVinUds(PRO_ENGINE).catch(() => "");
      if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) throw new IpcRejected("Connected, but the engine computer did not give the car's number. Is the ignition on?");
      const found = await scanModules(reader, scanPlan("enet", { range: ENET_FULL_RANGE }).addresses);
      this.carLink = raw;
      this.link = link;
      this.carVin = vin;
      this.carModules = found.alive;
      this.adapter = PRO_ADAPTERS.find((a) => a.id === "enet") as ProAdapter;
    } catch (e) {
      await raw.close().catch(() => undefined);
      throw e;
    }
    return this.status();
  }

  private async dropCar(): Promise<void> {
    const c = this.carLink;
    this.carLink = undefined;
    this.carVin = "";
    this.carModules = [];
    this.link = this.isCar ? NOT_CONNECTED : this.simLink;
    if (c) await c.close().catch(() => undefined);
  }

  /**
   * The owner switch. Turning it on needs a connected real car and an explicit yes. Turning it off is
   * always allowed. It is per connection: a new connection starts off.
   */
  setRealCar(on: boolean, fSeries = false) {
    if (on) {
      this.notHeldByAssist();
      if (!this.isCar || !this.carLink) throw new IpcRejected("Real car mode needs a real car. Connect over ENET first.");
      if (this.runner.isBusy || this.current || this.active) throw new IpcRejected("A job is running. Wait for it to finish.");
      if (fSeries !== true) throw new IpcRejected("Real car mode only works on F-series BMWs (F30, F10, ...). Tick that this car is one first.");
      if (!this.carModules.includes(CAR_FEM_ADDRESS)) throw new IpcRejected("The body module (FEM) did not answer the scan, so this may not be an F-series car. Real car mode stays off.");
      this.fSeriesConfirmed = true;
    } else {
      this.fSeriesConfirmed = false;
      // Switching off takes writing off at once, not at the next frame. A put-back that is under way still finishes.
      if (this.armedLink?.armed) this.armedLink.disarm("owner", "Real car mode was switched off, so writing was switched off.");
    }
    this.realCar = on;
    return this.status();
  }

  async checks() {
    return readChecks(this.reader, PRO_ENGINE);
  }

  async vehicle() {
    const c = this.reader;
    const modules = [];
    for (const a of this.addresses) {
      const m = await readModuleFaults(c, a);
      const p = protectionOf(a, this.rows, this.sims);
      const hex = "0x" + a.toString(16).toUpperCase().padStart(2, "0");
      const row = this.rows.find((r) => r.address.toLowerCase() === hex.toLowerCase() && r.families.includes("F"));
      modules.push({
        address: a,
        hex,
        name: nameOf(a, this.rows, this.sims),
        function: this.sims.has(a) ? "Lights. A made-up module for practice." : (row?.function ?? "Not in our module list"),
        answered: m.answered,
        faultCount: m.faults.length,
        activeCount: m.faults.filter((f) => f.active).length,
        permanentCount: m.faults.filter((f) => f.permanent).length,
        protected: p.protected,
        ...(p.reason ? { reason: p.reason } : {}),
      });
    }
    const battery = (await this.checks()).find((t) => t.id === "battery");
    return { vin: this.vin, model: this.isCar ? "BMW, real car" : "BMW F30 (simulated)", adapter: this.adapter, modules, battery: battery?.detail ?? "" };
  }

  async faults(target: number) {
    const m = await readModuleFaults(this.reader, target);
    const p = protectionOf(target, this.rows, this.sims);
    return { ...m, name: nameOf(target, this.rows, this.sims), protected: p.protected, ...(p.reason ? { reason: p.reason } : {}) };
  }

  async clearPlan(scope: ClearScope) {
    if (scope.kind === "module" && !this.addresses.includes(scope.address)) throw new IpcRejected("clear-plan: no such module on this car");
    const plan = await planClear(this.clearDeps(), scope);
    this.plans.set(plan.id, plan);
    return plan;
  }

  async clearRun(planId: string, reason: Reason) {
    this.notHeldByAssist();
    const plan = this.plans.get(planId);
    if (!plan) throw new IpcRejected("clear-run: review the plan first");
    return this.withLease(() => this.cancellable("clear", async () => {
      this.plans.delete(planId);
      await this.requireFem();
      return runClear(this.clearDeps(), this.runner, plan, { reason });
    }));
  }

  async codingList() {
    const out = [];
    for (const f of featuresFor(this.adapter)) {
      const opt = packFor(f).coding.find((o) => o.id === f.optionId);
      let current: { raw: number; label: string } | { error: string };
      try {
        const block = await this.reader.readDataByIdentifier(f.module.address, opt?.block.did ?? 0);
        const raw = opt ? readField(block, opt.field) : 0;
        current = { raw, label: opt?.values?.find((v) => v.raw === raw)?.label ?? `Value ${raw}` };
      } catch {
        current = { error: this.isCar ? "The module did not give this block. The layout may be wrong for this car." : "The module did not answer." };
      }
      out.push({ ...f, values: opt?.values ?? [], warnings: opt?.warnings ?? [], current, needsAck: featureNeedsAck(f), confidenceWord: CONFIDENCE_WORDS[f.confidence].word, confidenceLine: CONFIDENCE_WORDS[f.confidence].line });
    }
    return out;
  }

  async codingPlan(feature: string, value: number, ack = false) {
    this.notHeldByAssist();
    await this.requireFem();
    const w = this.watchers.step;
    const r = await this.cancellable("review", () => planCoding(this.codingDeps(ack), this.runner, feature, value, w ? { onStep: (rec) => w("review", rec) } : {}));
    if (r.proposal && r.backup) this.proposals.set(r.proposal.id, { proposal: r.proposal, backup: r.backup });
    return { job: r.job, proposal: r.proposal };
  }

  async codingApply(proposalId: string, name: string, ack = false, canaryOnly = false) {
    this.notHeldByAssist();
    const p = this.proposals.get(proposalId);
    if (!p) throw new IpcRejected("coding-apply: review the change first");
    return this.withLease(() => this.cancellable("write", async () => {
      this.proposals.delete(proposalId);
      await this.requireFem();
      const w = this.watchers.step;
      return applyCoding(this.codingDeps(ack), this.runner, p.proposal, p.backup, name, { ...(w ? { onStep: (rec: StepRecord) => w("write", rec) } : {}), ...(canaryOnly ? { canaryOnly: true } : {}) });
    }));
  }

  async codingUndo(backupId: string, feature: string, ack = false, holds?: string) {
    this.notHeldByAssist();
    const entry = await this.vault.load(backupId);
    if (entry.kind !== "coding-backup") throw new IpcRejected("coding-undo: that is not a coding backup");
    return this.withLease(() => this.cancellable("undo", async () => {
      await this.requireFem();
      const w = this.watchers.step;
      return undoCoding(this.codingDeps(ack), this.runner, feature, entry.payload as Backup, { ...(w ? { onStep: (rec: StepRecord) => w("undo", rec) } : {}), ...(holds !== undefined ? { holds } : {}) });
    }));
  }

  /** The whole block a feature changes, as the module holds it now, in hex. Read only. */
  async readBlock(featureId: string): Promise<string> {
    const f = featuresFor(this.adapter).find((x) => x.id === featureId);
    const opt = f ? packFor(f).coding.find((o) => o.id === f.optionId) : undefined;
    if (!f || !opt) throw new IpcRejected("No such feature for this adapter.");
    const b = await this.reader.readDataByIdentifier(f.module.address, opt.block.did);
    return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  }

  /** Where the second copy of the saved copies is kept, in words the owner can use. */
  get extraCopyFolder(): string {
    return this.mirrorLabel;
  }

  vaultList() {
    return this.vault.list();
  }

  /** Every saved check result, newest last. Never mixed into the backup list. */
  checklistList() {
    return this.checklists.list();
  }

  async checklistLoad(id: string) {
    return (await this.checklists.load(id)).payload;
  }

  /**
   * The owner's way out of a stopped put-back. It sends nothing to the car. Two answers are always
   * needed: `confirm` (close it) and `understood` (the module may hold a value this app did not write,
   * and the owner checked the car). When the saved copy of a stopped write is not in the vault, a third,
   * separate answer is needed as well: `copyMissingUnderstood`. Without it nothing is closed, because
   * that is the case where the owner has the least to go on. On a real car it also switches Real car
   * mode off, so the next write has to pass the F-series answer, the body module answer and every
   * checklist again from the start.
   */
  async leaveStopped(c: { confirm: true; understood: true; copyMissingUnderstood?: boolean }): Promise<{ left: number; skipped: number; realCarModeOff: boolean; copyMissing: number; message: string }> {
    this.notHeldByAssist();
    if (c.confirm !== true || c.understood !== true) throw new IpcRejected("leave-stopped: needs an explicit yes");
    if (this.runner.isBusy || this.current) throw new IpcRejected("A job is running. Wait for it to finish.");
    if (this.isCar && !this.carLink) throw new IpcRejected("Connect to the car first. Closing a stopped put-back is done on the car it belongs to.");
    return this.withLease(async () => {
      // A stopped put-back belongs to one car. Its saved copy says which. One for another car is left alone here.
      const { mine, known } = await this.savedCopies();
      const toClose = stoppedWrites(this.journalPath).filter((w) => !known.has(w.backupSha256) || mine.has(w.backupSha256));
      const missing = toClose.filter((w) => !known.has(w.backupSha256));
      if (missing.length > 0 && c.copyMissingUnderstood !== true) {
        const names = [...new Set(missing.map((w) => nameOf(w.address, this.rows, this.sims)))].join(", ");
        this.jobLog.append("stopped-put-back", "close_refused_copy_missing", { session: this.sessionId, car: this.vin, writes: missing.map((w) => ({ txn: w.txn, module: w.address })), sent_to_car: 0 });
        throw new IpcRejected(`The saved copy for ${names} is not in the vault. Closing this means nothing can put the module back, and the module may hold a value this app did not write. Check the car with a proper tool first, then confirm that on its own. Nothing was closed.`);
      }
      const ids = new Set(toClose.map((w) => w.txn));
      const closed = leaveStoppedWrites(this.journalPath, this.sessionId, (w) => ids.has(w.txn), new Set(missing.map((w) => w.txn)));
      const skipped = stoppedWrites(this.journalPath).length;
      const wasOn = this.isCar && this.realCar;
      if (this.isCar) {
        this.realCar = false;
        this.fSeriesConfirmed = false;
      }
      this.lastStop = undefined;
      this.jobLog.append("stopped-put-back", "closed_by_owner", { session: this.sessionId, car: this.vin, adapter: this.adapter.id, writes: closed.map((w) => ({ txn: w.txn, module: w.address, reason: w.reason })), copy_missing: missing.length > 0, copy_missing_txns: missing.map((w) => w.txn), still_stopped: skipped, real_car_mode_was_on: wasOn, sent_to_car: 0 });
      const message = closed.length === 0
        ? "There was no stopped put-back for this car to close."
        : `Closed ${closed.length === 1 ? "one stopped put-back" : `${closed.length} stopped put-backs`}. Nothing was sent to the car.${missing.length > 0 ? ` ${missing.length === 1 ? "Its saved copy was" : `The saved copies for ${missing.length} of them were`} not in the vault.` : ""}${skipped > 0 ? ` ${skipped} stopped for another car ${skipped === 1 ? "was" : "were"} left open.` : ""}${this.isCar ? " Real car mode is now off. Switch it on again to write: every check runs again from the start." : ""}`;
      return { left: closed.length, skipped, realCarModeOff: wasOn, copyMissing: missing.length, message };
    });
  }

  async recover() {
    this.notHeldByAssist();
    try {
      // Nothing unfinished means nothing to write, so no lock is needed.
      if (openWrites(this.journalPath) === 0) return [];
      return await this.withLease(async () => {
        await this.requireFem();
        // Recovery puts saved copies back. It has no Cancel: stopping half way would leave the module in between.
        const prev = this.current;
        this.current = { kind: "recover", phase: "putting-back", cancelling: false, inWrite: false };
        try {
          return await recoverCoding(this.codingDeps(true));
        } finally {
          this.current = prev;
        }
      });
    } catch (e) {
      throw new IpcRejected(plainRefusal(e));
    }
  }

  sim(a: SimArgs) {
    if (this.isCar) throw new IpcRejected("The simulator controls do nothing to a real car.");
    if (a.battery !== undefined) this.pc.state.volts = a.battery;
    if (a.ignition !== undefined) this.pc.setIgnition(a.ignition);
    if (a.engine !== undefined) this.pc.state.rpm = a.engine ? 780 : 0;
    if (a.fault === "corrupt-next-write") this.pc.car.ecus.get(0x6b)!.faults.corruptNextWrites = 1;
    if (a.fault === "none") delete this.pc.car.ecus.get(0x6b)!.faults.corruptNextWrites;
    return this.status();
  }
}

export { ADAPTATIONS };
