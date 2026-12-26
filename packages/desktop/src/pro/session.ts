import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DiagClient, ClearingClient, NegativeResponse, TimeoutError, ENET_EXCLUDED, ENET_FULL_RANGE, EnetLink, SimTransport, readOnlyExcept, readField, scanModules, scanPlan, verifyBackupHash } from "../../../core/src/index.ts";
import type { Backup, DiagTransport } from "../../../core/src/index.ts";
import { LAX_POLICY, PinBook, adapterKey, addressRefusal, classifyAddress, identityMismatch, makeAnomaly, pickInterface, securityStatus } from "../../../core/src/link-trust.ts";
import type { AddressPolicy, Anomaly, CarIdentity, Iface, IfacePick } from "../../../core/src/link-trust.ts";
import type { StepRecord } from "../../../core/src/pro/index.ts";
import { clearBeforeList } from "../../../core/src/pro/history-view.ts";
import { loadModules } from "../../../core/src/vehicles.ts";
import { discoverAdapters, identifyAdapter, localInterfaces } from "../../../core/src/discovery.ts";
import type { FoundAdapter } from "../../../core/src/discovery.ts";
import { GATEWAY_ERRORS } from "../../../core/src/link.ts";
import { NRC_NAMES } from "../../../core/src/uds.ts";
import { ascii, toHex } from "../../../core/src/util.ts";
import { WriteBlockedError } from "../../../core/src/transport.ts";
import { loadDtcEntries } from "../../../core/src/dtc-text.ts";
import { DEFAULT_GATEWAY, DEFAULT_PORT, DEFAULT_TESTER, TIMING_DEFAULT, classifyHost, diagFactFrom, linkTiming, readOnlyReasons } from "../../pro-ui/src/expert/link-rules.ts";
import type { DiscoverReply, LinkInfo, Profile, Timing } from "../../pro-ui/src/expert/link-rules.ts";
import type { KnownModule, ScanReply, ScanResult } from "../../pro-ui/src/expert/scan-rules.ts";
import { STANDARD_DIDS, STOP_WORDS, gapWait, probeAllowed, readAllowed } from "../../pro-ui/src/expert/did-rules.ts";
import { COMPOSE_GAP_MS, composeCheck, hexOfBytes, parseFrameText } from "../../pro-ui/src/expert/console-rules.ts";
import type { LookFrameReply } from "../../pro-ui/src/expert/console-rules.ts";
import { fieldValue } from "../../pro-ui/src/expert/coding-rules.ts";
import { checkRules, sanitise, skippedModules, skipsDid } from "../../pro-ui/src/expert/rules-rules.ts";
import type { Rule, RulesReply } from "../../pro-ui/src/expert/rules-rules.ts";
import type { BackupView, BlockView, CodingViewReply } from "../../pro-ui/src/expert/coding-rules.ts";
import type { PackDid, ProbeReply, StopReason, ValueReadReply } from "../../pro-ui/src/expert/did-rules.ts";
import { tally } from "../../pro-ui/src/expert/source-rules.ts";
import type { PackDidRow, SourcesReply } from "../../pro-ui/src/expert/source-rules.ts";
import { runLooks } from "./probe.ts";
import type { Answer } from "./probe.ts";
import {
  ADAPTATIONS, BackupMirror, CAR_FEM_ADDRESS, FEATURES, PRO_CAR_PACK, PRO_SIM_PACK, readFaultContext, CarLock, FrameLog, GuardedLink, GuardedReadLink, LIMITS, LockBusy, SAFE_MODE_TEXT, SafeLink, arm, armClear, armRestore, CONFIDENCE_WORDS, F_SERIES_ACK, NOT_F_SERIES_MESSAGE, JobRunner, PRO_ADAPTERS, PRO_CAR_VIN, PRO_ENGINE, REAL_CAR_ACK, SIM_MODULES, STAGE_MESSAGE, Vault,
  SRS_ADDRESS, applySrsCase, compareSrs, investigateSrs, isSrsSnapshot, readSrs,
  decodeFrame, featureNeedsAck, featuresFor, nameOf, packFor, planClear, protectionOf, proCar, readChecks, readModuleFaults, runClear, shapeFrame,
} from "../../../core/src/pro/index.ts";
import type { SrsHistoryItem, SrsInvestigation, SrsReply, SrsSavedMeta, SrsSnapshot } from "../../../core/src/pro/index.ts";
import type { ArmOptions, ArmedLink, ArmedStatus, ClearArmer, ClearPlan, ClearScope, GrantSpec, JobEnv, JobLog, LeaseStorage, LockView, ProAdapter, ProCar, WriteMode } from "../../../core/src/pro/index.ts";
import type { SimEcu } from "../../../core/src/index.ts";
import { Journal } from "../../../lab/src/index.ts";
import { applyCoding, leaveStoppedWrites, openWrites, otherCarProblem, planCoding, plainRefusal, recoverCoding, rollingBack, stoppedWrites, undoCoding } from "./coding.ts";
import type { Armer, CodingDeps, CodingProposal } from "./coding.ts";
import { uptime } from "node:os";
import { DiskLeaseStorage, DiskStorage, pidAlive } from "./disk.ts";
import { IpcRejected, parseProfile } from "./contract.ts";
import { checkForUpdate, cleanDownloadUrl } from "./update.ts";
import type { UpdateDeps, UpdateOpenReply, UpdateReply } from "./update.ts";
import type { Reason, SimArgs } from "./contract.ts";
import { HistoryService } from "./history-session.ts";
import { LogService } from "./logging.ts";
import { DiskLogStorage } from "./log-disk.ts";
import type { LogExportReply, LogListView, LogLiveView, LogProfilesView, LogReplayView } from "../../pro-ui/src/log-rules.ts";
import type { Reply as LogReply, SignalDef as LogSignal, StopWhy as LogStopWhy } from "../../../core/src/pro/index.ts";
import type { BlockTarget, FileDialogs } from "./history-session.ts";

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
export type OpenCar = (host: string, port?: number, opts?: { tester: number; link: ReturnType<typeof linkTiming>; localAddress?: string; policy?: AddressPolicy }) => DiagTransport;
const defaultOpenCar: OpenCar = (host, port, o) => new EnetLink({ host, ...(port === undefined ? {} : { port }), ...(o ? { tester: o.tester, ...o.link } : {}), ...(o?.policy ? { addressPolicy: o.policy } : {}), ...(o?.localAddress ? { localAddress: o.localAddress } : {}) });

/** Listening sockets this process has open. Read from the runtime, not assumed. The app opens none. */
const countListeners = (): number => process.getActiveResourcesInfo().filter((r) => r === "TCPServerWrap").length;

/** How the connection was opened, for the Link screen and for the per-connection read-only rule. Reset on every connect. */
interface Conn {
  host: string;
  port: number;
  tester: number;
  gateway: number;
  timing: Timing;
  handshake: boolean;
  readOnly: string[];
}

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
  /** Saved airbag reads, with their time. A vault of its own: it holds readings, never anything that could be put back on a car. */
  readonly srsVault: Vault;
  /** A second copy of every saved copy, in a folder of its own outside the vault. */
  readonly mirror: BackupMirror;
  /** Car history and the encrypted backup file. Local files only; reads the car through the read-only link. */
  readonly hist: HistoryService;
  /** Sensor logging: look only. It holds the car's look gate while it runs, so no job, scan or other read can start meanwhile. */
  readonly logs: LogService;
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
  /** Every frame the guarded link carries, redacted, in a hash chain. Look only. The Expert window reads it. */
  readonly frames = new FrameLog();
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
  /** How the open real car connection was made. Undefined on the simulator and when nothing is open. */
  private conn: Conn | undefined;
  /** A look-only scan of the known addresses is under way. Jobs and connects wait for it. */
  private scanning = false;
  /** A look-only read or probe of data identifiers is under way. Jobs, scans and connects wait for it. */
  private looking = false;
  /** Set by `valueStop`. Read between two identifiers. */
  private lookStop: StopReason | undefined;
  private readonly lookSleep: (ms: number) => Promise<void>;
  private readonly lookClock: () => number;
  private readonly discoverFn: (host?: string) => Promise<FoundAdapter[]>;
  private readonly profilesPath: string;
  /** The manual update check: this app's version, the public key, and (for the browser) how to open a page. Nothing here touches the car. */
  private readonly upd: { version: string; publicKey?: string; fetchText: NonNullable<UpdateDeps["fetchText"]>; openExternal?: (url: string) => Promise<void> };
  /** The download page found by the last good check. Only main knows it: the window cannot name an address to open. */
  private updateDownload: string | undefined;
  private updateRunning = false;
  /** True while connect() is opening a car. The car link only exists at the end of it, so the update check needs this to see it. */
  private connecting = false;

  /** The assisted job watches each step of the jobs it starts. Watching only: it cannot change a job. */
  private watchers: { step?: (phase: "review" | "write" | "undo", rec: StepRecord) => void; engine?: (ev: string) => void } = {};
  /** An assisted job is going on. Nothing else may change the car, the connection or the switches until it is over. */
  private assistHold = false;
  /** Set for the one synchronous moment in which the assisted job itself calls in. */
  private assistCall = false;

  /** Which adapter addresses and ports may be connected to. The shipped app turns loopback off; tests and the simulator server keep it. */
  private readonly policy: AddressPolicy;
  private readonly ifacesFn: () => readonly Iface[];
  private readonly identifyFn: (host: string, localAddress?: string) => Promise<CarIdentity | undefined>;
  private readonly listenersFn: () => number;
  private readonly pins: PinBook;
  /** Set by anything that cannot be right on the link. Writing stays off for the whole connection, until the next connect. */
  private secAnomaly: Anomaly | undefined;
  private secIdentity: "pinned" | "new" | "unannounced" | "changed" | "none" = "none";
  private secBound: string | undefined;
  private secRefused = false;

  constructor(dir: string, opts: { security?: { policy?: AddressPolicy; interfaces?: () => readonly Iface[]; identify?: (host: string, localAddress?: string) => Promise<CarIdentity | undefined>; listeners?: () => number }; adapter?: ProAdapter; now?: () => Date; openCar?: OpenCar; leases?: LeaseStorage; pid?: number; pidAlive?: (pid: number) => boolean; boot?: number; lockNow?: () => number; lockTtlMs?: number; arm?: Partial<ArmOptions>; twinTweak?: (ecu: SimEcu) => void; discover?: (host?: string) => Promise<FoundAdapter[]>; look?: { sleep?: (ms: number) => Promise<void>; clock?: () => number }; mirrorDir?: string; files?: FileDialogs; history?: { capBytes?: number; backupFreshMs?: number; archive?: { logN?: number; minLogN?: number } }; update?: { version?: string; publicKey?: string; fetchText?: UpdateDeps["fetchText"]; openExternal?: (url: string) => Promise<void> } } = {}) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.dir = dir;
    this.now = opts.now ?? (() => new Date());
    this.armOverrides = opts.arm ?? {};
    this.twinTweak = opts.twinTweak;
    this.adapter = opts.adapter ?? (PRO_ADAPTERS[0] as ProAdapter);
    this.openCar = opts.openCar ?? defaultOpenCar;
    this.discoverFn = opts.discover ?? ((host) => discoverAdapters(host ? { host } : {}));
    this.profilesPath = join(dir, "profiles.json");
    this.policy = opts.security?.policy ?? LAX_POLICY;
    this.ifacesFn = opts.security?.interfaces ?? (() => localInterfaces());
    this.identifyFn = opts.security?.identify ?? (this.policy.bindInterface ? (host, local) => identifyAdapter(host, local === undefined ? {} : { localAddress: local }) : async () => undefined);
    this.listenersFn = opts.security?.listeners ?? countListeners;
    const pinFile = join(dir, "link-pins.json");
    this.pins = new PinBook({
      read: () => (existsSync(pinFile) ? readFileSync(pinFile, "utf8") : undefined),
      save: (text) => {
        writeFileSync(`${pinFile}.tmp`, text, { mode: 0o600 });
        renameSync(`${pinFile}.tmp`, pinFile);
      },
    });
    // No way to the network unless the caller (main.ts) hands one in: tests, the simulator and the browser preview never reach it.
    const offline = async (): Promise<string> => {
      throw new Error("no network in this session");
    };
    this.upd = { version: opts.update?.version ?? "0.0.0", ...(opts.update?.publicKey === undefined ? {} : { publicKey: opts.update.publicKey }), fetchText: opts.update?.fetchText ?? offline, ...(opts.update?.openExternal ? { openExternal: opts.update.openExternal } : {}) };
    // The rate limit of the data browser. A pretend car has no wire to protect, so it waits for nothing unless a test hands in its own clock.
    this.lookSleep = opts.look?.sleep ?? ((ms) => (this.isCar ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve()));
    this.lookClock = opts.look?.clock ?? (() => performance.now());
    this.pc = proCar();
    this.simLink = new SimTransport(this.pc.car);
    this.link = this.adapter.grade === "car" ? NOT_CONNECTED : this.simLink;
    this.vault = new Vault(new DiskStorage(join(dir, "vault")), this.now);
    this.checklists = new Vault(new DiskStorage(join(dir, "vault", "checklists")), this.now);
    this.srsVault = new Vault(new DiskStorage(join(dir, "vault", "srs")), this.now);
    this.mirrorLabel = opts.mirrorDir ?? join(dir, "backup-copies");
    this.mirror = new BackupMirror(new DiskStorage(this.mirrorLabel), this.now);
    this.leases = opts.leases ?? new DiskLeaseStorage(join(dir, "vault"), opts.lockNow);
    this.lockSetup = { pid: opts.pid ?? process.pid, boot: opts.boot ?? Math.round(Date.now() - uptime() * 1000), pidAlive: opts.pidAlive ?? pidAlive, now: opts.lockNow ?? Date.now, ...(opts.lockTtlMs === undefined ? {} : { ttlMs: opts.lockTtlMs }) };
    this.journalPath = join(dir, "write-journal.ndjson");
    this.hist = new HistoryService({
      dir,
      vin: () => this.vin,
      isCar: () => this.isCar,
      reader: () => this.reader,
      addresses: () => this.addresses,
      nameOf: (a) => nameOf(a, this.rows, this.sims),
      engine: PRO_ENGINE,
      blocks: () => this.codingBlocks(),
      safety: () => {
        const sm = this.safeModeView();
        return { state: sm.state, realCarMode: this.realCar, writesEnabled: !this.isCar || this.realCar, link: sm.state === "armed" ? "armed" : "read-only", ceiling: "on" };
      },
      vault: this.vault,
      mirror: this.mirror,
      now: () => this.now(),
      appVersion: () => this.upd.version,
      files: opts.files,
      protectedDirs: () => [dir, this.mirrorLabel],
      capBytes: opts.history?.capBytes,
      freshMs: opts.history?.backupFreshMs ?? 24 * 3600 * 1000,
      archive: opts.history?.archive,
    });
    this.logs = new LogService({
      dir,
      storage: new DiskLogStorage(join(dir, "logs")),
      vin: () => this.vin,
      isCar: () => this.isCar,
      hold: () => this.logHold(),
      ask: (module, did) => this.logAsk(module, did),
      allow: (sig) => this.logAllow(sig),
      interrupt: () => this.logInterrupt(),
      record: (text, log) => this.hist.tryRecord("note", { text, log }),
      now: () => this.now(),
      // Logging waits on the real clock even for the practice car: a loop that never sleeps would starve the app.
      clock: opts.look?.clock ?? (() => performance.now()),
      sleep: opts.look?.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))),
      appVersion: () => this.upd.version,
      files: opts.files,
      protectedDirs: () => [dir, this.mirrorLabel],
    });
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
    if (this.secAnomaly) throw new IpcRejected(`Writing is off: ${this.secAnomaly.plain}`);
    if (this.conn && this.conn.readOnly.length) throw new IpcRejected(`This connection is read only: ${this.conn.readOnly.join("; ")}.`);
    if (!this.realCar) throw new IpcRejected(STAGE_MESSAGE);
    if (!this.fSeriesOk()) throw new IpcRejected(NOT_F_SERIES_MESSAGE);
  };
  /** Before a real-car write job: the body module must still answer now, not just at connect time. */
  private async requireFem(): Promise<void> {
    if (!this.isCar || !this.realCar) return;
    this.guard();
    await this.recheckCar();
    const m = await readModuleFaults(this.reader, CAR_FEM_ADDRESS);
    if (!m.answered) throw new IpcRejected("The body module (FEM) did not answer, so this may not be an F-series car. Nothing was written.");
  }
  /** The car must still be the one we connected to. A different car number mid-session means a swap or a spoof: the link is closed. */
  private async recheckCar(): Promise<void> {
    const v = await this.reader.readVinUds(PRO_ENGINE).catch(() => "");
    if (v === this.carVin) return;
    this.raise(makeAnomaly("identity-changed", "the car number read now is not the one read at connect", true));
    await this.dropCar();
    throw new IpcRejected("The car or the adapter changed while connected. The link was closed and nothing was written. Connect again.");
  }
  /** The link saw something that cannot be right. Writing goes off for this connection, the notice stays red, the log and history record it. */
  private raise(a: Anomaly): void {
    if (this.secAnomaly && !a.abort) return;
    this.secAnomaly = a;
    this.frames.note(`security: ${a.kind}: ${a.detail}`);
    this.realCar = false;
    this.fSeriesConfirmed = false;
    if (this.armedLink?.armed) this.armedLink.disarm("health", a.plain);
    void this.jobLog.append("link-security", a.kind, { detail: a.detail });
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
    if (this.scanning) throw new IpcRejected("A scan is running. Wait for it to finish.");
    if (this.looking) throw new IpcRejected("A read of data identifiers is running. Wait for it to finish, or stop it.");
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
      if (this.secAnomaly) return this.secAnomaly.plain;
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
    if (!this.wired || this.wired.inner !== this.link) this.wired = { inner: this.link, g: new GuardedLink(this.link, { sleep: this.sleep, frames: this.frames }), epoch: ++this.epoch };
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
  /**
   * Called before an assisted job starts or an answer is carried out. The job reads and writes through the same link as every
   * look, so it must not begin while a scan, a read, a probe or another job is under way here, or while another window holds the car.
   */
  assistGate(): void {
    if (this.assistHold) throw new IpcRejected("An assisted job is running. Stop it or wait for it to finish.");
    if (this.runner.isBusy || this.current || this.active) throw new IpcRejected("A job is running. Wait for it to finish.");
    if (this.scanning) throw new IpcRejected("A scan is running. Wait for it to finish.");
    if (this.looking) throw new IpcRejected("A read of data identifiers is running. Wait for it to finish, or stop it.");
    this.otherWindowGate("The assisted job");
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

  /** Frames after `since`, with the state of the hash chain. Nothing here can send. */
  logRead(since: number) {
    const v = this.frames.verify();
    const entries = this.frames.since(since).map((e) => ({ seq: e.seq, t: e.t, dir: e.dir, target: e.target, hex: e.hex, hidden: e.hidden, decode: e.decode, ms: e.ms, changes: e.changes, hash: e.hash.slice(0, 12) }));
    return {
      entries,
      last: this.frames.lastSeq,
      count: this.frames.count,
      cap: this.frames.cap,
      dropped: this.frames.dropped,
      head: this.frames.head.slice(0, 12),
      chainOk: v.ok,
      ...(v.badSeq !== undefined ? { badSeq: v.badSeq } : {}),
    };
  }

  /* ------------------------------------------------------------------ the connection screen: look only */

  /** The link as the Link screen shows it. Reads counters and the frame log. Sends nothing. */
  linkInfo(): LinkInfo {
    const locked = Boolean(this.runner.isBusy || this.current || this.active || this.scanning || this.looking);
    const answered = new Set<number>(this.addresses);
    const diag = diagFactFrom(this.frames.all().slice(-400), answered, (n) => NRC_NAMES[n] ?? "unknown");
    if (!this.isCar) return { kind: "sim", state: "sim", since: 0, host: "", port: DEFAULT_PORT, tester: DEFAULT_TESTER, gateway: DEFAULT_GATEWAY, timing: { ...TIMING_DEFAULT, backoffMs: [...TIMING_DEFAULT.backoffMs] }, handshake: true, readOnly: [], locked, stats: null, diag };
    const c = this.carLink;
    const k = this.conn;
    if (!c || !k) return { kind: "none", state: "none", since: 0, host: "", port: DEFAULT_PORT, tester: DEFAULT_TESTER, gateway: DEFAULT_GATEWAY, timing: { ...TIMING_DEFAULT, backoffMs: [...TIMING_DEFAULT.backoffMs] }, handshake: false, readOnly: [], locked, stats: null, diag: { kind: "none" } };
    const e = c instanceof EnetLink ? c : undefined;
    const st = e?.stats;
    return {
      kind: "enet",
      state: e ? e.state : "ready",
      since: e ? e.stateSince : 0,
      host: k.host,
      port: k.port,
      tester: k.tester,
      gateway: k.gateway,
      timing: k.timing,
      handshake: k.handshake,
      readOnly: [...k.readOnly],
      locked,
      stats: st
        ? { requests: st.requests, responses: st.responses, timeouts: st.timeouts, pendingFrames: st.pendingFrames, acks: st.acks, aliveChecks: st.aliveChecks, gatewayErrors: st.gatewayErrors, linkDrops: st.linkDrops, reconnects: st.reconnects, retries: st.retries, lateReplies: st.lateReplies, strayReplies: st.strayReplies, lastGatewayCode: st.lastGatewayCode, lastGatewayName: GATEWAY_ERRORS[st.lastGatewayCode] ?? "", txBytes: st.txBytes, rxBytes: st.rxBytes, lastMs: st.lastMs, minMs: st.minMs, maxMs: st.maxMs, totalMs: st.totalMs }
        : null,
      diag,
    };
  }

  /** Who answers an identify on the local network. Interfaces first, then the answers. Never reads a car number and never sends to a module. */
  async discover(host?: string): Promise<DiscoverReply> {
    this.notHeldByAssist();
    if (this.runner.isBusy || this.current || this.active || this.scanning || this.looking) throw new IpcRejected("A job is running. Wait for it to finish.");
    const interfaces = localInterfaces().map((i) => ({ name: i.name, address: i.address, netmask: i.netmask, linkLocal: i.linkLocal }));
    const found = (await this.discoverFn(host)).filter((f) => classifyHost(f.host) !== "invalid" && classifyHost(f.host) !== "public");
    this.frames.note(`discover: ${found.length} answered`);
    const at = Date.now();
    return { interfaces, found: found.map((f) => ({ host: f.host, source: host ? "typed" : "broadcast", ...(f.diagAddress === undefined ? {} : { diagAddress: f.diagAddress }), mac: "-", seenAt: at })) };
  }

  /** Only profiles that pass the same checks as a new one. A hand-edited file cannot put a value past them. */
  private readProfiles(): Profile[] {
    try {
      const j = JSON.parse(readFileSync(this.profilesPath, "utf8")) as unknown;
      if (!Array.isArray(j)) return [];
      const out: Profile[] = [];
      for (const x of j) {
        try {
          out.push(parseProfile(x));
        } catch {
          // a bad entry is dropped, not repaired
        }
      }
      return out;
    } catch {
      return [];
    }
  }
  private writeProfiles(list: Profile[]): void {
    const tmp = `${this.profilesPath}.tmp`;
    writeFileSync(tmp, JSON.stringify(list, null, 1), { mode: 0o600 });
    renameSync(tmp, this.profilesPath);
    chmodSync(this.profilesPath, 0o600);
  }
  profileList(): Profile[] {
    return existsSync(this.profilesPath) ? this.readProfiles() : [];
  }
  /** Saves a profile that already passed the checks. Same name replaces. The profile holds no secret. */
  profileSave(p: Profile): Profile[] {
    const list = this.profileList().filter((x) => x.name !== p.name);
    if (list.length >= 24) throw new IpcRejected("profile: 24 profiles is the most. Delete one first.");
    list.push(p);
    this.writeProfiles(list);
    return list;
  }
  /* ------------------------------------------------------------------ rules: view filters and read-skip, per car */

  /** One file a car: the VIN is in its name, so a rule written for one car never applies to another. Empty until a car is chosen. */
  private rulesFile(): string | undefined {
    const v = this.vin;
    return /^[A-Z0-9]{5,17}$/.test(v) ? join(this.dir, `rules-${v}.json`) : undefined;
  }
  /** The rules for this car, each checked again. A hand-edited file cannot put one past the checks. */
  private rulesNow(): Rule[] {
    return this.rulesLoad().rules;
  }
  private rulesLoad(): { rules: Rule[]; dropped: number } {
    const f = this.rulesFile();
    if (!f || !existsSync(f)) return { rules: [], dropped: 0 };
    try {
      return sanitise(JSON.parse(readFileSync(f, "utf8")));
    } catch {
      return { rules: [], dropped: 1 };
    }
  }
  rulesRead(): RulesReply {
    return { vin: this.vin, ...this.rulesLoad() };
  }
  /** Saves the whole list, already checked in the handler. Writes a small file only: nothing is sent to any module. */
  rulesSave(rules: Rule[]): RulesReply {
    const f = this.rulesFile();
    if (!f) throw new IpcRejected("rules-save: connect to a car first, so the rules have a car to belong to.");
    const c = checkRules(rules);
    if (!c.ok) throw new IpcRejected(`rules-save: ${c.why}`);
    const tmp = `${f}.tmp`;
    writeFileSync(tmp, JSON.stringify(rules, null, 1), { mode: 0o600 });
    renameSync(tmp, f);
    chmodSync(f, 0o600);
    return { vin: this.vin, ...this.rulesLoad() };
  }

  profileDrop(name: string): Profile[] {
    const list = this.profileList().filter((x) => x.name !== name);
    this.writeProfiles(list);
    return list;
  }

  /**
   * Looks at every address our own table knows for the F-series, plus every address that answered at connect, with a
   * tester present each. Answers are read for software and hardware text. Look only: nothing here can write, and it
   * refuses while a job holds the car. Addresses the scan never sends to are listed as skipped and are not touched.
   */
  async scanRead(): Promise<ScanReply> {
    this.notHeldByAssist();
    if (this.runner.isBusy || this.current || this.active) throw new IpcRejected("A job is running. The scan waits for it to finish.");
    if (this.scanning) throw new IpcRejected("A scan is already running.");
    if (this.looking) throw new IpcRejected("A read of data identifiers is running. Wait for it to finish, or stop it.");
    if (this.isCar && !this.carLink) throw new IpcRejected("Not connected to a car. Connect first.");
    this.otherWindowGate("The scan");
    this.scanning = true;
    try {
      const sims = this.sims;
      const known: KnownModule[] = [];
      for (const r of this.rows) {
        if (!r.families.includes("F")) continue;
        const address = parseInt(r.address, 16);
        if (known.some((k) => k.address === address) || ENET_EXCLUDED.has(address)) continue;
        known.push({ address, short: r.short, long: r.function, safety: r.safety, confidence: r.confidence, protected: protectionOf(address, this.rows, sims).protected });
      }
      const skippedByRule = skippedModules(this.rulesNow());
      const candidates = [...new Set([...known.map((k) => k.address), ...this.addresses])].filter((a) => !ENET_EXCLUDED.has(a)).sort((a, b) => a - b);
      const asked = candidates.filter((a) => !skippedByRule.has(a));
      const reader = this.reader;
      const results: ScanResult[] = [];
      for (const address of asked) {
        const t0 = performance.now();
        const answered = (await reader.scanUds([address], 300)).length > 0;
        const ms = Math.round((performance.now() - t0) * 10) / 10;
        let sw = "";
        let hw = "";
        if (answered) {
          const text = async (did: number): Promise<string> => {
            try {
              const b = await reader.readDataByIdentifier(address, did);
              return ascii(b).replace(/[^\x20-\x7e]/g, "").trim().slice(0, 32);
            } catch {
              return "";
            }
          };
          sw = await text(0xf195);
          hw = await text(0xf191);
        }
        results.push({ address, answered, ms, sw, hw });
      }
      this.frames.note(`scan: ${results.filter((r) => r.answered).length} of ${results.length} answered`);
      return { at: Date.now(), known, results, excluded: [...ENET_EXCLUDED].sort((a, b) => a - b), orderRead: false, ruleSkipped: candidates.filter((a) => skippedByRule.has(a)) };
    } finally {
      this.scanning = false;
    }
  }


  /* ------------------------------------------------------------------ the fault table and the data browser: look only */

  /* ------------------------------------------------------------------ sensor logging: look only */

  /** The gate for a log: the same look gate as every read, and not while writing is armed. Holds the car until released. */
  private logHold(): () => void {
    this.lookGate("Logging");
    if (this.armedLink) throw new IpcRejected("Writing is armed. Logging waits until it is off.");
    this.looking = true;
    this.lookStop = undefined;
    return () => {
      this.looking = false;
    };
  }

  /** Why a signal must not be asked on this car. The same rules as the data browser: no such module, a read-skip rule, a protected module on a real car. */
  private logAllow(sig: LogSignal): string | undefined {
    if (!this.addresses.includes(sig.module)) return "this car has no module at that address";
    const rules = this.rulesNow();
    if (skippedModules(rules).has(sig.module) || skipsDid(rules, sig.module, sig.did)) return "a read-skip rule covers it";
    const prot = protectionOf(sig.module, this.rows, this.sims).protected;
    const a = readAllowed({ did: sig.did, protectedModule: prot, realCar: this.isCar });
    return a.allowed ? undefined : a.why;
  }

  /** The one request a log makes: a read of one identifier, answered by the same single read the data browser uses. */
  private async logAsk(module: number, did: number): Promise<LogReply> {
    const a = await this.lookAsk(module, did);
    if (a.kind === "ok") return { kind: "ok", ms: a.ms, data: Uint8Array.from((a.hex ?? "").match(/[0-9A-Fa-f]{2}/g)?.map((x) => parseInt(x, 16)) ?? []) };
    if (a.kind === "nrc") return { kind: "nrc", nrc: a.nrc, ms: a.ms };
    return { kind: "timeout", ms: a.ms };
  }

  /** A log yields to anything that wants the car, and ends when the connection goes. */
  private logInterrupt(): LogStopWhy | undefined {
    if (this.isCar && !this.carLink) return "link";
    if (this.runner.isBusy || this.current || this.active || this.armedLink) return "job";
    // Another Pro window that takes the car (a job of its own, maybe in an extended session) ends the log: the same rule that keeps a log from starting then.
    // Looked at once a second, not on every request.
    const now = this.lookClock();
    if (now - this.logLockCheckedAt >= 1000) {
      this.logLockCheckedAt = now;
      const lv = this.lockView();
      if (lv.state === "other" || lv.state === "waiting") return "job";
    }
    return undefined;
  }
  private logLockCheckedAt = -Infinity;

  logProfiles(): LogProfilesView {
    return this.logs.profiles();
  }
  async logStart(a: { profile: string; durationS?: number | null }): Promise<LogLiveView> {
    return this.logs.start(a);
  }
  logStop(): { stopping: boolean } {
    return this.logs.stop();
  }
  logLive(): LogLiveView {
    return this.logs.live();
  }
  logList(): LogListView {
    return this.logs.list();
  }
  logOpen(a: { file?: string; builtin?: string; limits?: Record<string, Record<string, number>> }): LogReplayView {
    return this.logs.open(a, a.limits ?? {});
  }
  async logExport(a: { file?: string; builtin?: string }): Promise<LogExportReply> {
    return this.logs.exportCsv(a);
  }

  /**
   * One door for every look-only read the Expert window asks for: nothing runs while a job holds the car, a scan runs, or
   * another read is under way. They all go through the same guarded link as a job does, one after the other.
   */
  private lookGate(what: string): void {
    this.notHeldByAssist();
    if (this.runner.isBusy || this.current || this.active) throw new IpcRejected(`A job is running. ${what} waits for it to finish.`);
    if (this.scanning) throw new IpcRejected(`A scan is running. ${what} waits for it to finish.`);
    if (this.looking) throw new IpcRejected("A read of data identifiers is already running. Wait for it to finish, or stop it.");
    if (this.isCar && !this.carLink) throw new IpcRejected("Not connected to a car. Connect first.");
    this.otherWindowGate(what);
  }

  /** A look waits while another Pro window holds this car: its job may be in an extended session that any frame of ours could disturb. */
  private otherWindowGate(what: string): void {
    const lv = this.lockView();
    if (lv.state === "other" || lv.state === "waiting") throw new IpcRejected(lv.message || `Another Pro window holds this car. ${what} waits for it.`);
  }

  /** The snapshot and extended records of one stored code. Two 0x19 reads, shown as bytes. */
  async faultRecord(target: number, code: string) {
    this.lookGate("Reading the fault records");
    if (!this.addresses.includes(target)) throw new IpcRejected("fault-record: no such module on this car");
    this.looking = true;
    try {
      return await readFaultContext(this.reader, target, code);
    } finally {
      this.looking = false;
    }
  }

  /**
   * The airbag investigation. Look only, through the same door as every look: the read link, then a second wall that lets nothing
   * but the fault list, its two records and four identity blocks through (see srsLookOnly). The airbag module is not clearable or
   * writable anywhere in this app; this reads. The read may be saved to the vault with its time, so before and after can be compared.
   */
  async srsRead(a: { label: SrsSnapshot["label"]; save: boolean; lamp: "on" | "off" | "unknown"; compareTo?: string }): Promise<SrsReply> {
    this.lookGate("The airbag read");
    this.looking = true;
    try {
      // The saved read to compare with is found first, so a wrong id costs no read and never loses the owner's new one.
      const all = a.compareTo ? await this.srsSnapshots() : [];
      const hit = a.compareTo ? all.find((x) => x.meta.id === a.compareTo) : undefined;
      if (a.compareTo && !hit) throw new IpcRejected("srs-read: that saved read is not for this car");
      const others = this.addresses.filter((x) => x !== SRS_ADDRESS);
      const read = await readSrs(this.reader, others);
      const takenAt = this.now().toISOString();
      const investigation = investigateSrs({ read, simulated: !this.isCar, lamp: a.lamp });
      const reply: SrsReply = { vin: this.vin, takenAt, investigation };
      if (hit) {
        reply.against = hit.meta;
        reply.diff = compareSrs(hit.snap.investigation, investigation, all.filter((x) => x.meta.seq < hit.meta.seq).map((x) => x.snap.investigation));
      }
      if (a.save) {
        try {
          const snap: SrsSnapshot = { schema: 1, kind: "srs-snapshot", label: a.label, takenAt, adapter: this.adapter.id, investigation };
          const m = await this.srsVault.save("srs-snapshot", `${a.label} ${takenAt}`, this.vin || null, snap);
          reply.saved = { id: m.id, seq: m.seq, label: a.label, takenAt, created: m.created };
        } catch (e) {
          reply.saveError = e instanceof Error ? e.message : "The read could not be saved.";
        }
      }
      return reply;
    } finally {
      this.looking = false;
    }
  }

  /**
   * The saved airbag reads that verify and are a fair before for this car, oldest first. A file of this car whose content is not the
   * whole shape of a read is `odd`: it is never compared with, and the history lists it. A file of another car is not this car's.
   */
  private async srsSnapshots(): Promise<{ meta: SrsSavedMeta; snap: SrsSnapshot }[]> {
    return (await this.srsSaved()).good;
  }

  private async srsSaved(): Promise<{ good: { meta: SrsSavedMeta; snap: SrsSnapshot }[]; odd: { id: string; seq: number; created: string }[] }> {
    const good: { meta: SrsSavedMeta; snap: SrsSnapshot }[] = [];
    const odd: { id: string; seq: number; created: string }[] = [];
    for (const m of await this.srsVault.list()) {
      if (m.kind !== "srs-snapshot" || !m.ok) continue;
      let e;
      try {
        e = await this.srsVault.load(m.id);
      } catch {
        odd.push({ id: m.id, seq: m.seq, created: m.created });
        continue;
      }
      // Only a read of this very car, on the same kind of link, is a fair before. A read with no car number, a read from the pretend car
      // and a read from a real car never stand in for each other.
      if ((e.vin ?? "") !== this.vin) continue;
      if (!isSrsSnapshot(e.payload)) {
        odd.push({ id: e.id, seq: e.seq, created: e.created });
        continue;
      }
      if (e.payload.investigation.simulated !== !this.isCar) continue;
      good.push({ meta: { id: e.id, seq: e.seq, label: e.payload.label, takenAt: e.payload.takenAt, created: e.created }, snap: e.payload });
    }
    return { good, odd };
  }

  async srsHistory(): Promise<SrsHistoryItem[]> {
    this.notHeldByAssist();
    const out: SrsHistoryItem[] = [];
    const { good, odd } = await this.srsSaved();
    for (const x of good) {
      const i: SrsInvestigation = x.snap.investigation;
      out.push({ ...x.meta, ok: true, urgency: i.urgency, headline: i.headline, codeCount: i.codes.length });
    }
    // A damaged or odd file is listed, not hidden.
    for (const m of await this.srsVault.list()) if (!m.ok) out.push({ id: m.id, seq: m.seq, label: "re-check", takenAt: "", created: m.created, ok: false, problem: m.problem ?? "unreadable" });
    for (const o of odd) out.push({ ...o, label: "re-check", takenAt: "", ok: false, problem: "not a readable airbag record" });
    return out.slice(-50);
  }

  /** Our own packs' data identifiers: which module, what we call it, how long the block is, how far it is checked. */
  private packDids(): PackDidRow[] {
    const out: PackDidRow[] = [];
    for (const f of FEATURES) {
      const pack = packFor(f);
      const opt = pack.coding.find((c) => c.id === f.optionId);
      if (!opt) continue;
      out.push({ address: f.module.address, did: opt.block.did, length: opt.block.length, label: opt.label, pack: pack.pack_id, confidence: f.confidence, simulatorOnly: pack.simulator_only === true });
    }
    return out;
  }
  private packDidOf(address: number, did: number): PackDid | undefined {
    const r = this.packDids().find((p) => p.address === address && p.did === did);
    return r ? { label: r.label, length: r.length, pack: r.pack, confidence: r.confidence, simulatorOnly: r.simulatorOnly } : undefined;
  }

  /** One data identifier, one 0x22 read, by what came back. The loop and the rate limit are in probe.ts. */
  private async lookAsk(target: number, did: number): Promise<Answer> {
    const t0 = this.lookClock();
    const took = () => Math.max(0, this.lookClock() - t0);
    try {
      const b = await this.reader.readDataByIdentifier(target, did, 600);
      return { kind: "ok", ms: took(), hex: toHex(b) };
    } catch (e) {
      if (e instanceof NegativeResponse) return { kind: "nrc", nrc: e.nrc, ms: took(), name: NRC_NAMES[e.nrc] ?? "unknown" };
      if (e instanceof TimeoutError) return { kind: "timeout", ms: took() };
      // Anything else (a reply for another identifier, a stray frame) is not a normal "no": it ends the run.
      return { kind: "nrc", nrc: 0, ms: took(), name: "bad reply" };
    }
  }

  private async looks(target: number, dids: readonly number[], skip?: (did: number) => string | undefined) {
    this.looking = true;
    this.lookStop = undefined;
    try {
      const enet = this.carLink instanceof EnetLink ? this.carLink : undefined;
      return await runLooks(
        {
          ask: (did) => this.lookAsk(target, did),
          pending: () => enet?.stats.pendingFrames ?? 0,
          clock: this.lookClock,
          sleep: this.lookSleep,
          // The owner's stop, or a job that wants the car. A job cannot start while this runs, so the second is a seatbelt.
          interrupt: () => this.lookStop ?? (this.runner.isBusy || this.current || this.active ? "job" : undefined),
          ...(skip ? { skip } : {}),
          packOf: (did) => this.packDidOf(target, did),
        },
        dids,
      );
    } finally {
      this.looking = false;
      this.lookStop = undefined;
    }
  }

  /** Reads up to 32 data identifiers of one module, with 0x22 and nothing else. */
  async valueRead(target: number, dids: number[]): Promise<ValueReadReply> {
    this.lookGate("Reading data");
    if (!this.addresses.includes(target)) throw new IpcRejected("value-read: no such module on this car");
    const prot = protectionOf(target, this.rows, this.sims).protected;
    const rules = this.rulesNow();
    const skipM = skippedModules(rules).has(target);
    // A real car, whatever Real car mode says: reading something we cannot name on a protected module waits for a bench result.
    const r = await this.looks(target, dids, (did) => {
      if (skipM || skipsDid(rules, target, did)) return "read-skip rule";
      const a = readAllowed({ did, protectedModule: prot, realCar: this.isCar });
      return a.allowed ? undefined : a.why;
    });
    this.frames.note(`values 0x${target.toString(16).toUpperCase()}: ${r.asked} asked, ${r.stopped}`);
    return { at: Date.now(), target, reads: r.reads, stopped: r.stopped, stopWhy: r.stopped === "done" ? "" : STOP_WORDS[r.stopped] };
  }

  /** A rate-limited sweep of a range of identifiers. Refused on a protected module of a real car. Stops at the first sign of trouble. */
  async valueProbe(target: number, from: number, to: number): Promise<ProbeReply> {
    this.lookGate("The probe");
    if (!this.addresses.includes(target)) throw new IpcRejected("value-probe: no such module on this car");
    const prot = protectionOf(target, this.rows, this.sims).protected;
    const ok = probeAllowed({ from, to, protectedModule: prot, realCar: this.isCar, busy: false });
    if (!ok.allowed) throw new IpcRejected(`value-probe: ${ok.why}`);
    const rules = this.rulesNow();
    if (skippedModules(rules).has(target)) throw new IpcRejected("value-probe: a read-skip rule covers this module. Remove it on the Rules screen first.");
    const dids: number[] = [];
    for (let d = from; d <= to; d++) dids.push(d);
    const r = await this.looks(target, dids, (did) => (skipsDid(rules, target, did) ? "read-skip rule" : undefined));
    this.frames.note(`probe 0x${target.toString(16).toUpperCase()} ${from.toString(16).toUpperCase()}-${to.toString(16).toUpperCase()}: ${r.asked} asked, ${r.stopped}`);
    return { at: Date.now(), target, reads: r.reads, stopped: r.stopped, stopWhy: r.stopped === "done" ? "" : STOP_WORDS[r.stopped], from, to, asked: r.asked, ms: r.ms };
  }

  /** Ends a running read or probe before its next identifier. Sends nothing. */
  valueStop(): { stopping: boolean } {
    if (!this.looking) return { stopping: false };
    this.lookStop = "stopped";
    return { stopping: true };
  }

  /** Where our names and layouts come from. Counts only: nothing here loads or switches anything. */
  sourcesRead(): SourcesReply {
    const dtc = loadDtcEntries();
    const packs = [PRO_SIM_PACK, PRO_CAR_PACK].map((p) => {
      const feats = FEATURES.filter((f) => packFor(f).pack_id === p.pack_id);
      return {
        id: p.pack_id,
        version: p.version,
        licence: p.license ?? "none stated",
        simulatorOnly: p.simulator_only === true,
        options: p.coding.length,
        confidence: feats[0]?.confidence ?? "none",
        module: feats.map((f) => `0x${f.module.address.toString(16).toUpperCase().padStart(2, "0")}`).join(" ") || "-",
      };
    });
    return {
      at: Date.now(),
      packs,
      dtcText: { entries: dtc.length, reviewed: dtc.filter((e) => e.reviewed).length, bySource: tally(dtc.map((e) => e.source)), byConfidence: tally(dtc.map((e) => e.confidence)) },
      modules: {
        entries: this.rows.length,
        byConfidence: tally(this.rows.map((r) => r.confidence)),
        licences: tally(this.rows.flatMap((r) => [...new Set(r.sources.map((x) => x.licence))])),
        singleSource: this.rows.filter((r) => r.single_source).length,
      },
      standardDids: STANDARD_DIDS.length,
      packDids: this.packDids(),
    };
  }

  /* ------------------------------------------------------------------ updates: manual, never during a car or a job */

  /** Why an update check may not run now, or an empty string. A check only reads one public file, but it never shares the moment with a car or a job. */
  private updateBlocked(): string {
    if (this.connecting || (this.isCar && this.carLink !== undefined)) return "A car is connected. Disconnect it first. Updates are only checked with no car connected.";
    if (this.realCar) return "Real car mode is on. Switch it off first. Updates are only checked with Real car mode off.";
    if (this.assistHold || this.runner.isBusy || this.current || this.active) return "A job is running. Check for updates when it has finished.";
    if (this.scanning || this.looking) return "A scan or a read is running. Check for updates when it has finished.";
    return "";
  }

  /** Only on the owner's click. Asks for the signed release file and says what it found. Downloads and installs nothing. */
  async updateCheck(): Promise<UpdateReply> {
    const why = this.updateBlocked();
    if (why) return { state: "blocked", message: why };
    if (this.updateRunning) return { state: "blocked", message: "A check is already running." };
    this.updateRunning = true;
    try {
      const r = await checkForUpdate({ current: this.upd.version, ...(this.upd.publicKey === undefined ? {} : { publicKey: this.upd.publicKey }), fetchText: this.upd.fetchText });
      this.updateDownload = r.reply.state === "available" ? r.download : undefined;
      return r.reply;
    } finally {
      this.updateRunning = false;
    }
  }

  /** Opens the download page from the last good check in the system browser. The window names no address. */
  async updateOpen(): Promise<UpdateOpenReply> {
    const why = this.updateBlocked();
    if (why) return { opened: false, message: why };
    const url = cleanDownloadUrl(this.updateDownload);
    if (!url) return { opened: false, message: "Check for updates first." };
    if (!this.upd.openExternal) return { opened: false, message: "This window cannot open the browser. Open the OpenDiag website yourself." };
    try {
      await this.upd.openExternal(url);
    } catch {
      return { opened: false, message: "The browser could not be opened." };
    }
    return { opened: true, message: "Opened the download page in your browser." };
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
      /** An assisted job holds the car. The Simple and Expert styles cannot be switched while it does. */
      assistHeld: this.assistHold,
      carLock: this.lockView(),
      sim: { ...this.pc.state },
      security: this.securityView(),
    };
  }

  /** The owner's security panel. Look only: it reads what the session already knows and sends nothing. */
  securityView() {
    const isCar = this.isCar;
    return securityStatus({
      stage: isCar ? (this.carLink || this.connecting ? "car" : "none") : "simulator",
      ...(this.conn ? { host: this.conn.host } : {}),
      policyOk: !this.secRefused,
      ...(this.secBound === undefined ? {} : { boundTo: this.secBound }),
      identity: this.secIdentity,
      armed: Boolean(this.armedLink?.armed),
      ...(this.secAnomaly ? { anomaly: { plain: this.secAnomaly.plain, at: this.secAnomaly.at } } : {}),
      listeners: this.listenersFn(),
    });
  }

  /* ------------------------------------------------------------------ the console: one look-only frame */

  /**
   * The console: one frame the owner composed, asked of one module. It goes through the same door as every look: it waits
   * for jobs (even a default session request would end a job's extended session), for scans and for other reads, and it
   * is refused while another Pro window holds this car. The frame is checked against the console's list of reads here, and
   * it travels on the read-only link, so the hard ceiling under it refuses everything that could change a car.
   */
  private lastCompose: number | undefined;
  async lookFrame(target: number, frame: string): Promise<LookFrameReply> {
    this.lookGate("The console");
    if (!this.addresses.includes(target)) throw new IpcRejected("look-frame: no such module on this car");
    if (skippedModules(this.rulesNow()).has(target)) throw new IpcRejected("look-frame: a read-skip rule covers this module. Remove it on the Rules screen first.");
    const p = parseFrameText(frame);
    if (!p.ok) throw new IpcRejected(`look-frame: ${p.why}`);
    const prot = protectionOf(target, this.rows, this.sims).protected;
    const v = composeCheck({ bytes: p.bytes, protectedModule: prot, realCar: this.isCar });
    if (!v.allowed) throw new IpcRejected(`look-frame: ${v.why}`);
    this.looking = true;
    try {
      const wait = gapWait(this.lastCompose, this.lookClock(), COMPOSE_GAP_MS);
      if (wait > 0) await this.lookSleep(wait);
      this.lastCompose = this.lookClock();
      const t0 = this.lookClock();
      const took = () => Math.round(Math.max(0, this.lookClock() - t0) * 10) / 10;
      const base = { at: Date.now(), target, request: hexOfBytes(p.bytes), reads: v.reads };
      try {
        const resp = await this.safe.request(target, Uint8Array.from(p.bytes), 1500);
        const shown = shapeFrame(resp);
        const reading = decodeFrame("rx", resp);
        if (resp[0] === 0x7f) {
          const nrc = resp[2] ?? 0;
          return { ...base, response: shown.hex, kind: "nrc", nrc, name: NRC_NAMES[nrc] ?? "unknown", ms: took(), reading };
        }
        return { ...base, response: shown.hex, kind: "ok", ms: took(), reading };
      } catch (e) {
        // 3E 80 asks the module not to answer. Silence is the expected result, and the reading says so rather than calling it a failure.
        if (e instanceof TimeoutError) return { ...base, response: "", kind: "timeout", ms: took(), reading: p.bytes[0] === 0x3e && p.bytes[1] === 0x80 ? "no answer, as asked: 80 tells the module not to reply" : "no answer in time" };
        if (e instanceof WriteBlockedError) throw new IpcRejected(`look-frame: ${e.message}`);
        throw e;
      }
    } finally {
      this.looking = false;
    }
  }

  /** Picks the simulator or a real car. Either way Real car mode goes back to off and open reviews are dropped. */
  async connect(adapter: "sim" | "enet", host?: string, port?: number, extra: { tester?: number; gateway?: number; timing?: Timing; iface?: string; acceptNewDevice?: boolean } = {}) {
    this.notHeldByAssist();
    if (this.runner.isBusy || this.current || this.active) throw new IpcRejected("A job is running. Wait for it to finish.");
    if (this.scanning) throw new IpcRejected("A scan is running. Wait for it to finish.");
    if (this.looking) throw new IpcRejected("A read of data identifiers is running. Wait for it to finish, or stop it.");
    if (this.updateRunning) throw new IpcRejected("An update check is running. Try again in a few seconds.");
    this.connecting = true;
    try {
      return await this.connectNow(adapter, host, port, extra);
    } finally {
      this.connecting = false;
    }
  }

  private async connectNow(adapter: "sim" | "enet", host: string | undefined, port: number | undefined, extra: { tester?: number; gateway?: number; timing?: Timing; iface?: string; acceptNewDevice?: boolean }) {
    this.realCar = false;
    this.fSeriesConfirmed = false;
    this.secAnomaly = undefined;
    this.secIdentity = "none";
    this.secBound = undefined;
    this.secRefused = false;
    this.plans.clear();
    this.proposals.clear();
    this.armedLink?.end();
    this.armedLink = undefined;
    this.lastStop = undefined;
    await this.dropCar();
    this.hist.reset();
    if (adapter === "sim") {
      this.adapter = PRO_ADAPTERS.find((a) => a.id === "sim") as ProAdapter;
      this.link = this.simLink;
      this.frames.note("link: simulator");
      return this.status();
    }
    if (host === undefined) throw new IpcRejected("connect: an ENET address is needed");
    const wirePort = port ?? DEFAULT_PORT;
    const why = addressRefusal(host, wirePort, this.policy);
    if (why !== undefined) {
      this.secRefused = true;
      this.frames.note(`security: refused an adapter address (${why})`);
      throw new IpcRejected(`connect: ${why}.`);
    }
    const pick = this.policy.bindInterface ? pickInterface(host, this.ifacesFn(), extra.iface) : ({ ok: true } as IfacePick);
    if (!pick.ok) throw new IpcRejected(`connect: ${pick.reason}.`);
    this.secBound = pick.name === undefined ? undefined : `${pick.name} (${pick.local})`;
    const how: Conn = { host, port: port ?? DEFAULT_PORT, tester: extra.tester ?? DEFAULT_TESTER, gateway: extra.gateway ?? DEFAULT_GATEWAY, timing: extra.timing ?? { ...TIMING_DEFAULT, backoffMs: [...TIMING_DEFAULT.backoffMs] }, handshake: false, readOnly: [] };
    const raw = this.openCar(host, port, { tester: how.tester, link: linkTiming(how.timing), ...(pick.local ? { localAddress: pick.local } : {}), policy: this.policy });
    if (raw instanceof EnetLink) raw.on((e) => e.type === "anomaly" && this.raise(e.anomaly));
    try {
      await raw.open();
      const link = raw instanceof EnetLink ? raw.noReconnect() : raw;
      const reader = new DiagClient(new SafeLink(link));
      const vin = await reader.readVinUds(PRO_ENGINE).catch(() => "");
      // A car number of one repeated character (all zeros, all ones) is a blank or a made-up one, never a real car: not worth pinning, not worth trusting.
      if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin) || /^(.)\1{16}$/.test(vin)) throw new IpcRejected("Connected, but the engine computer did not give the car's number. Is the ignition on?");
      const announced = classifyAddress(host) === "loopback" ? undefined : await this.identifyFn(host, pick.local).catch(() => undefined);
      const said = identityMismatch(announced, vin);
      if (said !== undefined) {
        this.secIdentity = "changed";
        this.raise(makeAnomaly("identity-mismatch", "the adapter announced a different car number than the car gave", true));
        throw new IpcRejected(`${said} Nothing was sent to any module. Check which adapter this is.`);
      }
      const who: CarIdentity = { vin, ...(announced?.eid === undefined ? {} : { eid: announced.eid }), ...(announced?.logical === undefined ? {} : { logical: announced.logical }) };
      const key = adapterKey(host, wirePort);
      const seen = this.pins.check(key, who);
      if (seen.state === "changed" && extra.acceptNewDevice !== true) {
        this.secIdentity = "changed";
        this.raise(makeAnomaly("identity-changed", `the ${seen.fields.join(" and ")} on this address is not the one seen before`, true));
        throw new IpcRejected(`The ${seen.fields.join(" and ")} on ${host} is not the same as last time. This could be a different adapter or car, or something pretending to be it. Nothing was sent to any module. If you changed the adapter or the car on purpose, connect again and confirm it.`);
      }
      this.pins.pin(key, who, this.now().toISOString().slice(0, 10), seen.state === "changed");
      this.secIdentity = seen.state === "new" ? "new" : announced?.eid === undefined && announced?.logical === undefined ? "unannounced" : "pinned";
      if (seen.state === "changed") this.frames.note("security: the owner confirmed a changed adapter or car on this address");
      const found = await scanModules(reader, scanPlan("enet", { range: ENET_FULL_RANGE }).addresses);
      this.carLink = raw;
      this.link = link;
      this.carVin = vin;
      this.carModules = found.alive;
      // The car answered a real read through the gateway: that is the handshake here. Anything but the default way in keeps this connection read only.
      how.handshake = true;
      how.readOnly = readOnlyReasons(how);
      this.conn = how;
      this.adapter = PRO_ADAPTERS.find((a) => a.id === "enet") as ProAdapter;
      // The first read of the car number and the module scan went out before the guarded link existed, so they are not in the log.
      this.frames.note("link: ENET connected (first scan not logged)");
    } catch (e) {
      await raw.close().catch(() => undefined);
      throw e;
    }
    // First thing on a real car after it answers: a read-only backup of the coding data we can read. It never stops the connection.
    await this.hist.backupNow("connect");
    return this.status();
  }

  private async dropCar(): Promise<void> {
    const c = this.carLink;
    this.carLink = undefined;
    this.carVin = "";
    this.carModules = [];
    this.conn = undefined;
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
      if (this.secAnomaly) throw new IpcRejected(`Writing is off for this connection: ${this.secAnomaly.plain} Connect again.`);
      if (this.conn && this.conn.readOnly.length) throw new IpcRejected(`This connection is read only: ${this.conn.readOnly.join("; ")}. Connect with the default settings to write.`);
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
    const reads = new Map<number, Awaited<ReturnType<typeof readModuleFaults>>>();
    for (const a of this.addresses) {
      const m = await readModuleFaults(c, a);
      reads.set(a, m);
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
    // Every scan is kept. While a job holds the car nothing extra is asked of it, so that scan is not filed (the job files its own before and after).
    const busy = this.runner.isBusy || this.current !== undefined || this.active !== undefined || this.assistHold;
    const history = busy ? { ok: false, message: "Not filed: a job is running. The job files its own before and after." } : await this.hist.recordVehicleScan(reads);
    return { vin: this.vin, model: this.isCar ? "BMW, real car" : "BMW F30 (simulated)", adapter: this.adapter, modules, battery: battery?.detail ?? "", history: { ok: history.ok, message: history.message } };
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
      // The list of codes as they stand is filed first. If it cannot be filed the clear does not start.
      const before = await this.hist.snapshotBefore("before-clear");
      const run = await runClear(this.clearDeps(), this.runner, plan, { reason });
      const after = await this.hist.snapshotAfter("after-clear", run.job.jobId);
      const rec = this.hist.recordClear({ jobId: run.job.jobId, scope: plan.title, reason, state: run.job.state, ok: run.job.state === "done", addresses: plan.modules.filter((m) => m.willClear).map((m) => m.address), beforeScanId: before.scanId, ...(after.body ? { afterScanId: after.body.scanId } : {}), before: clearBeforeList(before, plan.modules) });
      return { ...run, history: { ok: rec.ok && !after.note, message: after.note ?? rec.message } };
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

  /**
   * The coding blocks of one module as bytes, for the Expert window. Look only: it reads each block our packs name for this
   * module with 0x22, lists the saved copies of the module from the vault, and works out the pack default and the checksum
   * check. It goes through the same door as every look, and it asks for nothing that changes a module.
   */
  async codingView(target: number): Promise<CodingViewReply> {
    this.lookGate("Reading coding blocks");
    if (!this.addresses.includes(target)) throw new IpcRejected("coding-view: no such module on this car");
    if (skippedModules(this.rulesNow()).has(target)) throw new IpcRejected("coding-view: a read-skip rule covers this module. Remove it on the Rules screen first.");
    const prot = protectionOf(target, this.rows, this.sims);
    const vin = this.vin;
    this.looking = true;
    try {
      const blocks: BlockView[] = [];
      for (const f of featuresFor(this.adapter).filter((x) => x.module.address === target)) {
        const pack = packFor(f);
        const opt = pack.coding.find((o) => o.id === f.optionId);
        if (!opt) continue;
        // A block is protected by the same rule a coding job uses: the body module counts as open for lighting features only.
        const blockProt = protectionOf(target, this.rows, this.sims, { kind: "code", category: f.category }).protected;
        const c = opt.integrity?.checksum;
        const checksum = c ? { kind: c.kind, from: c.covers[0], to: c.covers[1], at: c.store_at, len: c.store_len } : undefined;
        const field = { byte: opt.field.byte_offset, bit: opt.field.bit_offset, bits: opt.field.bit_length, label: opt.label, values: (opt.values ?? []).map((v) => ({ raw: v.raw, label: v.label })) };
        const base = { featureId: f.id, did: opt.block.did, length: opt.block.length, label: opt.label, module: target, confidence: f.confidence, simulatorOnly: pack.simulator_only === true, field, ...(checksum ? { checksum } : {}), defaultRaw: opt.default_raw ?? null, hasEntry: true };
        const a = readAllowed({ did: opt.block.did, protectedModule: blockProt, realCar: this.isCar });
        if (!a.allowed) {
          blocks.push({ ...base, hex: "", error: a.why, fieldRaw: null });
          continue;
        }
        try {
          const b = await this.reader.readDataByIdentifier(target, opt.block.did, 600);
          const fresh = Array.from(b);
          blocks.push({ ...base, hex: toHex(b), fieldRaw: fieldValue(fresh, field) ?? null, ...(fresh.length !== opt.block.length ? { error: `the module gave ${fresh.length} bytes, the pack says ${opt.block.length}` } : {}) });
        } catch (e) {
          blocks.push({ ...base, hex: "", fieldRaw: null, error: e instanceof NegativeResponse ? `the module refused: 0x${e.nrc.toString(16).toUpperCase()} ${NRC_NAMES[e.nrc] ?? "unknown"}` : e instanceof TimeoutError ? "the module did not answer" : "the module did not give this block" });
        }
      }
      const backups: BackupView[] = [];
      let badFiles = 0;
      for (const m of await this.vault.list()) {
        if (!m.ok) {
          badFiles++;
          continue;
        }
        if (m.kind !== "coding-backup") continue;
        try {
          const b = (await this.vault.load(m.id)).payload as Backup;
          if (b.module_addr !== target) continue;
          backups.push({
            id: m.id,
            seq: m.seq,
            label: m.label,
            created: m.created,
            vin: b.vin ?? "",
            vinMatch: (b.vin ?? "") === vin,
            real: b.pack === PRO_CAR_PACK.pack_id,
            verified: b.verified,
            hashOk: await verifyBackupHash(b),
            blocks: b.dids.map((x) => ({ did: x.did, len: x.len, hex: x.hex.toUpperCase().replace(/(..)(?=.)/g, "$1 ") })),
          });
        } catch {
          badFiles++;
        }
      }
      this.frames.note(`coding view 0x${target.toString(16).toUpperCase()}: ${blocks.length} blocks, ${backups.length} copies`);
      return { at: Date.now(), target, vin, protectedModule: prot.protected, protectedWhy: prot.reason ?? "", blocks, backups: backups.slice(-12), badFiles };
    } finally {
      this.looking = false;
    }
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
      const before = await this.hist.snapshotBefore("before-job", [p.proposal.address]);
      const r = await applyCoding(this.codingDeps(ack), this.runner, p.proposal, p.backup, name, { ...(w ? { onStep: (rec: StepRecord) => w("write", rec) } : {}), ...(canaryOnly ? { canaryOnly: true } : {}) });
      const h = await this.afterCoding({ kind: "write", jobId: r.job.jobId, featureId: p.proposal.feature.id, address: p.proposal.address, ok: r.done !== undefined, state: r.job.state, before, by: name });
      return { ...r, history: h };
    }));
  }

  async codingUndo(backupId: string, feature: string, ack = false, holds?: string) {
    this.notHeldByAssist();
    const entry = await this.vault.load(backupId);
    if (entry.kind !== "coding-backup") throw new IpcRejected("coding-undo: that is not a coding backup");
    const other = otherCarProblem(this.codingDeps(ack), entry.payload as Backup, entry.vin);
    if (other) throw new IpcRejected(`coding-undo: ${other}`);
    return this.withLease(() => this.cancellable("undo", async () => {
      await this.requireFem();
      const w = this.watchers.step;
      const before = await this.hist.snapshotBefore("before-job", [FEATURES.find((x) => x.id === feature)?.module.address ?? (entry.payload as Backup).module_addr]);
      const r = await undoCoding(this.codingDeps(ack), this.runner, feature, entry.payload as Backup, { ...(w ? { onStep: (rec: StepRecord) => w("undo", rec) } : {}), ...(holds !== undefined ? { holds } : {}) });
      const f = FEATURES.find((x) => x.id === feature);
      const h = await this.afterCoding({ kind: "undo", jobId: r.job.jobId, featureId: feature, address: f?.module.address ?? (entry.payload as Backup).module_addr, ok: r.restored !== undefined, state: r.job.state, before });
      return { ...r, history: h };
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
          const done = await recoverCoding(this.codingDeps(true));
          if (done.length > 0) {
            this.hist.tryRecord("note", { text: `A put-back of ${done.length} unfinished write${done.length === 1 ? "" : "s"} ran (${done.map((x) => x.state).join(", ")}).` });
            await this.hist.snapshotAfter("after-job", crypto.randomUUID());
          }
          return done;
        } finally {
          this.current = prev;
        }
      });
    } catch (e) {
      throw new IpcRejected(plainRefusal(e));
    }
  }

  /** The coding blocks this app knows how to read for the adapter in use. Read only. */
  private codingBlocks(): BlockTarget[] {
    const out: BlockTarget[] = [];
    const seen = new Set<string>();
    for (const f of featuresFor(this.adapter)) {
      const opt = packFor(f).coding.find((o) => o.id === f.optionId);
      if (!opt) continue;
      const k = `${f.module.address}:${opt.block.did}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ address: f.module.address, did: opt.block.did, ...(opt.block.length === undefined ? {} : { length: opt.block.length }), pack: packFor(f).pack_id, name: f.name });
    }
    return out;
  }

  /** After a coding job: the car is read again and the job is filed with the fingerprint of the block before and after. Never throws. */
  private async afterCoding(o: { kind: "write" | "undo"; jobId: string; featureId: string; address: number; ok: boolean; state: string; before: { coding: { address: number; did: number; sha256: string }[] }; by?: string }): Promise<{ ok: boolean; message: string }> {
    const f = FEATURES.find((x) => x.id === o.featureId);
    const did = f ? packFor(f).coding.find((c) => c.id === f.optionId)?.block.did : undefined;
    const after = await this.hist.snapshotAfter("after-job", o.jobId, [o.address]);
    if (did === undefined) return { ok: false, message: after.note ?? "Not filed: the block of this change is not known." };
    const rec = this.hist.recordCoding({ jobId: o.jobId, kind: o.kind, feature: o.featureId, address: o.address, did, ok: o.ok, state: o.state, ...(o.before.coding.find((c) => c.address === o.address && c.did === did)?.sha256 ? { shaBefore: o.before.coding.find((c) => c.address === o.address && c.did === did)?.sha256 as string } : {}), ...(after.body?.coding.find((c) => c.address === o.address && c.did === did)?.sha256 ? { shaAfter: after.body?.coding.find((c) => c.address === o.address && c.did === did)?.sha256 as string } : {}), ...(o.by ? { by: o.by } : {}) });
    return { ok: rec.ok && !after.note, message: after.note ?? rec.message };
  }

  /* ------------------------------------------------------------------ car history and the encrypted backup file */

  historyStatus() {
    return this.hist.status();
  }
  historyView() {
    return this.hist.view();
  }
  historyCompare(a: number, b: number) {
    return this.hist.compare(a, b);
  }
  /** A full read of the car, filed in the history. Look only, through the same door as every other look. */
  async historyScan() {
    this.lookGate("The history scan");
    this.scanning = true;
    try {
      return await this.hist.manualScan();
    } finally {
      this.scanning = false;
    }
  }
  /** A read-only backup of the coding data we can read, on request. Same read path as the one at connect. */
  async backupNow() {
    this.lookGate("The backup");
    this.scanning = true;
    try {
      return await this.hist.backupNow("manual");
    } finally {
      this.scanning = false;
    }
  }
  /** Moves old history aside after a verified export. Only files in the app's own folders change; nothing is asked of the car. */
  historyPrune(a: { keepLast: number; passphrase: string; again: string }) {
    this.notHeldByAssist();
    return this.hist.prune(a);
  }
  /** Writes the printable car report of the newest finished scan to a file the owner picks. Reads this computer's files only; nothing is asked of the car. */
  historyReport(a: { notes: string }) {
    return this.hist.carReport(a);
  }
  backupList() {
    return this.hist.backupList();
  }
  backupExport(a: { vin: string; history: boolean; passphrase: string; again: string }) {
    this.notHeldByAssist();
    return this.hist.export(a);
  }
  backupPreview(a: { passphrase: string }) {
    return this.hist.preview(a);
  }
  backupImport(a: { passphrase: string; history: boolean }) {
    this.notHeldByAssist();
    // Restoring writes saved copies into the vault. A job that is saving its own copy at the same moment would be refused, so nothing is restored while one runs.
    if (this.runner.isBusy || this.current || this.active || this.scanning) throw new IpcRejected("A job or a scan is running. Restoring a backup file waits for it to finish.");
    return this.hist.restoreFile(a);
  }

  sim(a: SimArgs) {
    if (this.isCar) throw new IpcRejected("The simulator controls do nothing to a real car.");
    if (a.srs !== undefined) applySrsCase(this.pc.car, a.srs);
    if (a.battery !== undefined) this.pc.state.volts = a.battery;
    if (a.ignition !== undefined) this.pc.setIgnition(a.ignition);
    if (a.engine !== undefined) this.pc.state.rpm = a.engine ? 780 : 0;
    if (a.fault === "corrupt-next-write") this.pc.car.ecus.get(0x6b)!.faults.corruptNextWrites = 1;
    if (a.fault === "none") delete this.pc.car.ecus.get(0x6b)!.faults.corruptNextWrites;
    return this.status();
  }
}

export { ADAPTATIONS };
