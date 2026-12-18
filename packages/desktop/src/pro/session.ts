import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DiagClient, ClearingClient, SimTransport, readOnly, readOnlyExcept, readField } from "../../../core/src/index.ts";
import type { Backup } from "../../../core/src/index.ts";
import { loadModules } from "../../../core/src/vehicles.ts";
import {
  ADAPTATIONS, FEATURES, JobRunner, PRO_ADAPTERS, PRO_CAR_VIN, PRO_ENGINE, PRO_SIM_PACK, SIM_MODULES, STAGE_MESSAGE, Vault,
  WritesNotEnabled, nameOf, planClear, protectionOf, proCar, readChecks, readModuleFaults, runClear, DRL_DID,
} from "../../../core/src/pro/index.ts";
import type { ClearPlan, ClearScope, JobLog, ProAdapter, ProCar } from "../../../core/src/pro/index.ts";
import { Journal } from "../../../lab/src/index.ts";
import { applyCoding, openWrites, planCoding, plainRefusal, recoverCoding, undoCoding } from "./coding.ts";
import type { CodingDeps, CodingProposal } from "./coding.ts";
import { DiskStorage } from "./disk.ts";
import { IpcRejected } from "./contract.ts";
import type { Reason, SimArgs } from "./contract.ts";

const loadRows = () => loadModules();

/**
 * One Pro session over the simulated car. Real-car transport is not implemented: asking for it
 * gives the stage message and nothing else.
 */
export class ProSession {
  readonly dir: string;
  readonly adapter: ProAdapter;
  readonly pc: ProCar;
  readonly vault: Vault;
  readonly runner = new JobRunner();
  private readonly link: SimTransport;
  private readonly rows = loadRows();
  private readonly plans = new Map<string, ClearPlan>();
  private readonly proposals = new Map<string, { proposal: CodingProposal; backup: Backup }>();
  private readonly journalPath: string;
  private readonly jobLog: JobLog;
  private readonly now: () => Date;

  constructor(dir: string, opts: { adapter?: ProAdapter; now?: () => Date } = {}) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.dir = dir;
    this.now = opts.now ?? (() => new Date());
    this.adapter = opts.adapter ?? (PRO_ADAPTERS[0] as ProAdapter);
    this.pc = proCar();
    this.link = new SimTransport(this.pc.car);
    this.vault = new Vault(new DiskStorage(join(dir, "vault")), this.now);
    this.journalPath = join(dir, "write-journal.ndjson");
    const jobs = new Journal(join(dir, "jobs.ndjson"), this.now);
    this.jobLog = { append: (job, event, data) => void jobs.append(job, event, data) };
  }

  private get addresses(): number[] {
    return [...this.pc.car.ecus.keys()].filter((a) => a !== 0x7e0).sort((a, b) => a - b);
  }
  private get reader(): DiagClient {
    return new DiagClient(readOnly(this.link));
  }
  private clearDeps() {
    return {
      adapter: this.adapter,
      reader: this.reader,
      clearer: new ClearingClient(readOnlyExcept(this.link, [0x14])),
      vault: this.vault,
      vin: PRO_CAR_VIN,
      rows: this.rows,
      addresses: this.addresses,
      engine: PRO_ENGINE,
      log: this.jobLog,
      now: this.now,
    };
  }
  private codingDeps(): CodingDeps {
    return { adapter: this.adapter, reader: this.reader, link: this.link, vault: this.vault, vin: PRO_CAR_VIN, rows: this.rows, journalPath: this.journalPath, log: this.jobLog, now: this.now };
  }

  status() {
    return {
      stage: "simulator",
      adapter: this.adapter,
      adapters: PRO_ADAPTERS,
      writesEnabled: this.adapter.grade === "simulator",
      stageMessage: STAGE_MESSAGE,
      unfinishedWrites: openWrites(this.journalPath),
      busy: this.runner.isBusy,
      sim: { ...this.pc.state },
    };
  }

  connect(adapter: "sim" | "enet") {
    if (adapter === "enet") throw new WritesNotEnabled();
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
      const p = protectionOf(a, this.rows, SIM_MODULES);
      const hex = "0x" + a.toString(16).toUpperCase().padStart(2, "0");
      const row = this.rows.find((r) => r.address.toLowerCase() === hex.toLowerCase() && r.families.includes("F"));
      modules.push({
        address: a,
        hex,
        name: nameOf(a, this.rows),
        function: SIM_MODULES.has(a) ? "Lights. A made-up module for practice." : (row?.function ?? "Not in our module list"),
        answered: m.answered,
        faultCount: m.faults.length,
        activeCount: m.faults.filter((f) => f.active).length,
        permanentCount: m.faults.filter((f) => f.permanent).length,
        protected: p.protected,
        ...(p.reason ? { reason: p.reason } : {}),
      });
    }
    const battery = (await this.checks()).find((t) => t.id === "battery");
    return { vin: PRO_CAR_VIN, model: "BMW F30 (simulated)", adapter: this.adapter, modules, battery: battery?.detail ?? "" };
  }

  async faults(target: number) {
    const m = await readModuleFaults(this.reader, target);
    const p = protectionOf(target, this.rows, SIM_MODULES);
    return { ...m, name: nameOf(target, this.rows), protected: p.protected, ...(p.reason ? { reason: p.reason } : {}) };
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
    this.plans.delete(planId);
    return runClear(this.clearDeps(), this.runner, plan, { reason });
  }

  async codingList() {
    const out = [];
    for (const f of FEATURES) {
      const opt = PRO_SIM_PACK.coding.find((o) => o.id === f.optionId);
      let current: { raw: number; label: string } | { error: string };
      try {
        const block = await this.reader.readDataByIdentifier(f.module.address, DRL_DID);
        const raw = opt ? readField(block, opt.field) : 0;
        current = { raw, label: opt?.values?.find((v) => v.raw === raw)?.label ?? `Value ${raw}` };
      } catch {
        current = { error: "The module did not answer." };
      }
      out.push({ ...f, values: opt?.values ?? [], warnings: opt?.warnings ?? [], current });
    }
    return out;
  }

  async codingPlan(feature: string, value: number) {
    const r = await planCoding(this.codingDeps(), this.runner, feature, value);
    if (r.proposal && r.backup) this.proposals.set(r.proposal.id, { proposal: r.proposal, backup: r.backup });
    return { job: r.job, proposal: r.proposal };
  }

  async codingApply(proposalId: string, name: string) {
    const p = this.proposals.get(proposalId);
    if (!p) throw new IpcRejected("coding-apply: review the change first");
    this.proposals.delete(proposalId);
    const r = await applyCoding(this.codingDeps(), this.runner, p.proposal, p.backup, name);
    return r;
  }

  async codingUndo(backupId: string, feature: string) {
    const entry = await this.vault.load(backupId);
    if (entry.kind !== "coding-backup") throw new IpcRejected("coding-undo: that is not a coding backup");
    return undoCoding(this.codingDeps(), this.runner, feature, entry.payload as Backup);
  }

  vaultList() {
    return this.vault.list();
  }

  async recover() {
    try {
      return await recoverCoding(this.codingDeps());
    } catch (e) {
      throw new IpcRejected(plainRefusal(e));
    }
  }

  sim(a: SimArgs) {
    if (a.battery !== undefined) this.pc.state.volts = a.battery;
    if (a.ignition !== undefined) this.pc.setIgnition(a.ignition);
    if (a.engine !== undefined) this.pc.state.rpm = a.engine ? 780 : 0;
    if (a.fault === "corrupt-next-write") this.pc.car.ecus.get(0x6b)!.faults.corruptNextWrites = 1;
    if (a.fault === "none") delete this.pc.car.ecus.get(0x6b)!.faults.corruptNextWrites;
    return this.status();
  }
}

export { ADAPTATIONS };
