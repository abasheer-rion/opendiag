import {
  DEMO_CAR_CODING_MODULE,
  DEMO_CAR_ENGINE,
  DEMO_CAR_ORDER_DID,
  DEMO_PACK,
  DiagClient,
  NegativeResponse,
  SimTransport,
  blockBytes,
  chassisFromOrder,
  createBackup,
  decodeOption,
  decodeVin,
  demoCar,
  describeModule,
  diffBackups,
  parseVehicleOrder,
  readObdFreezeFrame,
  readReadiness,
  readObdDtcDetails,
  readUdsDtcDetails,
  readOnly,
  verifyBackupHash,
 sensorsFrom,
} from "./core.ts";
import type { Sensor, Backup, ChassisRow, DidDiff, DiagTransport, DtcDetail, ModuleName, ModuleTableRow, OrderChassis, SaCodeRow, VehicleOrder } from "./core.ts";
import MODULE_TABLE from "../../../core/data/vehicles/bmw-modules.json" with { type: "json" };
import CHASSIS_TABLE from "../../../core/data/vehicles/bmw-chassis.json" with { type: "json" };
import SA_CODES from "../../../core/data/vehicles/bmw-sa-codes.json" with { type: "json" };
import { faultText } from "./dtc-text.ts";
import type { DiagSource, OrderResult } from "./source.ts";
import type { FaultText } from "./dtc-text.ts";

/** The engine module of the simulated car (BMW-style logical address). */
export const ENGINE = DEMO_CAR_ENGINE;
/** The module of the simulated car that holds the made-up coding block (and the made-up order). */
export const BODY = DEMO_CAR_CODING_MODULE;

/** The demo car is an F-series style car, so module names are narrowed to the F family. */
export const moduleName = (address: number): ModuleName => describeModule(address, MODULE_TABLE as unknown as ModuleTableRow[], "F");

const LIVE_PIDS = [0x0c, 0x0d, 0x05, 0x42, 0x04, 0x11, 0x0f];

export interface ModuleRow {
  address: number;
  name: string;
  safetyCritical: boolean;
  faultCount: number;
  /** The module answered the scan but would not list its faults. faultCount is 0 then, not "none". */
  faultsUnreadable?: boolean;
  /** The owner unticked this module, so its faults were not asked for. */
  skipped?: boolean;
}

/** Scan progress: first the addresses are tried, then each module that answered is asked for its faults. */
export interface ScanProgress {
  phase: "addresses" | "faults";
  done: number;
  total: number;
  found: number;
  /** Modules already read, shown while the rest are still being looked for. */
  rows?: ModuleRow[];
}

export interface VinFact {
  label: string;
  value: string;
  sub?: string;
}

export interface OrderSummary {
  /** Always says this is made up. */
  origin: string;
  typeKey: string;
  build: string;
  chassis: { code: string; models: string; years: string; confidence: string; basis: string[] }[];
  options: { code: string; text: string }[];
  notes: string[];
  layoutNote: string;
}

export interface FaultRow {
  address: number;
  code: string;
  kind: "stored" | "pending" | "permanent";
  info: FaultText | undefined;
  /** Hex bytes as the module sent them (code and failure type). */
  rawHex: string;
  /** What the car's status byte says, in plain words (only the bits that are set). */
  statusLines: string[];
}

export interface FreezeRow {
  name: string;
  value: string;
}

export interface MonitorRow {
  name: string;
  state: "complete" | "not finished";
}

export interface ReadinessSummary {
  lampOn: boolean;
  storedFaultCount: number;
  monitors: MonitorRow[];
}

export interface LiveRow {
  pid: number;
  name: string;
  /** For the screen, with its unit. */
  value: string;
  /** For gauges and recording. */
  number: number;
}

export interface SettingRow {
  label: string;
  value: string;
  checksumOk: boolean | undefined;
}

export interface Comparison {
  diffs: DidDiff[];
  /** Settings (decoded with the demo pack) whose value differs between the two backups. */
  settings: { label: string; before: string; after: string }[];
}

export interface BackupCheck {
  /** The saved file still matches its own check code. */
  hashOk: boolean;
  /** The car's block right now is identical to the saved one. */
  matchesCar: boolean;
}

export const hexAddr = (a: number): string => "0x" + a.toString(16).toUpperCase().padStart(2, "0");

export function backupLabel(b: Backup): string {
  return `${moduleName(b.module_addr).label} · ${b.created_utc.slice(0, 16).replace("T", " ")}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Live numbers as plain text: whole rpm and speed, one decimal for the rest. */
export function liveText(pid: number, value: number, unit: string): string {
  const whole = pid === 0x0c || pid === 0x0d || pid === 0x05;
  return `${whole ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

/** Read a vehicle order text with our own option table. The VIN only helps pick a chassis. */
export function orderFromText(text: string | Uint8Array, vin: string): { order: VehicleOrder; chassis: OrderChassis } {
  const order = parseVehicleOrder(text, { codes: SA_CODES as unknown as SaCodeRow[], chassisCodes: (CHASSIS_TABLE as unknown as ChassisRow[]).map((r) => r.code) });
  return { order, chassis: chassisFromOrder(order, { vin }, CHASSIS_TABLE as unknown as ChassisRow[]) };
}

export function summarizeOrder(order: VehicleOrder, ch: OrderChassis, origin: string): OrderSummary {
  const b = order.buildDate;
  return {
    origin,
    typeKey: order.typeKey ? `${order.typeKey} (meaning unknown)` : "none",
    build: b ? `${MONTHS[b.month - 1]} ${b.year}` : "not in the order",
    chassis: ch.candidates.map((c) => ({
      code: c.code,
      models: c.models.join(", "),
      years: `${c.years.from} to ${c.years.to ?? "now"}`,
      confidence: c.confidence,
      basis: c.basis,
    })),
    options: order.options.map((o) => ({ code: o.code, text: o.description ?? "no description in our table" })),
    notes: [...ch.notes, ...order.warnings, ...order.errors],
    layoutNote: order.layoutNote,
  };
}

export function vinFactsOf(d: ReturnType<typeof decodeVin>, first: OrderSummary["chassis"][number] | undefined): VinFact[] {
  if (!d.ok) return [{ label: "Decode", value: "not possible", sub: d.problems.join("; ") }];
  const y = d.modelYear;
  return [
    { label: "Maker", value: d.maker ? d.maker.manufacturer : `unknown code ${d.wmi}`, ...(d.maker ? { sub: `${d.maker.make}, ${d.maker.vehicleType}` } : {}) },
    { label: "Model year", value: y.candidates.length ? String(y.usRuleYear ?? y.candidates.join(" or ")) : "not encoded", sub: y.note },
    { label: "Check digit", value: d.checkDigit.matches ? "matches" : "does not match", sub: d.checkDigit.note },
    first
      ? { label: "Chassis candidate", value: first.code, sub: `${first.models}, ${first.years}. From the order text, ${first.confidence} confidence. The VIN alone does not give it.` }
      : { label: "Chassis", value: "not known", sub: "The VIN does not give the BMW chassis code here." },
  ];
}

export function faultRowFromDetail(address: number, d: DtcDetail): FaultRow {
  const names = d.flags.filter((f) => f.set).map((f) => f.name);
  const kind = names.includes("pending") && !names.includes("confirmed") ? "pending" : "stored";
  return {
    address,
    code: d.code,
    kind,
    info: faultText(d.code),
    rawHex: d.udsHex ?? d.rawHex,
    statusLines: d.flags.filter((f) => f.set).map((f) => f.line),
  };
}

export interface SessionOptions {
  /** Clock in ms for the simulated car's moving numbers. Tests pass a fixed one. */
  clock?: () => number;
}

/** Everything the screens need, over the built-in simulator. Every request goes through the read-only guard. */
export class SimSession implements DiagSource {
  readonly label = "SIMULATED: demo car";
  readonly scanned = "addresses 0x00 to 0x7F were tried";
  readonly kind = "browser-sim" as const;
  readonly caps = { live: true, readiness: true, settings: true, backups: true } as const;
  readonly backups: Backup[] = [];
  /** Exposed so tests can prove writes are refused. */
  transport: DiagTransport;
  private client: DiagClient;
  private ambient = 1;
  private readonly clock: () => number;
  private readonly startedAt: number;

  constructor(opts: SessionOptions = {}) {
    this.clock = opts.clock ?? Date.now;
    this.startedAt = this.clock();
    this.transport = this.build();
    this.client = new DiagClient(this.transport);
  }

  private build(): DiagTransport {
    return readOnly(new SimTransport(demoCar({ ambient: this.ambient, clock: this.clock, startedAt: this.startedAt })));
  }

  /** Simulator only: pretend the owner changed ambient light in the car's own menu (0..2), so two backups can differ. */
  simulateAmbient(value: number): void {
    this.ambient = value;
    this.transport = this.build();
    this.client = new DiagClient(this.transport);
  }

  get ambientValue(): number {
    return this.ambient;
  }

  get sim(): SimSession {
    return this;
  }

  async disconnect(): Promise<void> {}

  async readVin(): Promise<string> {
    return this.client.readVinUds(ENGINE);
  }

  async order(): Promise<OrderResult> {
    return { ok: true, summary: await this.orderSummary() };
  }

  /** What the car's made-up order says, joined with the VIN. Simulator only: the real method is unconfirmed. */
  async orderSummary(): Promise<OrderSummary> {
    const raw = await this.client.readDataByIdentifier(BODY, DEMO_CAR_ORDER_DID);
    const { order, chassis } = orderFromText(raw, await this.readVin());
    return summarizeOrder(order, chassis, "Made-up order from the simulator. The real read method is unconfirmed.");
  }

  /** What the VIN alone says, decoded on this device. Nothing is sent anywhere. */
  async vinFacts(): Promise<VinFact[]> {
    const vin = await this.readVin();
    const d = decodeVin(vin);
    if (!d.ok) return vinFactsOf(d, undefined);
    return vinFactsOf(d, (await this.orderSummary()).chassis[0]);
  }

  async scan(onProgress?: (p: ScanProgress) => void): Promise<ModuleRow[]> {
    const list: number[] = [];
    for (let a = 0x00; a <= 0x7f; a++) list.push(a);
    const alive = await this.client.scanUds(list);
    const rows: ModuleRow[] = [];
    onProgress?.({ phase: "faults", done: 0, total: alive.length, found: alive.length });
    for (const address of alive) {
      const dtcs = await this.client.readUdsDtcs(address);
      const n = moduleName(address);
      rows.push({ address, name: n.label, safetyCritical: n.safetyCritical, faultCount: dtcs.length });
      onProgress?.({ phase: "faults", done: rows.length, total: alive.length, found: alive.length });
    }
    return rows;
  }

  async faults(address: number): Promise<FaultRow[]> {
    const rows = await readUdsDtcDetails(this.transport, address);
    return rows.map((d) => faultRowFromDetail(address, d));
  }

  /** Permanent emissions codes from the engine module (OBD-II mode 0x0A). Read only. */
  async permanent(): Promise<FaultRow[]> {
    const rows = await readObdDtcDetails(this.transport, ENGINE);
    return rows.filter((d) => d.listedAs === "permanent").map((d) => ({ ...faultRowFromDetail(ENGINE, d), kind: "permanent" as const }));
  }

  /** Values saved when the fault happened (engine module only, OBD-II freeze frame). Empty when none match this code. */
  async freezeFrame(address: number, code: string): Promise<FreezeRow[]> {
    if (address !== ENGINE) return [];
    const f = await readObdFreezeFrame(this.transport, address);
    if (!f || f.dtc !== code) return [];
    return f.values.map((v) => ({ name: v.name, value: liveText(v.pid, v.value, v.unit) }));
  }

  /** Readiness monitors from the engine module. Information only. */
  async readiness(): Promise<ReadinessSummary> {
    const r = (await readReadiness(this.transport, ENGINE)).sinceClear;
    return {
      lampOn: r.lampOn,
      storedFaultCount: r.storedFaultCount,
      monitors: r.monitors.filter((m) => m.available).map((m) => ({ name: m.name, state: m.complete ? "complete" : "not finished" })),
    };
  }

  async sensors(): Promise<Sensor[]> {
    return sensorsFrom(await this.client.supportedPids(ENGINE));
  }

  async live(pids: readonly number[] = LIVE_PIDS): Promise<LiveRow[]> {
    const rows: LiveRow[] = [];
    for (const pid of pids) {
      try {
        const v = await this.client.readPid(pid, ENGINE);
        if (v) rows.push({ pid, name: v.name, value: liveText(pid, v.value, v.unit), number: v.value });
      } catch (e) {
        if (!(e instanceof NegativeResponse)) throw e;
      }
    }
    return rows;
  }

  /** Current coding values from the car, decoded with the demo pack. null: this module has no coding block. */
  async settings(address: number): Promise<SettingRow[] | null> {
    const rows: SettingRow[] = [];
    for (const did of new Set(DEMO_PACK.coding.map((o) => o.block.did))) {
      let block: Uint8Array;
      try {
        block = await this.client.readDataByIdentifier(address, did);
      } catch (e) {
        if (e instanceof NegativeResponse) return null;
        throw e;
      }
      for (const o of DEMO_PACK.coding.filter((x) => x.block.did === did)) {
        const d = decodeOption(o, block);
        rows.push({ label: d.label, value: d.value ?? `raw ${d.raw}`, checksumOk: d.integrity?.ok });
      }
    }
    return rows;
  }

  async makeBackup(address = BODY): Promise<Backup> {
    const blocks = [...new Set(DEMO_PACK.coding.map((o) => o.block.did))].map((did) => {
      const length = DEMO_PACK.coding.find((o) => o.block.did === did)?.block.length;
      return length === undefined ? { did } : { did, length };
    });
    const b = await createBackup(this.client, { target: address, blocks, pack: DEMO_PACK.pack_id });
    if (!(await verifyBackupHash(b))) throw new Error("backup check code does not match");
    this.backups.push(b);
    return b;
  }

  /** Check a saved backup: its own check code, and whether the car still has the same block. Reads only. */
  async verifyBackup(b: Backup): Promise<BackupCheck> {
    const hashOk = await verifyBackupHash(b);
    let matchesCar = true;
    for (const rec of b.dids) {
      if (!DEMO_PACK.coding.some((o) => o.block.did === rec.did)) continue;
      const now = await this.client.readDataByIdentifier(b.module_addr, rec.did);
      const saved = blockBytes(b, rec.did);
      if (!saved || saved.length !== now.length || saved.some((x, i) => x !== now[i])) matchesCar = false;
    }
    return { hashOk, matchesCar };
  }

  compare(a: Backup, b: Backup): Comparison {
    const settings: Comparison["settings"] = [];
    for (const o of DEMO_PACK.coding) {
      const x = blockBytes(a, o.block.did);
      const y = blockBytes(b, o.block.did);
      if (!x || !y) continue;
      const da = decodeOption(o, x);
      const db = decodeOption(o, y);
      if (da.raw !== db.raw) {
        settings.push({ label: o.label, before: da.value ?? `raw ${da.raw}`, after: db.value ?? `raw ${db.raw}` });
      }
    }
    return { diffs: diffBackups(a, b), settings };
  }
}

