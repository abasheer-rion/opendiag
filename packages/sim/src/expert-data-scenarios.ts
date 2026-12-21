/**
 * Scenarios for the Expert fault table and data browser (slices 4 and 5), on the pretend car. Nothing here has touched a real car.
 * Faults: stored, pending, confirmed, and back after a clear. Data: F190, a missing identifier, "no such identifier" (0x31)
 * and a module that keeps saying busy (0x21).
 */
import { PRO_CAR_VIN } from "../../core/src/pro/index.ts";
import { decodeDid, didHex } from "../../desktop/pro-ui/src/expert/did-rules.ts";
import type { DidRead } from "../../desktop/pro-ui/src/expert/did-rules.ts";
import { emptyBook, faultView, filterFaults, noteRead, rowState } from "../../desktop/pro-ui/src/expert/fault-rules.ts";
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";

/** Stored, pending and confirmed codes get the right state word, the raw reply carries every record, and emissions rows survive any filter. */
export async function expertFaultStates(): Promise<ScenarioResult> {
  const r = result("expert faults: stored, pending and confirmed codes, raw reply, emissions never hidden");
  const x = rig();
  try {
    const m = await x.s.faults(0x12);
    r.runs++;
    if (!m.answered) r.problems.push("the engine computer did not answer");
    const views = m.faults.map((f) => faultView(0x12, f));
    const by = new Map(m.faults.filter((f) => f.source === "uds").map((f) => [f.code, rowState(f.status).id]));
    if (by.get("P0301") !== "ACTIVE") r.problems.push(`P0301 (status 09) is ${by.get("P0301")}, wanted ACTIVE`);
    if (by.get("P0171") !== "PENDING") r.problems.push(`P0171 (status 04) is ${by.get("P0171")}, wanted PENDING`);
    if (rowState(0x08).id !== "CONFIRMED") r.problems.push("status 08 is not CONFIRMED");
    if (!m.rawHex || !/03 01 00 09/.test(m.rawHex) || !/01 71 00 04/.test(m.rawHex)) r.problems.push(`raw reply does not carry both records: ${m.rawHex}`);
    const f = filterFaults(views, { text: "zzzz", onlyActive: true });
    if (f.shown.length !== views.filter((v) => v.emissions).length) r.problems.push("a filter hid an emissions row");
    // A module that is not the engine computer never gets a letter.
    const other = await x.s.faults(0x6b);
    r.runs++;
    for (const o of other.faults) if (faultView(0x6b, o).letter) r.problems.push("a letter was given to a code on a non-engine module");
    if (x.s.frames.all().some((e) => e.changes)) r.problems.push("a read of faults logged a frame that changes the car");
    r.notes.push(`${views.length} codes, raw ${m.rawHex?.split(" ").length ?? 0} bytes`);
  } finally {
    x.cleanup();
  }
  return r;
}

/** A code that goes away after a clear and comes back is marked away, then back. */
export async function expertFaultBackAfterClear(): Promise<ScenarioResult> {
  const r = result("expert faults: back after a clear");
  const x = rig();
  try {
    const ecu = x.s.pc.car.ecus.get(0x12)!;
    ecu.cfg.returnsAfterClear = [{ bytes: [0x03, 0x01, 0x00], status: 0x09 }];
    const keys = async () => (await x.s.faults(0x12)).faults.map((f) => faultView(0x12, f).key);
    let book = noteRead(emptyBook(), await keys(), 1);
    r.runs++;
    const k = Object.keys(book.codes).find((c) => c.toUpperCase().endsWith("030100"));
    if (!k) {
      r.problems.push("P0301 was not in the first read");
      return r;
    }
    // The car clears (the sim's own clear request, through the engine itself).
    await ecu.handle(new Uint8Array([0x14, 0xff, 0xff, 0xff]));
    book = noteRead(book, await keys(), 2);
    r.runs++;
    if (Object.keys(book.codes).some((c) => !book.codes[c]!.away && c !== k)) r.problems.push("a code that was cleared is not marked away");
    if (book.codes[k]!.away) r.problems.push("a code that came back after the clear is still marked away");
    if (book.codes[k]!.back !== 0) r.problems.push("it never left, so it is not 'back'");
  } finally {
    x.cleanup();
  }
  return r;
}

/** F190 reads and decodes. A missing identifier is 0x31, which is a plain no, not a failure. */
export async function expertDidReads(): Promise<ScenarioResult> {
  const r = result("expert data: F190, a missing identifier, and unknown stays unknown");
  const x = rig();
  try {
    const rd = await x.s.valueRead(0x12, [0xf190, 0xf1ff, 0x3000]);
    r.runs++;
    const vin = rd.reads[0] as Extract<DidRead, { ok: true }>;
    if (!vin.ok || decodeDid(0xf190, vin.hex).value !== PRO_CAR_VIN) r.problems.push("F190 did not decode to the car's number");
    const miss = rd.reads[1]!;
    if (miss.ok || !("nrc" in miss) || miss.nrc !== 0x31) r.problems.push("a missing identifier did not come back as 0x31");
    const blk = rd.reads[2] as Extract<DidRead, { ok: true }>;
    if (blk.ok && decodeDid(0x3000, blk.hex).status !== "unknown") r.problems.push("an identifier we cannot name was given a reading");
    if (rd.stopped !== "done") r.problems.push(`run stopped: ${rd.stopped}`);
    if (!x.s.frames.all().filter((e) => e.dir === "tx" && e.seq > 0).every((e) => e.hex.startsWith("22 ") || !e.hex)) r.notes.push("frames other than 22 are from the connect scan");
  } finally {
    x.cleanup();
  }
  return r;
}

/** A probe of a range finds what exists and counts 0x31 as no. A module that keeps saying busy ends it on the first answer. */
export async function expertDidProbeStops(): Promise<ScenarioResult> {
  const r = result("expert data: probe finds F18C F190 F191 F195, and a 0x21 storm stops it at once");
  const x = rig();
  try {
    const p = await x.s.valueProbe(0x12, 0xf180, 0xf19f);
    r.runs++;
    const found = p.reads.filter((q) => q.ok).map((q) => didHex(q.did)).join(" ");
    if (found !== "F18C F190 F191 F195") r.problems.push(`found ${found}`);
    if (p.stopped !== "done" || p.asked !== 32) r.problems.push(`stopped ${p.stopped} after ${p.asked}`);
    x.s.pc.car.ecus.get(0x12)!.faults.nrcOnSid = { sid: 0x22, nrc: 0x21, times: 1000 };
    const b = await x.s.valueProbe(0x12, 0xf100, 0xf1ff);
    r.runs++;
    if (b.stopped !== "busy" || b.asked !== 1) r.problems.push(`busy storm: stopped ${b.stopped} after ${b.asked}, wanted busy after 1`);
    x.s.pc.car.ecus.get(0x12)!.faults.nrcOnSid = undefined;
    const ok = await x.s.valueRead(0x12, [0xf190]);
    if (!ok.reads[0]!.ok) r.problems.push("the car did not answer a plain read after the storm");
  } finally {
    x.cleanup();
  }
  return r;
}

export const expertDataScenarios = { expertFaultStates, expertFaultBackAfterClear, expertDidReads, expertDidProbeStops };
