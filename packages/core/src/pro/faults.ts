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
}

export interface ModuleFaults {
  address: number;
  answered: boolean;
  faults: FaultRow[];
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
  try {
    dtcs = await c.readUdsDtcs(address, 0xff);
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
    faults.push({ code, raw: code, status: 0, flags: ["permanent"], active: false, pending: false, permanent: true, text: m?.text ?? "No plain-English line for this code yet.", textKnown: m?.known === true });
  }
  return { address, answered: true, faults };
}
