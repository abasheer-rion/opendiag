// The full read of a car: the engine computer over OBD, then every BMW module behind the gateway.
// It only reads. Nothing here has been tried on a real car or adapter.
//
// Sources: module addressing is docs/research/protocols.md "BMW specifics" (tester 6F1, replies on 600 + address;
// marked unverified there). Addresses swept and skipped are core/src/scan.ts. Identification numbers are
// IDENTITY_DIDS in core/src/backup.ts. No module address, identifier or code text is made up here.
import { IDENTITY_DIDS } from "../../../../core/src/backup.ts";
import { DiagClient } from "../../../../core/src/client.ts";
import { describeStatus, detailFromObd, detailFromUds, moduleLabel, obdPairs, type DtcDetail, type ListedAs, type StatusFlag } from "../../../../core/src/dtc-detail.ts";
import { parseExtendedData, parseSnapshot, readObdFreezeFrame, type ObdFreezeFrame, type UdsExtendedData, type UdsSnapshot } from "../../../../core/src/freeze.ts";
import { describeModule, type ModuleName } from "../../../../core/src/module-names.ts";
import { readReadiness, type Readiness } from "../../../../core/src/readiness.ts";
import { ENET_FULL_RANGE, scanPlan } from "../../../../core/src/scan.ts";
import { decodeSensor } from "../../../../core/src/sensors.ts";
import { parseDtcByStatusMask, readDid, readDtcByStatusMask } from "../../../../core/src/uds.ts";
import { TimeoutError, ascii, fromHex, toHex, type Bytes } from "../../../../core/src/util.ts";
import type { ModuleFamily, ModuleRow } from "../../../../core/src/vehicles.ts";
import { normalizeVin, vinProblems } from "../../../../core/src/vin.ts";
import { AdapterCannot, StillWaiting, type Adapter } from "./elm.ts";
import { scanStore, type Saved, type ScanStore } from "./history.ts";
import { NotConnected, type CarLink } from "./link.ts";

export type ScanStage = "vin" | "odometer" | "codes" | "freeze" | "readiness" | "calibration" | "modules";

export interface ScanProgress {
  stage: ScanStage;
  /** Addresses tried and to try, during "modules". */
  done: number;
  total: number;
  found: number;
  /** The module being read. */
  module?: string;
}

export interface EngineRead {
  /** null: the list was not answered, which is not the same as empty. */
  stored: DtcDetail[] | null;
  pending: DtcDetail[] | null;
  permanent: DtcDetail[] | null;
  /** null: the car reported no freeze frame, or did not answer. */
  freeze: ObdFreezeFrame | null;
  readiness: { sinceClear: Readiness; thisDrive?: Readiness } | null;
  calibrationIds: string[] | null;
  /** Calibration verification numbers, hex. */
  cvns: string[] | null;
  /** Mode 01 numbers the engine computer says it has. */
  supportedPids: number[] | null;
}

export interface Identification {
  did: number;
  name: keyof typeof IDENTITY_DIDS;
  hex: string;
  /** Only when every byte is printable text. */
  text?: string;
}

export interface FaultRecords<T> {
  /** Everything after the 59 byte, exactly as sent. */
  rawHex: string;
  /** What core can split out of it; absent when it cannot. */
  decoded?: T;
}

export interface ModuleFault extends DtcDetail {
  /** All eight status bits. */
  bits: StatusFlag[];
  /** null: the module did not give it. */
  snapshot: FaultRecords<UdsSnapshot> | null;
  extended: FaultRecords<UdsExtendedData> | null;
}

export interface ModuleRead {
  address: number;
  label: string;
  name?: ModuleName;
  identification: Identification[];
  /** null: the fault list was not answered. */
  faults: ModuleFault[] | null;
  /** Codes whose status shows no failure, only checks not yet run. Listed, not counted as faults. */
  notRun: DtcDetail[];
  errors: string[];
}

export type ModulesStatus =
  | "not-reached"
  | "reading"
  | "done"
  /** Stopped part way: cancel, unplug, or the car went quiet. */
  | "partial"
  /** The adapter refused the commands for BMW addressing. */
  | "adapter-cannot"
  /** The car is not on 500 kbit/s CAN. */
  | "not-can-500"
  | "none-answered";

export type Odometer = { km: number } | { km: null; why: "not-supported" | "no-answer" };

export interface ScanRecord {
  version: 1;
  id: string;
  started: string;
  finished?: string;
  /** "incomplete" is a checkpoint: a scan found like that was cut off, for example by closing the tab. */
  outcome: "incomplete" | "complete" | "cancelled" | "unplugged" | "failed";
  simulated: boolean;
  adapter: string;
  vin: string | null;
  odometer: Odometer;
  engine: EngineRead;
  modules: { status: ModulesStatus; probed: number; total: number; list: ModuleRead[] };
  errors: string[];
}

export interface ScanOptions {
  signal?: AbortSignal;
  onProgress?: (p: ScanProgress, record: ScanRecord) => void;
  /** Module addresses to try. Default: 0x00 to 0xEF. */
  addresses?: readonly number[];
  /** Name table rows and the car's family, for module names. */
  rows?: readonly ModuleRow[];
  family?: ModuleFamily;
  store?: ScanStore;
  now?: () => Date;
}

class Cancelled extends Error {}

/** False: the car gave nothing at all, so the scan is not worth keeping. */
export const readAnything = (r: ScanRecord): boolean =>
  r.vin !== null || r.odometer.km !== null || Object.values(r.engine).some((v) => v !== null) || r.modules.list.length > 0;

/** Adapter wait for one module, in steps of 4 ms. */
const MODULE_WAIT = 0x64;
/** Any of these status bits means the check has failed at some point, or a lamp is asked for. */
const FAILED_BITS = 0x01 | 0x02 | 0x04 | 0x08 | 0x20 | 0x80;

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const printable = (b: Bytes) => b.length > 0 && b.every((x) => x === 0 || (x >= 0x20 && x < 0x7f));
const tryOr = <T>(f: () => T): T | undefined => {
  try {
    return f();
  } catch {
    return undefined;
  }
};

export function fullScan(link: CarLink, options: ScanOptions = {}): Promise<{ record: ScanRecord } & Saved> {
  return link.run("scan", (a) => scan(link, a, options));
}

async function scan(link: CarLink, a: Adapter, { signal, onProgress, addresses, rows, family, store = scanStore, now = () => new Date() }: ScanOptions) {
  const plan = addresses ?? scanPlan("enet", { range: ENET_FULL_RANGE }).addresses;
  const state = link.getState();
  const record: ScanRecord = {
    version: 1,
    id: crypto.randomUUID(),
    started: now().toISOString(),
    outcome: "incomplete",
    simulated: state.simulated,
    adapter: a.banner,
    vin: null,
    odometer: { km: null, why: "no-answer" },
    engine: { stored: null, pending: null, permanent: null, freeze: null, readiness: null, calibrationIds: null, cvns: null, supportedPids: null },
    modules: { status: "not-reached", probed: 0, total: plan.length, list: [] },
    errors: [],
  };
  let saved: Saved = { saved: false, dropped: 0 };
  let dropped = 0;
  const write = store.writer();
  const save = () => {
    // An empty scan must not push an older one out.
    if (!readAnything(record)) return;
    saved = write(record);
    dropped += saved.dropped;
  };
  const check = () => {
    if (a.lost) throw new NotConnected();
    if (signal?.aborted) throw new Cancelled();
  };
  const tell = (stage: ScanStage, module?: string) => {
    check();
    onProgress?.({ stage, done: record.modules.probed, total: record.modules.total, found: record.modules.list.length, ...(module ? { module } : {}) }, record);
    check();
  };

  /** Ask one thing. A refusal or silence is undefined; a lost link or cancel ends the scan. */
  const ask = async (ecu: { obd: number } | { module: number }, bytes: Bytes, errors: string[], what: string): Promise<Bytes | undefined> => {
    check();
    try {
      const r = await a.request(ecu, bytes);
      check();
      return r[0] === 0x7f ? undefined : r;
    } catch (e) {
      check();
      if (e instanceof AdapterCannot) throw e;
      if (!(e instanceof TimeoutError)) errors.push(`${what}: ${why(e)}`);
      return undefined;
    }
  };
  /** The same, for the core readers that make several requests. */
  const attempt = async <T>(job: () => Promise<T>, what: string): Promise<T | undefined> => {
    check();
    try {
      const r = await job();
      check();
      return r;
    } catch (e) {
      check();
      if (!(e instanceof TimeoutError)) record.errors.push(`${what}: ${why(e)}`);
      return undefined;
    }
  };

  const ENGINE = { obd: 0x7e0 };
  const readEngine = async () => {
    const obd = a.transport("obd");
    tell("vin");
    const v = await ask({ obd: 0x7df }, Uint8Array.of(0x09, 0x02), record.errors, "VIN");
    if (v && v[1] === 0x02) {
      const vin = normalizeVin(ascii(v.subarray(2)).slice(-17));
      if (!vinProblems(vin).length) record.vin = vin;
    }
    save();

    tell("odometer");
    record.engine.supportedPids = (await attempt(() => new DiagClient(obd).supportedPids(ENGINE.obd), "supported values")) ?? null;
    if (record.engine.supportedPids && !record.engine.supportedPids.includes(0xa6)) record.odometer = { km: null, why: "not-supported" };
    else if (record.engine.supportedPids) {
      const r = await ask(ENGINE, Uint8Array.of(0x01, 0xa6), record.errors, "odometer");
      const km = r && r[1] === 0xa6 ? decodeSensor(0xa6, r.subarray(2))?.value : undefined;
      if (km !== undefined) record.odometer = { km };
    }

    tell("codes");
    const lists: readonly (readonly [number, ListedAs])[] = [[0x03, "stored"], [0x07, "pending"], [0x0a, "permanent"]];
    for (const [mode, kind] of lists) {
      const r = await ask(ENGINE, Uint8Array.of(mode), record.errors, `${kind} codes`);
      if (r) record.engine[kind] = obdPairs(r.subarray(1)).map(([hi, lo]) => detailFromObd(hi, lo, kind, moduleLabel(ENGINE.obd)));
    }
    save();

    tell("freeze");
    record.engine.freeze = (await attempt(() => readObdFreezeFrame(obd, ENGINE.obd), "freeze frame")) ?? null;
    tell("readiness");
    record.engine.readiness = (await attempt(() => readReadiness(obd, ENGINE.obd), "readiness")) ?? null;

    tell("calibration");
    // 09 04 sends 16-byte texts, 09 06 sends 4-byte numbers, each after a count byte.
    const items = async (pid: number, size: number) => {
      const r = await ask(ENGINE, Uint8Array.of(0x09, pid), record.errors, "calibration");
      if (!r || r[1] !== pid) return null;
      const body = r.subarray(3);
      return Array.from({ length: Math.floor(body.length / size) }, (_, i) => body.subarray(i * size, (i + 1) * size));
    };
    record.engine.calibrationIds = (await items(0x04, 16))?.map((b) => ascii(b).trim()) ?? null;
    record.engine.cvns = (await items(0x06, 4))?.map((b) => toHex(b, "")) ?? null;
    save();
  };

  const readModule = async (address: number) => {
    const ecu = { module: address };
    const named = rows ? describeModule(address, rows, family) : undefined;
    const m: ModuleRead = { address, label: named?.label ?? moduleLabel(address), ...(named ? { name: named } : {}), identification: [], faults: null, notRun: [], errors: [] };
    record.modules.list.push(m);
    tell("modules", m.label);
    for (const [name, did] of Object.entries(IDENTITY_DIDS) as [keyof typeof IDENTITY_DIDS, number][]) {
      const r = await ask(ecu, readDid(did), m.errors, name);
      if (!r || r.length < 4 || ((r[1]! << 8) | r[2]!) !== did) continue;
      const value = r.subarray(3);
      m.identification.push({ did, name, hex: toHex(value), ...(printable(value) ? { text: ascii(value).trim() } : {}) });
    }
    const list = await ask(ecu, readDtcByStatusMask(0xff), m.errors, "faults");
    const dtcs = list && tryOr(() => parseDtcByStatusMask(list.subarray(1)).dtcs);
    if (!dtcs) return;
    m.faults = [];
    for (const d of dtcs) {
      const code = fromHex(d.raw).subarray(0, 3);
      const detail = detailFromUds(Uint8Array.of(...code, d.status ?? 0), moduleLabel(address));
      if (((d.status ?? 0) & FAILED_BITS) === 0) {
        m.notRun.push(detail);
        continue;
      }
      const fault: ModuleFault = { ...detail, bits: describeStatus(detail.status!), snapshot: null, extended: null };
      m.faults.push(fault);
      tell("modules", m.label);
      const snap = await ask(ecu, Uint8Array.of(0x19, 0x04, ...code, 0xff), m.errors, `snapshot ${detail.udsHex}`);
      if (snap) {
        const decoded = tryOr(() => parseSnapshot(snap.subarray(1)));
        fault.snapshot = { rawHex: toHex(snap.subarray(1)), ...(decoded ? { decoded } : {}) };
      }
      const ext = await ask(ecu, Uint8Array.of(0x19, 0x06, ...code, 0xff), m.errors, `extended data ${detail.udsHex}`);
      if (ext) {
        const decoded = tryOr(() => parseExtendedData(ext.subarray(1), 0xff));
        fault.extended = { rawHex: toHex(ext.subarray(1)), ...(decoded ? { decoded } : {}) };
      }
    }
  };

  /** Any answer, a refusal too, means something is at that address. */
  const present = async (address: number): Promise<boolean> => {
    try {
      await a.request({ module: address }, Uint8Array.of(0x3e, 0x00));
      return true;
    } catch (e) {
      if (e instanceof StillWaiting) return true;
      if (e instanceof TimeoutError) return false;
      throw e;
    }
  };

  const readModules = async () => {
    const protocol = await a.protocol().catch(() => undefined);
    check();
    if (protocol !== "6") {
      record.modules.status = "not-can-500";
      return;
    }
    record.modules.status = "reading";
    let failures = 0;
    try {
      await a.wait(MODULE_WAIT);
      for (const address of plan) {
        tell("modules");
        try {
          const there = await present(address);
          check();
          if (there) {
            await readModule(address);
            save();
          }
          failures = 0;
        } catch (e) {
          check();
          if (e instanceof AdapterCannot || e instanceof NotConnected || e instanceof Cancelled) throw e;
          record.errors.push(`module ${moduleLabel(address)}: ${why(e)}`);
          // Ignition off or a dead adapter: every further address would fail the same way.
          if (++failures >= 3) {
            record.modules.status = "partial";
            return;
          }
        }
        record.modules.probed++;
      }
      const first = record.modules.list[0];
      if (!first) record.modules.status = "none-answered";
      else if (await present(first.address)) record.modules.status = "done";
      else {
        record.modules.status = "partial";
        record.errors.push("Modules that answered earlier stopped answering, so later ones may have been missed.");
      }
    } catch (e) {
      if (!(e instanceof AdapterCannot)) throw e;
      record.modules.status = "adapter-cannot";
      record.errors.push(e.message);
    }
  };

  try {
    await a.plain();
    await readEngine();
    await readModules();
    record.outcome = "complete";
  } catch (e) {
    if (record.modules.status === "reading") record.modules.status = "partial";
    // Disconnect, sign-out and leaving the page are someone stopping it, not a pulled plug.
    const ended = link.getState().ended;
    record.outcome = e instanceof Cancelled ? "cancelled" : !a.lost ? "failed" : ended && ended !== "unplugged" ? "cancelled" : "unplugged";
    if (record.outcome === "failed") record.errors.push(why(e));
  } finally {
    // Leave the adapter as the next page expects it.
    if (!a.lost) {
      await a.plain().catch(() => undefined);
      await a.wait(0x32).catch(() => undefined);
    }
  }
  record.finished = now().toISOString();
  save();
  return { record, saved: saved.saved, dropped };
}
