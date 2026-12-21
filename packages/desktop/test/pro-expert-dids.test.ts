// Expert slice 5: the data browser. 0x22 only, a decoder pipeline that leaves the unknown unknown, and a probe with a rate
// limit and stop conditions. Rules run on plain Node; the session tests run on the pretend car.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRO_CAR_VIN } from "../../core/src/pro/index.ts";
import { PRO_CHANNELS, PRO_FORBIDDEN_WORDS, parseValueProbe, parseValueRead } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { runLooks } from "../src/pro/probe.ts";
import type { Answer, LookDeps } from "../src/pro/probe.ts";
import {
  PROBE, READ_MAX, STANDARD_DIDS, asciiText, bitView, bytesOf, createJudge, decodeDid, didHex, gapWait, hexDump, isStandardDid, listFor, nameCell, parseDid, probeAllowed, readAllowed, readTone, views,
} from "../pro-ui/src/expert/did-rules.ts";
import type { DidRead, Outcome, PackDid } from "../pro-ui/src/expert/did-rules.ts";

const ui = join(import.meta.dirname, "..", "pro-ui", "src", "expert");
const src = (f: string) => readFileSync(join(ui, f), "utf8");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-dids-"));
  dirs.push(d);
  return d;
};
const hexOf = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")).join(" ");

/* ----------------------------------------------------------------- the decoder pipeline */

test("decoder: a VIN, a text value and a session byte are read when the bytes fit the shape, and say which stage named them", () => {
  const vin = decodeDid(0xf190, hexOf("WBA00000000000001"));
  assert.deepEqual([vin.status, vin.stage, vin.value, vin.confidence], ["ok", "standard", "WBA00000000000001", "standard"]);
  const sw = decodeDid(0xf195, hexOf("SW-LIGHT-0.1.0") + " 00 00");
  assert.equal(sw.value, "SW-LIGHT-0.1.0", "trailing padding is not part of the text");
  assert.equal(decodeDid(0xf186, "03").value, "extended  erweitert");
  assert.equal(decodeDid(0xf186, "01").value, "default  Standard");
  assert.equal(nameCell(vin, "en"), "VIN");
  assert.equal(nameCell(vin, "orig"), "Fahrgestellnummer");
  assert.equal(nameCell(vin, "both"), "Fahrgestellnummer  VIN");
});

test("decoder: bytes that do not fit the shape of a name we know are a MISMATCH with no reading, never pushed into one", () => {
  // Sixteen characters, and one with the letter O, are not VINs.
  assert.equal(decodeDid(0xf190, hexOf("WBA0000000000000")).status, "mismatch");
  assert.equal(decodeDid(0xf190, hexOf("WBA0000000000000O")).status, "mismatch");
  for (const m of [decodeDid(0xf190, "01 02 03"), decodeDid(0xf195, "01 02 03 04"), decodeDid(0xf195, "00 00 00"), decodeDid(0xf186, "01 02")]) {
    assert.equal(m.status, "mismatch");
    assert.equal(m.value, "", "no reading on a mismatch");
    assert.match(m.note, /Not decoded/);
    assert.equal(m.stage, "standard", "the name is still ours, the reading is refused");
  }
  // A session byte nobody named is unknown, not a guess.
  const odd = decodeDid(0xf186, "7F");
  assert.equal(odd.status, "unknown");
  assert.equal(odd.value, "");
});

test("decoder: unknown stays unknown, for every identifier that no stage names, whatever the bytes look like", () => {
  const named = new Set(STANDARD_DIDS.map((d) => d.did));
  let n = 0;
  for (let did = 0; did <= 0xffff; did += 7) {
    if (named.has(did)) continue;
    for (const hex of ["", "00", "41 42 43", hexOf("WBA00000000000001"), "FF FF FF FF"]) {
      const d = decodeDid(did, hex);
      assert.deepEqual([d.stage, d.status, d.value, d.confidence, d.en, d.de], ["none", "unknown", "", "none", "", ""], `${didHex(did)} ${hex}`);
      n++;
    }
  }
  assert.ok(n > 40000);
  assert.equal(nameCell(decodeDid(0x3000, "01"), "both"), "unknown");
  // Text that happens to look like text is still unknown: the shape of the bytes is not a name.
  assert.equal(decodeDid(0x1234, hexOf("HELLO WORLD")).value, "");
});

test("decoder: a date or a boot record is named and left as bytes, because its layout is not public", () => {
  for (const did of [0xf18b, 0xf199, 0xf19d, 0xf180, 0xf181]) {
    const d = decodeDid(did, "20 17 03 14");
    assert.equal(d.stage, "standard");
    assert.equal(d.status, "unknown");
    assert.equal(d.value, "");
    assert.match(d.note, /layout is not public/);
  }
});

test("decoder pipeline: a pack that knows the identifier wins, checks the length, and sends coding to the coding screen", () => {
  const pack: PackDid = { label: "Daytime lights at night", length: 4, pack: "pro-sim", confidence: "simulated", simulatorOnly: true };
  const ok = decodeDid(0x5000, "00 01 02 03", pack);
  assert.deepEqual([ok.stage, ok.status, ok.confidence], ["pack", "ok", "pack"]);
  assert.match(ok.note, /simulator layout/);
  assert.match(ok.note, /coding screen/);
  const bad = decodeDid(0x5000, "00 01 02", pack);
  assert.equal(bad.status, "mismatch");
  assert.equal(bad.value, "");
  assert.match(bad.note, /pack says 4 bytes, the module sent 3/);
  // A pack never turns a coding block into a bit by bit reading here.
  assert.doesNotMatch(ok.value, /bit/);
});

test("views: other readings of the same bytes are display only, bit labels all say unknown, and a view never becomes a name", () => {
  const v = views("12 34").map((x) => x.id);
  assert.deepEqual(v, ["u16be", "u16le", "i16be", "i16le"]);
  assert.match(views("12 34")[0]!.text, /4660/);
  assert.match(views("12 34")[1]!.text, /13330/);
  assert.match(views("FF")[1]!.text, /signed 8 bit, big endian  -1/);
  assert.match(views(hexOf("AB"))[views(hexOf("AB")).length - 1]!.text, /as text  AB/);
  assert.deepEqual(views("01 02 03"), [], "no whole-number view for three bytes");
  assert.equal(decodeDid(0x3000, "12 34").value, "", "and the table still says unknown next to it");
  const cells = bitView(0x81);
  assert.deepEqual(cells.map((c) => c.set), [true, false, false, false, false, false, false, true]);
  assert.ok(cells.every((c) => /^bit \d unknown$/.test(c.name)));
  const dump = hexDump(Array.from({ length: 20 }, (_, i) => hex2(i + 0x40)).join(" "));
  assert.equal(dump.length, 2);
  assert.equal(dump[0]!.offset, "0000");
  assert.equal(dump[1]!.offset, "0010");
  assert.equal(dump[0]!.ascii, "@ABCDEFGHIJKLMNO");
  assert.deepEqual(hexDump(""), []);
  assert.equal(asciiText([0x41, 0x00, 0x42]), undefined, "a zero in the middle is not text");
  assert.equal(parseDid("0xF190"), 0xf190);
  assert.equal(parseDid("f1 90"), 0xf190);
  for (const bad of ["F19", "F1900", "GGGG", "", "-1", "F190 "]) assert.equal(parseDid(bad) === undefined, bad !== "F190 ", bad);
});
const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");

/* ----------------------------------------------------------------- the stop conditions */

const ok = (ms = 5): Outcome => ({ kind: "ok", ms });
const nrc = (n: number, ms = 5): Outcome => ({ kind: "nrc", nrc: n, ms });
const none = (): Outcome => ({ kind: "timeout", ms: 300 });

test("stop: the first busy answer (0x21) ends a probe, and a plain 'no such identifier' (0x31) does not", () => {
  const j = createJudge();
  for (let i = 0; i < 100; i++) assert.equal(j.next(nrc(0x31), 0), undefined, "a sweep is mostly 0x31");
  const k = createJudge();
  assert.equal(k.next(ok(), 0), undefined);
  assert.equal(k.next(nrc(0x21), 0), "busy");
});

test("stop: locked (0x33) is recorded and the sweep goes on; every other refusal ends it, including ones we have no name for", () => {
  assert.equal(createJudge().next(nrc(0x33), 0), undefined);
  for (const n of [0x10, 0x11, 0x12, 0x13, 0x22, 0x24, 0x35, 0x36, 0x37, 0x7e, 0x7f, 0x92, 0x93, 0x00, 0x99, 0xfe]) assert.equal(createJudge().next(nrc(n), 0), "refused", `NRC ${n.toString(16)}`);
});

test("stop: three silent requests in a row end it; a reply in between starts the count again", () => {
  const j = createJudge();
  assert.equal(j.next(none(), 0), undefined);
  assert.equal(j.next(none(), 0), undefined);
  assert.equal(j.next(ok(), 0), undefined, "an answer resets the count");
  assert.equal(j.next(none(), 0), undefined);
  assert.equal(j.next(none(), 0), undefined);
  assert.equal(j.next(none(), 0), "silent");
});

test("stop: a storm of 'response pending' frames ends it, by the count the link keeps", () => {
  const j = createJudge();
  assert.equal(j.next(ok(), 0), undefined);
  assert.equal(j.next(ok(), PROBE.pendingStop - 1), undefined);
  assert.equal(j.next(ok(), PROBE.pendingStop), "pending-storm");
});

test("stop: replies that get much slower end it, and ordinary jitter does not", () => {
  // Five replies at about 5 ms set the normal speed. Three in a row over 150 ms and over four times it are rising.
  const j = createJudge();
  for (let i = 0; i < 5; i++) assert.equal(j.next(ok(5), 0), undefined);
  assert.equal(j.next(ok(200), 0), undefined);
  assert.equal(j.next(ok(220), 0), undefined);
  assert.equal(j.next(ok(240), 0), "slower");
  // Jitter: slow once, then back to normal.
  const k = createJudge();
  for (let i = 0; i < 5; i++) k.next(ok(5), 0);
  for (const ms of [400, 5, 400, 5, 400, 6, 5, 300]) assert.equal(k.next(ok(ms), 0), undefined, `${ms} ms`);
  // A module that is simply slow all the time is not "rising": the floor is four times its own speed.
  const slow = createJudge();
  for (let i = 0; i < 12; i++) assert.equal(slow.next(ok(180), 0), undefined);
  // Replies over the floor but under four times the normal speed do not count either.
  const mid = createJudge();
  for (let i = 0; i < 5; i++) mid.next(ok(100), 0);
  for (const ms of [300, 310, 320]) assert.equal(mid.next(ok(ms), 0), undefined);
  assert.equal(mid.next(ok(401), 0), undefined, "the three latest must all be over");
});

/* ----------------------------------------------------------------- the rate limit and the loop */

test("rate limit: two requests are never closer than the gap, and the first has no wait", () => {
  assert.equal(gapWait(undefined, 1000), 0);
  assert.equal(gapWait(1000, 1000), PROBE.minGapMs);
  assert.equal(gapWait(1000, 1000 + PROBE.minGapMs), 0);
  assert.equal(gapWait(1000, 1010), PROBE.minGapMs - 10);
  assert.equal(gapWait(1000, 900), PROBE.minGapMs + 100, "a clock that went back waits longer, not shorter");
  assert.equal(gapWait(1000, 1001, 5), 4);
  assert.ok(PROBE.minGapMs >= 25, "the floor is not set to nothing");
  assert.ok(PROBE.maxDids <= 256);
});

function fake(answer: (did: number, n: number) => Answer, o: { pending?: (n: number) => number; interrupt?: (n: number) => ReturnType<LookDeps["interrupt"]> } = {}) {
  let t = 10_000;
  let n = 0;
  const log: { did: number; at: number }[] = [];
  const sleeps: number[] = [];
  const deps: LookDeps = {
    ask: async (did) => {
      log.push({ did, at: t });
      const a = answer(did, n++);
      t += a.ms;
      return a;
    },
    pending: () => o.pending?.(n) ?? 0,
    clock: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    interrupt: () => o.interrupt?.(n),
  };
  return { deps, log, sleeps };
}

test("the loop waits out the rate limit between every pair of requests, and a long run never goes faster", async () => {
  const x = fake(() => ({ kind: "nrc", nrc: 0x31, ms: 2 }));
  const r = await runLooks(x.deps, Array.from({ length: 50 }, (_, i) => 0xf100 + i));
  assert.equal(r.stopped, "done");
  assert.equal(r.asked, 50);
  for (let i = 1; i < x.log.length; i++) assert.ok(x.log[i]!.at - x.log[i - 1]!.at >= PROBE.minGapMs, `gap ${i}: ${x.log[i]!.at - x.log[i - 1]!.at}`);
  assert.equal(x.sleeps.length, 49);
  assert.ok(r.ms >= 49 * PROBE.minGapMs);
});

test("the loop stops on the first busy answer, and nothing is asked after it", async () => {
  const x = fake((did) => (did === 0xf104 ? { kind: "nrc", nrc: 0x21, ms: 3, name: "busy" } : { kind: "nrc", nrc: 0x31, ms: 2 }));
  const r = await runLooks(x.deps, Array.from({ length: 50 }, (_, i) => 0xf100 + i));
  assert.equal(r.stopped, "busy");
  assert.equal(r.asked, 5);
  assert.equal(x.log.length, 5);
  assert.equal(r.reads.length, 5);
  assert.deepEqual(r.reads.map((d) => d.did), [0xf100, 0xf101, 0xf102, 0xf103, 0xf104]);
});

test("the loop stops on a pending storm, on silence, on rising time, on the clock, and when something else wants the car", async () => {
  const storm = fake(() => ({ kind: "ok", ms: 4, hex: "00" }), { pending: (n) => n * 2 });
  assert.equal((await runLooks(storm.deps, [1, 2, 3, 4, 5, 6, 7, 8])).stopped, "pending-storm");
  assert.equal(storm.log.length, 2, "the count rose by four during the second request");
  const quiet = fake(() => ({ kind: "timeout", ms: 300 }));
  const q = await runLooks(quiet.deps, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([q.stopped, q.asked], ["silent", 3]);
  const rising = fake((_, n) => ({ kind: "ok", ms: n < 5 ? 5 : 400, hex: "00" }));
  const rr = await runLooks(rising.deps, Array.from({ length: 30 }, (_, i) => i));
  assert.equal(rr.stopped, "slower");
  assert.equal(rr.asked, 8, "three slow replies after five normal ones");
  const slowRun = fake(() => ({ kind: "ok", ms: 100, hex: "00" }));
  const t = await runLooks(slowRun.deps, Array.from({ length: 100 }, (_, i) => i), { maxRunMs: 1000 });
  assert.equal(t.stopped, "time");
  assert.ok(t.asked < 100);
  const outside = fake(() => ({ kind: "ok", ms: 4, hex: "00" }), { interrupt: (n) => (n >= 3 ? "stopped" : undefined) });
  const o = await runLooks(outside.deps, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([o.stopped, o.asked], ["stopped", 3]);
  const job = fake(() => ({ kind: "ok", ms: 4, hex: "00" }), { interrupt: (n) => (n >= 1 ? "job" : undefined) });
  assert.equal((await runLooks(job.deps, [1, 2, 3])).stopped, "job");
});

test("the loop skips what the policy refuses without asking, and says why on the row", async () => {
  const x = fake(() => ({ kind: "ok", ms: 3, hex: "41" }));
  const r = await runLooks({ ...x.deps, skip: (did) => (did === 2 ? "not allowed here" : undefined) }, [1, 2, 3]);
  assert.equal(x.log.length, 2);
  assert.deepEqual(r.reads.map((d) => d.did), [1, 2, 3]);
  const row = r.reads[1] as DidRead;
  assert.deepEqual([row.ok, "kind" in row && row.kind], [false, "skipped"]);
  assert.equal(r.stopped, "done");
  assert.equal(r.asked, 2);
});

/* ----------------------------------------------------------------- who may read what */

test("policy: the identification list is read anywhere; anything else is refused on a protected module of a real car, and allowed on the pretend car", () => {
  for (const d of STANDARD_DIDS) assert.equal(readAllowed({ did: d.did, protectedModule: true, realCar: true }).allowed, true, didHex(d.did));
  assert.equal(readAllowed({ did: 0x3000, protectedModule: true, realCar: true }).allowed, false);
  assert.match(readAllowed({ did: 0x3000, protectedModule: true, realCar: true }).why, /protected/);
  assert.equal(readAllowed({ did: 0x3000, protectedModule: false, realCar: true }).allowed, true);
  assert.equal(readAllowed({ did: 0x3000, protectedModule: true, realCar: false }).allowed, true);
  assert.equal(isStandardDid(0xf190), true);
  assert.equal(isStandardDid(0x3000), false);
});

test("policy: a probe is refused on a protected module of a real car, when the range is too big or backwards, and while anything else holds the car", () => {
  const base = { from: 0xf100, to: 0xf1ff, protectedModule: false, realCar: true, busy: false };
  assert.equal(probeAllowed(base).allowed, true);
  assert.match(probeAllowed({ ...base, protectedModule: true }).why, /protected module on a real car/);
  assert.equal(probeAllowed({ ...base, protectedModule: true, realCar: false }).allowed, true, "the pretend car has nothing to protect");
  assert.equal(probeAllowed({ ...base, to: 0xf1ff + 1 }).allowed, false);
  assert.match(probeAllowed({ ...base, to: 0xf200 }).why, /at most 256/);
  assert.match(probeAllowed({ ...base, from: 0xf200, to: 0xf100 }).why, /backwards/);
  assert.match(probeAllowed({ ...base, busy: true }).why, /holds the car/);
  assert.equal(probeAllowed({ ...base, from: 0, to: 255 }).allowed, true);
  assert.equal(probeAllowed({ ...base, from: 0xffff, to: 0xffff }).allowed, true);
  // The list a full read asks never exceeds the cap.
  assert.ok(listFor(Array.from({ length: 100 }, (_, i) => 0x5000 + i)).length <= READ_MAX);
  assert.deepEqual(listFor([0xf190, 0x5000]).filter((d) => d === 0xf190).length, 1, "no identifier twice");
  assert.equal(readTone({ did: 1, ok: false, kind: "nrc", nrc: 0x31, name: "x", ms: 1 }), "neutral");
  assert.equal(readTone({ did: 1, ok: false, kind: "nrc", nrc: 0x21, name: "x", ms: 1 }), "warn");
  assert.equal(readTone({ did: 1, ok: false, kind: "timeout", ms: 1 }), "warn");
  assert.equal(readTone({ did: 1, ok: true, hex: "00", ms: 1 }), "ok");
});

/* ----------------------------------------------------------------- the channels */

test("channels: a short list of identifiers and a range, nothing else; no way to name a service, a write or a longer run", async () => {
  for (const c of [PRO_CHANNELS.valueRead, PRO_CHANNELS.valueProbe, PRO_CHANNELS.valueStop]) assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS, c);
  assert.deepEqual(parseValueRead({ target: 0x12, dids: [0xf190, 0xf195] }), { target: 0x12, dids: [0xf190, 0xf195] });
  const many = Array.from({ length: READ_MAX + 1 }, (_, i) => 0xf100 + i);
  for (const bad of [
    { target: 0x12, dids: [] },
    { target: 0x12, dids: many },
    { target: 0x12, dids: [0xf190, 0xf190] },
    { target: 0x12, dids: [0x10000] },
    { target: 0x12, dids: [-1] },
    { target: 0x12, dids: [1.5] },
    { target: 0x12, dids: "F190" },
    { target: 0x12, dids: [0xf190], service: 0x2e },
    { target: 0x12, dids: [0xf190], data: [1, 2] },
    { target: 0xdf, dids: [0xf190] },
    { target: 0x12 },
    { dids: [0xf190] },
  ]) assert.throws(() => parseValueRead(bad), /./, JSON.stringify(bad).slice(0, 80));
  assert.deepEqual(parseValueProbe({ target: 0x12, from: 0xf100, to: 0xf1ff }), { target: 0x12, from: 0xf100, to: 0xf1ff });
  for (const bad of [
    { target: 0x12, from: 0xf200, to: 0xf100 },
    { target: 0x12, from: 0, to: 256 },
    { target: 0x12, from: 0, to: 0xffff },
    { target: 0x12, from: 0, to: 10, step: 1 },
    { target: 0x12, from: 0, to: 10, delay: 0 },
    { target: 0x12, from: "F100", to: "F1FF" },
    { target: 0x12, from: 0 },
  ]) assert.throws(() => parseValueProbe(bad), /./, JSON.stringify(bad));
  const d = createProDispatcher(new ProSession(tmp()));
  assert.equal(((await handleProIpc(d, PRO_CHANNELS.valueStop, { x: 1 })) as { ok: boolean }).ok, false);
  assert.equal(((await handleProIpc(d, PRO_CHANNELS.valueStop, undefined)) as { ok: boolean; data: { stopping: boolean } }).data.stopping, false, "nothing is running");
});

/* ----------------------------------------------------------------- the session, on the pretend car */

const frames = (s: ProSession) => s.frames.all().filter((e) => e.dir === "tx");

test("on the pretend car: F190 reads and decodes to the car's own number, a missing identifier is 'not offered', the frame log shows only 22", async () => {
  const s = new ProSession(tmp());
  const r = await s.valueRead(0x12, [0xf190, 0xf191, 0xf195, 0xf1ff, 0x4000]);
  assert.equal(r.stopped, "done");
  assert.equal(r.reads.length, 5);
  const vin = r.reads[0] as Extract<DidRead, { ok: true }>;
  assert.equal(vin.ok, true);
  assert.equal(decodeDid(0xf190, vin.hex).value, PRO_CAR_VIN);
  const miss = r.reads[3]!;
  assert.deepEqual([miss.ok, "nrc" in miss ? miss.nrc : null], [false, 0x31], "no such identifier is a 0x31, not a failure");
  // A block we cannot name comes back as bytes and stays unknown.
  const blk = r.reads[4] as Extract<DidRead, { ok: true }>;
  assert.equal(blk.ok, true);
  assert.equal(decodeDid(0x4000, blk.hex).status, "unknown");
  assert.equal(decodeDid(0x4000, blk.hex).value, "");
  const tx = frames(s);
  assert.ok(tx.length >= 5);
  assert.ok(tx.every((e) => e.hex.startsWith("22 ") && !e.changes), "every frame is a 0x22 read: " + tx.map((e) => e.hex).join(" | "));
  assert.ok(s.frames.all().some((e) => e.dir === "evt" && /values 0x12/.test(e.decode)), "the run is noted in the log");
});

test("on the pretend car: a pack's own identifier comes with its pack facts, and the length is checked against the pack", async () => {
  const s = new ProSession(tmp());
  const r = await s.valueRead(0x6b, [0xf195, 0x5000]);
  const blk = r.reads[1] as Extract<DidRead, { ok: true }>;
  assert.equal(blk.ok, true);
  assert.equal(blk.pack?.pack, "pro-sim");
  assert.equal(blk.pack?.simulatorOnly, true);
  const d = decodeDid(0x5000, blk.hex, blk.pack);
  assert.deepEqual([d.stage, d.status], ["pack", "ok"]);
  assert.equal(decodeDid(0x5000, blk.hex.split(" ").slice(1).join(" "), blk.pack).status, "mismatch");
});

test("on the pretend car: a probe finds the identifiers that exist, counts the rest as not offered, and sends only 0x22", async () => {
  const s = new ProSession(tmp());
  const r = await s.valueProbe(0x12, 0xf180, 0xf19f);
  assert.equal(r.stopped, "done");
  assert.equal(r.asked, 32);
  const found = r.reads.filter((x) => x.ok).map((x) => didHex(x.did));
  assert.deepEqual(found, ["F18C", "F190", "F191", "F195"]);
  assert.ok(r.reads.filter((x) => !x.ok).every((x) => !x.ok && x.kind === "nrc" && x.nrc === 0x31));
  const tx = frames(s).filter((e) => e.seq > 0);
  assert.equal(tx.length, 32);
  assert.ok(tx.every((e) => /^22 F1 [89]/.test(e.hex) && !e.changes));
});

test("on the pretend car: a module that keeps saying busy ends the probe at once, with the link's own few retries and no more", async () => {
  const s = new ProSession(tmp());
  s.pc.car.ecus.get(0x12)!.faults.nrcOnSid = { sid: 0x22, nrc: 0x21, times: 1000 };
  const before = frames(s).length;
  const r = await s.valueProbe(0x12, 0xf100, 0xf1ff);
  assert.equal(r.stopped, "busy");
  assert.equal(r.asked, 1);
  assert.match(r.stopWhy, /busy/);
  const sent = frames(s).length - before;
  assert.ok(sent >= 1 && sent <= 4, `${sent} frames for one busy identifier: one try and at most three asked again by the link`);
  // After the run the car is free again and a read works.
  s.pc.car.ecus.get(0x12)!.faults.nrcOnSid = undefined;
  assert.equal((await s.valueRead(0x12, [0xf190])).reads[0]!.ok, true);
});

test("on the pretend car: a module that goes silent ends the probe after three, and a refusal that is not 'no such identifier' ends it as refused", async () => {
  const s = new ProSession(tmp());
  s.pc.car.ecus.get(0x12)!.faults.silentRequests = 1000;
  const r = await s.valueProbe(0x12, 0xf100, 0xf1ff);
  assert.equal(r.stopped, "silent");
  assert.equal(r.asked, 3);
  s.pc.car.ecus.get(0x12)!.faults.silentRequests = 0;
  s.pc.car.ecus.get(0x12)!.faults.nrcOnSid = { sid: 0x22, nrc: 0x22, times: 1000 };
  const q = await s.valueProbe(0x12, 0xf100, 0xf1ff);
  assert.equal(q.stopped, "refused");
  assert.equal(q.asked, 1);
});

test("on the pretend car: stop ends a run at the next identifier, and a run that was not started cannot be stopped", async () => {
  const s = new ProSession(tmp(), { look: { sleep: async () => undefined, clock: (() => { let t = 0; return () => (t += 1); })() } });
  assert.deepEqual(s.valueStop(), { stopping: false });
  const run = s.valueProbe(0x12, 0xf000, 0xf0ff);
  assert.deepEqual(s.valueStop(), { stopping: true });
  const r = await run;
  assert.equal(r.stopped, "stopped");
  assert.ok(r.asked < 256);
  assert.deepEqual(s.valueStop(), { stopping: false }, "nothing is running now");
});

test("the rate limit holds in the session: with the real clock handed in, no two requests of a probe are closer than the gap", async () => {
  let t = 0;
  const gaps: number[] = [];
  const s = new ProSession(tmp(), { look: { clock: () => t, sleep: async (ms) => { gaps.push(ms); t += ms; } } });
  const r = await s.valueProbe(0x12, 0xf180, 0xf18f);
  assert.equal(r.asked, 16);
  assert.equal(gaps.length, 15);
  assert.ok(gaps.every((g) => g >= PROBE.minGapMs - 1), JSON.stringify(gaps));
});

test("one door: reads and probes wait for a job, a scan and each other, and a job or a connect waits for them", async () => {
  const job = new ProSession(tmp());
  (job as unknown as { active: unknown }).active = {};
  await assert.rejects(job.valueRead(0x12, [0xf190]), /job is running/);
  await assert.rejects(job.valueProbe(0x12, 0xf100, 0xf110), /job is running/);
  const cur = new ProSession(tmp());
  (cur as unknown as { current: unknown }).current = { kind: "clear", phase: "checking", cancelling: false, inWrite: false };
  await assert.rejects(cur.valueProbe(0x12, 0xf100, 0xf110), /job is running/);
  const scan = new ProSession(tmp());
  (scan as unknown as { scanning: boolean }).scanning = true;
  await assert.rejects(scan.valueRead(0x12, [0xf190]), /scan is running/);
  // A read under way blocks a second read, a scan, a connect and a job's lease.
  const s = new ProSession(tmp(), { look: { sleep: () => new Promise((r) => setTimeout(r, 2)), clock: (() => { let n = 0; return () => (n += 50); })() } });
  const first = s.valueProbe(0x12, 0xf100, 0xf17f);
  await assert.rejects(s.valueRead(0x12, [0xf190]), /already running/);
  await assert.rejects(s.valueProbe(0x12, 0xf100, 0xf110), /already running/);
  await assert.rejects(s.scanRead(), /read of data identifiers is running/);
  await assert.rejects(s.connect("sim"), /read of data identifiers is running/);
  await assert.rejects(s.clearRun("0123456789abcdef", "other"), /review the plan|read of data identifiers/);
  assert.equal(s.linkInfo().locked, true, "the Link screen locks its fields");
  await first;
  assert.equal(s.linkInfo().locked, false);
  await assert.doesNotReject(s.valueRead(0x12, [0xf190]));
  // No module, no car: refused, not guessed.
  await assert.rejects(s.valueRead(0x77, [0xf190]), /no such module/);
});

/* ----------------------------------------------------------------- no way to write from here */

test("no write is reachable from the data browser: the look loop, the pane and the rules name no write service, and the session methods use one read call", () => {
  const code = ["probe.ts"].map((f) => readFileSync(join(import.meta.dirname, "..", "src", "pro", f), "utf8")).join("\n") + ["did-rules.ts", "did-pane.tsx"].map(src).join("\n");
  // No service byte of a changing request, and no builder that makes one.
  assert.doesNotMatch(code, /\b0x(2e|2f|34|36|27|14|85|28)\b/i);
  assert.doesNotMatch(code, /writeData|writeDid|ioControl|routine|clearDtc|sessionControl|securityAccess|\.request\(|transport/);
  const session = readFileSync(join(import.meta.dirname, "..", "src", "pro", "session.ts"), "utf8");
  const from = session.indexOf("One door for every look-only read");
  const to = session.indexOf("  status() {", from);
  const part = session.slice(from, to);
  assert.ok(part.length > 2000);
  assert.doesNotMatch(part, /\.request\(|\.transport|writeDataByIdentifier|clearDtcs|sessionControl|securityAccess|armedLink|makeArmed|this\.link\b|this\.wire\b/);
  assert.equal([...part.matchAll(/\.readDataByIdentifier\(/g)].length, 1, "exactly one read call, and it is the 0x22 read");
  assert.equal([...part.matchAll(/readFaultContext\(/g)].length, 1);
  // The pane calls the four look-only channels and nothing else.
  const calls = [...src("did-pane.tsx").matchAll(/\bapi\.([a-zA-Z]+)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(calls)].sort(), ["sourcesRead", "valueProbe", "valueRead", "valueStop"]);
  assert.doesNotMatch(src("did-pane.tsx"), /\bstyle=/);
  // Every file the browser adds stays under the import boundary: only the bridge and its own folder.
  for (const f of ["did-pane.tsx", "did-rules.ts", "fault-pane.tsx", "fault-rules.ts", "sources-pane.tsx", "source-rules.ts"]) {
    for (const m of src(f).matchAll(/(?:^|\n)\s*import\s[^;]*?from\s+["']([^"']+)["']/g)) assert.match(m[1]!, /^(react|@opendiag\/ui|\.\.\/bridge\.ts|\.\/[a-z-]+\.(ts|tsx))$/, `${f} imports ${m[1]}`);
  }
  assert.ok(readdirSync(ui).includes("did-pane.tsx"));
});
