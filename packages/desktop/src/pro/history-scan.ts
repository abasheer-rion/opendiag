import { createHash } from "node:crypto";
import { NegativeResponse, TimeoutError } from "../../../core/src/index.ts";
import type { DiagClient } from "../../../core/src/index.ts";
import { readModuleFaults } from "../../../core/src/pro/index.ts";
import type { CodingObservation, FaultEntry, ModuleEntry, ModuleFaults, OdometerReading, ScanBody, ScanTrigger } from "../../../core/src/pro/index.ts";
import { ascii } from "../../../core/src/util.ts";

/**
 * Reads the car for the history and returns what it found. Look only: it uses the reader it is given, which is the read-only link,
 * and asks for fault lists (0x19), four identity blocks (0x22), one standard mileage value (mode 01, value A6) and the coding blocks
 * the app already knows about (0x22). It sends nothing else and cannot be handed a link that writes.
 */

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
/** Identity blocks kept per module: part number, software number, hardware number and software version texts. */
const IDENT: readonly [string, number][] = [["F187", 0xf187], ["F189", 0xf189], ["F191", 0xf191], ["F195", 0xf195]];
/** The standard odometer value (SAE J1979 mode 01, value A6), asked of the engine computer. A car that does not list it says "unknown". */
export const ODOMETER_PID = 0xa6;
const MAX_KM = 10_000_000;

export interface ScanInput {
  reader: DiagClient;
  addresses: readonly number[];
  nameOf(address: number): string;
  trigger: ScanTrigger;
  /** Where the odometer question goes. */
  engine: number;
  /** Coding blocks to note a fingerprint of. */
  coding: readonly { address: number; did: number }[];
  /** Read the snapshot and extended records of every code too. */
  records: boolean;
  jobId?: string;
  /** A snapshot around a job: fault lists and coding fingerprints only. No identifier or mileage questions, so the job's own traffic stays easy to read. */
  light?: boolean;
  /** Fault lists the caller already read, so they are not read twice. */
  have?: ReadonlyMap<number, ModuleFaults>;
}

export function faultEntry(f: ModuleFaults["faults"][number]): FaultEntry {
  return {
    code: f.code,
    raw: f.raw,
    status: f.status,
    statusHex: `0x${hex2(f.status)}`,
    flags: [...f.flags],
    active: f.active,
    pending: f.pending,
    permanent: f.permanent,
    text: f.text,
    ...(f.snapshotHex ? { snapshotHex: f.snapshotHex } : {}),
    ...(f.extendedHex ? { extendedHex: f.extendedHex } : {}),
    ...(f.source ? { source: f.source } : {}),
  };
}

async function identOf(reader: DiagClient, address: number): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [id, did] of IDENT) {
    try {
      const b = await reader.readDataByIdentifier(address, did);
      const text = ascii(b).replace(/[^\x20-\x7e]/g, "").trim().slice(0, 40);
      if (text) out[id] = text;
    } catch (e) {
      if (!(e instanceof NegativeResponse) && !(e instanceof TimeoutError)) throw e;
    }
  }
  return out;
}

export async function readOdometer(reader: DiagClient, engine: number): Promise<OdometerReading> {
  try {
    const v = await reader.readPid(ODOMETER_PID, engine);
    if (v && Number.isFinite(v.value) && v.value >= 0 && v.value <= MAX_KM) return { status: "read", km: Math.round(v.value * 10) / 10, module: engine, source: "standard mileage value (mode 01, A6) from the engine computer" };
    return { status: "unknown", why: "The car did not give a usable mileage reading." };
  } catch (e) {
    if (e instanceof NegativeResponse || e instanceof TimeoutError) return { status: "unknown", why: "The car did not give a mileage reading. Not every car lists this value." };
    return { status: "unknown", why: "The mileage could not be read." };
  }
}

export const sha256Bytes = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

export async function readCodingMarks(reader: DiagClient, coding: ScanInput["coding"]): Promise<{ coding: CodingObservation[]; unread: ScanBody["codingUnread"] }> {
  const out: CodingObservation[] = [];
  const unread: ScanBody["codingUnread"] = [];
  for (const t of coding) {
    try {
      const b = await reader.readDataByIdentifier(t.address, t.did);
      out.push({ address: t.address, did: t.did, sha256: sha256Bytes(b), length: b.length });
    } catch (e) {
      if (e instanceof NegativeResponse || e instanceof TimeoutError) unread.push({ address: t.address, did: t.did, why: "the module did not give it" });
      else unread.push({ address: t.address, did: t.did, why: "could not be read" });
    }
  }
  return { coding: out, unread };
}

/** A full read of the car. A module or a link that fails is noted, never turned into "no codes". */
export async function readScan(i: ScanInput): Promise<ScanBody> {
  const modules: ModuleEntry[] = [];
  const notRead: ScanBody["notRead"] = [];
  let complete = true;
  let lost = false;
  for (const address of i.addresses) {
    if (lost) {
      notRead.push({ address, why: "the link was lost earlier in this scan" });
      continue;
    }
    try {
      const m = i.have?.get(address) ?? (await readModuleFaults(i.reader, address, { records: i.records }));
      const e: ModuleEntry = { address, hex: `0x${hex2(address)}`, name: i.nameOf(address), answered: m.answered, ident: m.answered && !i.light ? await identOf(i.reader, address) : {}, faults: m.faults.map(faultEntry) };
      if (m.rawHex !== undefined) e.rawHex = m.rawHex;
      if (m.availability !== undefined) e.availability = m.availability;
      if (!m.answered) complete = false;
      modules.push(e);
    } catch {
      lost = true;
      complete = false;
      notRead.push({ address, why: "the link was lost while reading it" });
    }
  }
  const odometer = i.light ? ({ status: "unknown", why: "Not asked in a snapshot taken around a job." } as OdometerReading) : lost ? ({ status: "unknown", why: "The link was lost before the mileage could be read." } as OdometerReading) : await readOdometer(i.reader, i.engine);
  const marks = lost ? { coding: [], unread: i.coding.map((c) => ({ ...c, why: "the link was lost" })) } : await readCodingMarks(i.reader, i.coding);
  return { scanId: crypto.randomUUID(), trigger: i.trigger, complete, ...(i.jobId ? { jobId: i.jobId } : {}), odometer, modules, notRead, coding: marks.coding, codingUnread: marks.unread };
}
