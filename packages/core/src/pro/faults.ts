import { DiagClient } from "../client.ts";
import { decodeStatus } from "../dtc.ts";
import { explainCode } from "../dtc-text.ts";
import { expectPositive } from "../uds.ts";
import { toHex } from "../util.ts";
import { NegativeResponse } from "../uds.ts";
import { TimeoutError } from "../util.ts";

export interface FaultRow {
  code: string;
  raw: string;
  status: number;
  flags: string[];
  active: boolean;
  pending: boolean;
  /** Emissions code the car's own computer keeps until it passes its own tests. Never clearable. */
  permanent: boolean;
  text: string;
  textKnown: boolean;
  /** Saved copies of the extra records, so a clear loses nothing. */
  snapshotHex?: string;
  extendedHex?: string;
  /** `uds` came from the module's own 0x19 list. `obd-permanent` is a code the engine computer keeps in its emissions list. */
  source?: "uds" | "obd-permanent";
}

export interface ModuleFaults {
  address: number;
  answered: boolean;
  faults: FaultRow[];
  /** The module's 0x19 reply after the 0x59 byte, upper-case hex with spaces, exactly as it came. Empty when it did not answer. */
  rawHex?: string;
  /** The status bits this module says it can report (the byte after the sub-function). */
  availability?: number;
}

const isPowertrain = (code: string) => code.startsWith("P");

async function record(c: DiagClient, address: number, sub: number, raw: string): Promise<string | undefined> {
  const req = Uint8Array.of(0x19, sub, ...(raw.match(/../g) ?? []).map((h) => parseInt(h, 16)), 0xff);
  try {
    return toHex(expectPositive(0x19, await c.transport.request(address, req, 600)), "");
  } catch (e) {
    if (e instanceof NegativeResponse || e instanceof TimeoutError) return undefined;
    throw e;
  }
}

/** Reads one module's fault memory. A silent module is `answered: false`, never an empty list. */
export async function readModuleFaults(c: DiagClient, address: number, opts: { records?: boolean } = {}): Promise<ModuleFaults> {
  let dtcs;
  let rawHex = "";
  let availability = 0;
  try {
    const r = await c.readUdsDtcsRaw(address, 0xff);
    dtcs = r.dtcs;
    rawHex = toHex(r.body);
    availability = r.availability;
  } catch (e) {
    if (e instanceof TimeoutError || e instanceof NegativeResponse) return { address, answered: false, faults: [] };
    throw e;
  }
  // The emissions "permanent" list comes from the engine computer only.
  let permanent = new Set<string>();
  if (address === 0x12 || address === 0x7e0 || dtcs.some((d) => isPowertrain(d.code))) {
    try {
      permanent = new Set((await c.readObdDtcs(address)).permanent);
    } catch {
      permanent = new Set();
    }
  }
  const faults: FaultRow[] = [];
  for (const d of dtcs) {
    const status = d.status ?? 0;
    const m = explainCode(d.code);
    const row: FaultRow = {
      code: d.code,
      raw: d.raw,
      status,
      flags: decodeStatus(status),
      active: (status & 0x01) !== 0,
      pending: (status & 0x04) !== 0,
      permanent: permanent.has(d.code),
      source: "uds",
      text: m?.text ?? "No plain-English line for this code yet.",
      textKnown: m?.known === true,
    };
    if (opts.records) {
      const s = await record(c, address, 0x04, d.raw);
      const x = await record(c, address, 0x06, d.raw);
      if (s) row.snapshotHex = s;
      if (x) row.extendedHex = x;
    }
    faults.push(row);
  }
  // Permanent codes stay in the engine computer after a clear, so they are listed even when the plain list is empty.
  for (const code of permanent) {
    if (faults.some((f) => f.code === code)) continue;
    const m = explainCode(code);
    faults.push({ code, raw: code, status: 0, flags: ["permanent"], active: false, pending: false, permanent: true, source: "obd-permanent", text: m?.text ?? "No plain-English line for this code yet.", textKnown: m?.known === true });
  }
  return { address, answered: true, faults, rawHex, availability };
}

export interface FaultContext {
  /** The 3-byte code, 6 hex digits. */
  raw: string;
  /** The module's 0x19 04 reply after 0x59, hex, or undefined when it has none for this code. */
  snapshotHex?: string;
  /** The module's 0x19 06 reply after 0x59, hex. */
  extendedHex?: string;
}

/**
 * The extra records of one stored code: the snapshot (conditions when it was set) and the extended data. Look only:
 * two 0x19 reads. Nothing here is decoded, because the layout is the module's own and we do not know it.
 */
export async function readFaultContext(c: DiagClient, address: number, raw: string): Promise<FaultContext> {
  const out: FaultContext = { raw };
  const s = await record(c, address, 0x04, raw);
  const x = await record(c, address, 0x06, raw);
  if (s) out.snapshotHex = s;
  if (x) out.extendedHex = x;
  return out;
}
