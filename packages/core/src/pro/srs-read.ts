/**
 * How the airbag module is read. Read only, through two walls: the guarded read link the session gives, and `srsLookOnly` here,
 * which lets nothing but the fault list, its two records and four identity blocks reach the link. Kept apart from srs.ts so the
 * Pro window can import the explaining code without any car code.
 */
import { DiagClient } from "../client.ts";
import { NegativeResponse, expectPositive } from "../uds.ts";
import { TimeoutError, toHex } from "../util.ts";
import { WRAPS } from "../transport.ts";
import type { DiagTransport } from "../transport.ts";
import { SRS_ADDRESS } from "./srs.ts";
import type { SrsRead, SrsRowIn } from "./srs.ts";

/** The identity blocks the reader may ask the airbag module for. Nothing else is read with 0x22. */
export const SRS_IDENTITY_DIDS: readonly { did: number; name: string }[] = Object.freeze([
  { did: 0xf187, name: "Part number" },
  { did: 0xf18c, name: "Serial number" },
  { did: 0xf191, name: "Hardware number" },
  { did: 0xf195, name: "Software number" },
]);

export class SrsReadRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SrsReadRefused";
  }
}

/**
 * The wall under the investigator. Only these frames pass:
 *   0x19 02 <mask>           the fault list (any module, so other modules can be looked at)
 *   0x19 04 / 0x19 06        the snapshot and extended record of one code, airbag module only
 *   0x22 <identity block>    the four identity blocks above, airbag module only
 * Anything else throws before it reaches the link: no clear (0x14), no write (0x2E), no routine (0x31), no output test (0x2F),
 * no reset, no session change, no unlock, not even a keep-alive. The links below refuse these too; this is a second wall.
 */
export function srsLookOnly(inner: DiagTransport): DiagTransport {
  return {
    name: inner.name,
    open: () => inner.open(),
    close: () => inner.close(),
    get [WRAPS](): DiagTransport {
      return inner;
    },
    request(target, data, timeoutMs) {
      const why = srsFrameRefusal(target, data);
      if (why) return Promise.reject(new SrsReadRefused(why));
      return inner.request(target, data, timeoutMs);
    },
  } as DiagTransport;
}

/** Empty when the frame may go. Else the reason. Exported so a test can sweep every service. */
export function srsFrameRefusal(target: number, data: ArrayLike<number>): string {
  const sid = data[0];
  if (sid === undefined) return "empty frame";
  if (sid === 0x19) {
    const sub = data[1];
    if (sub === 0x02) return data.length === 3 ? "" : "a fault list request is 19 02 and a mask";
    if ((sub === 0x04 || sub === 0x06) && target === SRS_ADDRESS) return data.length === 6 ? "" : "a record request is the sub-function, a code and a record number";
    return `0x19 ${sub === undefined ? "" : "0x" + sub.toString(16)} is not on the list of reads for this page`;
  }
  if (sid === 0x22) {
    if (target !== SRS_ADDRESS) return "identity is read from the airbag module only";
    const did = ((data[1] ?? 0) << 8) | (data[2] ?? 0);
    return data.length === 3 && SRS_IDENTITY_DIDS.some((d) => d.did === did) ? "" : "that block is not one of the four identity blocks";
  }
  return `service 0x${sid.toString(16)} is not a read. This page only reads.`;
}

const hex = (b: Uint8Array): string => toHex(b, "");
const printable = (b: Uint8Array): string => (b.length > 0 && b.every((x) => x >= 0x20 && x < 0x7f) ? String.fromCharCode(...b) : "");

/** `hex` when the module gave the record, `none` when it says it holds none (out of range), `unread` when the read itself failed. */
async function recordOf(c: DiagClient, code: string, sub: 0x04 | 0x06): Promise<{ hex?: string; unread?: true }> {
  const bytes = (code.match(/../g) ?? []).map((h) => parseInt(h, 16));
  try {
    return { hex: hex(expectPositive(0x19, await c.transport.request(SRS_ADDRESS, Uint8Array.of(0x19, sub, ...bytes, 0xff), 600))) };
  } catch (e) {
    if (e instanceof NegativeResponse) return e.nrc === 0x31 ? {} : { unread: true };
    if (e instanceof TimeoutError) return { unread: true };
    throw e;
  }
}

/**
 * One read pass over the airbag module and, for context, a fault list of every other module in `others`. The client must sit on a
 * read link; the wall above is put on it here as well. A module that does not answer is `answered: false`, never an empty list.
 */
export async function readSrs(client: DiagClient, others: readonly number[]): Promise<SrsRead> {
  const c = new DiagClient(srsLookOnly(client.transport));
  const out: SrsRead = { answered: false, rows: [], rawHex: "", identity: [], others: [] };
  try {
    const r = await c.readUdsDtcsRaw(SRS_ADDRESS, 0xff);
    out.answered = true;
    out.rawHex = toHex(r.body);
    out.availability = r.availability;
    for (const d of r.dtcs) {
      const row: SrsRowIn = { raw: d.raw.toUpperCase(), status: d.status ?? 0 };
      const s = await recordOf(c, row.raw, 0x04);
      const x = await recordOf(c, row.raw, 0x06);
      if (s.hex) row.snapshotHex = s.hex;
      if (x.hex) row.extendedHex = x.hex;
      if (s.unread) row.snapshotUnread = true;
      if (x.unread) row.extendedUnread = true;
      out.rows.push(row);
    }
  } catch (e) {
    if (!(e instanceof NegativeResponse || e instanceof TimeoutError)) throw e;
  }
  if (out.answered) {
    for (const id of SRS_IDENTITY_DIDS) {
      try {
        const b = await c.readDataByIdentifier(SRS_ADDRESS, id.did, 600);
        out.identity.push({ name: id.name, hex: hex(b), text: printable(b) });
      } catch {
        // A block the module does not hold is simply not listed.
      }
    }
  }
  for (const a of others) {
    if (a === SRS_ADDRESS) continue;
    try {
      const r = await c.readUdsDtcsRaw(a, 0xff);
      out.others.push({ address: a, answered: true, count: r.dtcs.length, active: r.dtcs.filter((d) => ((d.status ?? 0) & 0x01) !== 0).length });
    } catch (e) {
      if (e instanceof NegativeResponse || e instanceof TimeoutError || e instanceof SrsReadRefused) out.others.push({ address: a, answered: false, count: 0, active: 0 });
      else throw e;
    }
  }
  return out;
}

