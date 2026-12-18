import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DiagClient, ClearingClient, ENET_FULL_RANGE, EnetLink, SimTransport, readOnly, readOnlyExcept, readField, scanModules, scanPlan } from "../../../core/src/index.ts";
import type { Backup, DiagTransport } from "../../../core/src/index.ts";
import { loadModules } from "../../../core/src/vehicles.ts";
import {
  ADAPTATIONS, CAR_FEM_ADDRESS, CarLock, GuardedLink, LockBusy, CONFIDENCE_WORDS, F_SERIES_ACK, NOT_F_SERIES_MESSAGE, JobRunner, PRO_ADAPTERS, PRO_CAR_VIN, PRO_ENGINE, REAL_CAR_ACK, SIM_MODULES, STAGE_MESSAGE, Vault,
  featureNeedsAck, featuresFor, nameOf, packFor, planClear, protectionOf, proCar, readChecks, readModuleFaults, runClear,
} from "../../../core/src/pro/index.ts";
import type { ClearPlan, ClearScope, JobEnv, JobLog, LeaseStorage, LockView, ProAdapter, ProCar, WriteMode } from "../../../core/src/pro/index.ts";
import { Journal } from "../../../lab/src/index.ts";
import { applyCoding, leaveStoppedWrites, openWrites, planCoding, plainRefusal, recoverCoding, undoCoding } from "./coding.ts";
import type { CodingDeps, CodingProposal } from "./coding.ts";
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
  /** The lock the running job holds. Read live by the step guard. */
  private active: CarLock | undefined;

  constructor(dir: string, opts: { adapter?: ProAdapter; now?: () => Date; openCar?: OpenCar; leases?: LeaseStorage; pid?: number; pidAlive?: (pid: number) => boolean; boot?: number; lockNow?: () => number; lockTtlMs?: number } = {}) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.dir = dir;
    this.now = opts.now ?? (() => new Date());
    this.adapter = opts.adapter ?? (PRO_ADAPTERS[0] as ProAdapter);
    this.openCar = opts.openCar ?? defaultOpenCar;
    this.pc = proCar();
    this.simLink = new SimTransport(this.pc.car);
    this.link = this.adapter.grade === "car" ? NOT_CONNECTED : this.simLink;
    this.vault = new Vault(new DiskStorage(join(dir, "vault")), this.now);
    this.checklists = new Vault(new DiskStorage(join(dir, "vault", "checklists")), this.now);
    this.leases = opts.leases ?? new DiskLeaseStorage(join(dir, "vault"), opts.lockNow);
    this.lockSetup = { pid: opts.pid ?? process.pid, boot: opts.boot ?? Math.round(Date.now() - uptime() * 1000), pidAlive: opts.pidAlive ?? pidAlive, now: opts.lockNow ?? Date.now, ...(opts.lockTtlMs === undefined ? {} : { ttlMs: opts.lockTtlMs }) };
    this.journalPath = join(dir, "write-journal.ndjson");
    const jobs = new Journal(join(dir, "jobs.ndjson"), this.now);
    this.jobLog = { append: (job, event, data) => void jobs.append(job, event, data) };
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
      this.active = prev;
      lock.release();
    }
  }
  /** Owner pressed Cancel. Before the first write nothing changes. After it, the saved copy is put back. */
  cancel(): void {
    this.abort?.abort();
  }
  /** Runs one job with a fresh Cancel switch. */
  private async cancellable<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.abort;
    this.abort = new AbortController();
    try {
      return await fn();
    } finally {
      this.abort = prev;
    }
  }
  /** Plain state of the car's lock, for read-only screens. Never takes it. */
  lockView(): LockView {
    if (this.isCar && this.vin === "") return { state: "free", message: "" };
    return this.carLock().view();
  }
  /** App quit or window close: let go of every car. */
  close(): void {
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
      link: this.wire,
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
  private get reader(): DiagClient {
    return new DiagClient(readOnly(this.wire));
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
      clearer: new ClearingClient(readOnlyExcept(this.wire, [0x14])),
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
  private codingDeps(ack = false): CodingDeps {
    return { adapter: this.adapter, mode: this.mode, guard: this.guard, ack, engine: PRO_ENGINE, simModules: this.sims, reader: this.reader, link: this.wire, vault: this.vault, checklistVault: this.checklists, env: this.env, addresses: this.addresses, vin: this.vin, rows: this.rows, journalPath: this.journalPath, ...(this.abort ? { signal: this.abort.signal } : {}), ...(this.active ? { lock: this.active } : {}), log: this.jobLog, now: this.now };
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
      busy: this.runner.isBusy,
      carLock: this.lockView(),
      sim: { ...this.pc.state },
    };
  }

  /** Picks the simulator or a real car. Either way Real car mode goes back to off and open reviews are dropped. */
  async connect(adapter: "sim" | "enet", host?: string, port?: number) {
    if (this.runner.isBusy) throw new IpcRejected("A job is running. Wait for it to finish.");
    this.realCar = false;
    this.fSeriesConfirmed = false;
    this.plans.clear();
    this.proposals.clear();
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
      const reader = new DiagClient(readOnly(link));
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
      if (!this.isCar || !this.carLink) throw new IpcRejected("Real car mode needs a real car. Connect over ENET first.");
      if (this.runner.isBusy) throw new IpcRejected("A job is running. Wait for it to finish.");
      if (fSeries !== true) throw new IpcRejected("Real car mode only works on F-series BMWs (F30, F10, ...). Tick that this car is one first.");
      if (!this.carModules.includes(CAR_FEM_ADDRESS)) throw new IpcRejected("The body module (FEM) did not answer the scan, so this may not be an F-series car. Real car mode stays off.");
      this.fSeriesConfirmed = true;
    } else {
      this.fSeriesConfirmed = false;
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
    const plan = this.plans.get(planId);
    if (!plan) throw new IpcRejected("clear-run: review the plan first");
    return this.withLease(() => this.cancellable(async () => {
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
    await this.requireFem();
    const r = await this.cancellable(() => planCoding(this.codingDeps(ack), this.runner, feature, value));
    if (r.proposal && r.backup) this.proposals.set(r.proposal.id, { proposal: r.proposal, backup: r.backup });
    return { job: r.job, proposal: r.proposal };
  }

  async codingApply(proposalId: string, name: string, ack = false) {
    const p = this.proposals.get(proposalId);
    if (!p) throw new IpcRejected("coding-apply: review the change first");
    return this.withLease(() => this.cancellable(async () => {
      this.proposals.delete(proposalId);
      await this.requireFem();
      return applyCoding(this.codingDeps(ack), this.runner, p.proposal, p.backup, name);
    }));
  }

  async codingUndo(backupId: string, feature: string, ack = false) {
    const entry = await this.vault.load(backupId);
    if (entry.kind !== "coding-backup") throw new IpcRejected("coding-undo: that is not a coding backup");
    return this.withLease(() => this.cancellable(async () => {
      await this.requireFem();
      return undoCoding(this.codingDeps(ack), this.runner, feature, entry.payload as Backup);
    }));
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

  /** After the owner checked the car by hand: close the writes whose put-back was stopped. Sends nothing. */
  async leaveStopped(): Promise<{ left: number }> {
    return this.withLease(async () => ({ left: leaveStoppedWrites(this.journalPath, this.sessionId) }));
  }

  async recover() {
    try {
      // Nothing unfinished means nothing to write, so no lock is needed.
      if (openWrites(this.journalPath) === 0) return [];
      return await this.withLease(async () => {
        await this.requireFem();
        return recoverCoding(this.codingDeps(true));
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
