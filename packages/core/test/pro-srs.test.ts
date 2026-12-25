import { test } from "node:test";
import assert from "node:assert/strict";
import { DiagClient, SimTransport, TimeoutError } from "../src/index.ts";
import type { DiagTransport } from "../src/index.ts";
import { SRS_CASES, SRS_CASE_IDS, SRS_CLEAR_ROUTE, SRS_DANGERS, SRS_FAMILIES, SRS_PUBLIC_CODES, SRS_SIM_CODES, SrsReadRefused, applySrsCase, classifySrsCode, compareSrs, decodeSrsStatus, investigateSrs, proCar, readSrs, srsFrameRefusal, srsLookOnly, srsReportText, srsStateOf } from "../src/pro/index.ts";
import type { SrsCaseId, SrsInvestigation, SrsRead, SrsRowIn } from "../src/pro/index.ts";

const row = (raw: string, status: number, extra: Partial<SrsRowIn> = {}): SrsRowIn => ({ raw, status, ...extra });
const read = (rows: SrsRowIn[], answered = true): SrsRead => ({ answered, rows, rawHex: "", identity: [], others: [] });
const inv = (rows: SrsRowIn[], o: { simulated?: boolean; lamp?: "on" | "off" | "unknown"; answered?: boolean } = {}): SrsInvestigation => investigateSrs({ read: read(rows, o.answered ?? true), simulated: o.simulated ?? false, ...(o.lamp ? { lamp: o.lamp } : {}) });

class Rec implements DiagTransport {
  readonly name = "rec";
  readonly sent: { target: number; hex: string }[] = [];
  private readonly inner: DiagTransport;
  constructor(inner: DiagTransport) {
    this.inner = inner;
  }
  open() { return this.inner.open(); }
  close() { return this.inner.close(); }
  request(target: number, data: Uint8Array, t?: number) {
    this.sent.push({ target, hex: Buffer.from(data).toString("hex") });
    return this.inner.request(target, data, t);
  }
}

async function readCase(id: SrsCaseId): Promise<{ r: SrsRead; rec: Rec }> {
  const pc = proCar();
  applySrsCase(pc.car, id);
  const rec = new Rec(new SimTransport(pc.car));
  const r = await readSrs(new DiagClient(rec), [0x12, 0x29]);
  return { r, rec };
}

test("status bits: all eight are decoded, with the ISO 14229 names", () => {
  const names = decodeSrsStatus(0).map((b) => b.name);
  assert.deepEqual(names, ["testFailed", "testFailedThisOperationCycle", "pendingDTC", "confirmedDTC", "testNotCompletedSinceLastClear", "testFailedSinceLastClear", "testNotCompletedThisOperationCycle", "warningIndicatorRequested"]);
  const set = (s: number) => decodeSrsStatus(s).filter((b) => b.set).map((b) => b.bit);
  assert.deepEqual(set(0x2c), [2, 3, 5]);
  assert.deepEqual(set(0x09), [0, 3]);
  assert.deepEqual(set(0x89), [0, 3, 7]);
  assert.deepEqual(set(0xff), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(set(0x100), [], "only the low byte counts");
});

test("state: active, intermittent, stored, pending, not completed, empty. A not-run bit is never a pass", () => {
  assert.equal(srsStateOf(0x09), "active");
  assert.equal(srsStateOf(0x89), "active");
  assert.equal(srsStateOf(0x0a), "intermittent");
  assert.equal(srsStateOf(0x2a), "intermittent");
  assert.equal(srsStateOf(0x28), "stored");
  assert.equal(srsStateOf(0x08), "stored");
  assert.equal(srsStateOf(0x04), "pending");
  assert.equal(srsStateOf(0x50), "not-completed");
  assert.equal(srsStateOf(0x10), "not-completed");
  assert.equal(srsStateOf(0x00), "empty");
  for (const s of [0x10, 0x40, 0x50]) assert.notEqual(srsStateOf(s), "empty");
});

test("families: the two public seat codes are known; any other code stays unknown on a real car", () => {
  const a = classifySrsCode("930A60");
  assert.equal(a.family, "seat-occupancy");
  assert.equal(a.confidence, "verified-public");
  assert.equal(classifySrsCode("930a1c").family, "seat-occupancy");
  for (const raw of ["930A61", "123456", "93F001", "93F060", "000000", "FFFFFF"]) {
    const c = classifySrsCode(raw);
    assert.equal(c.family, "unknown", raw);
    assert.equal(c.confidence, "unknown", raw);
    assert.equal(c.known, false, raw);
  }
  assert.match(classifySrsCode("930A99").basis, /community-lore/);
  assert.doesNotMatch(classifySrsCode("123456").basis, /community-lore/);
});

test("families: simulator codes are recognised on the simulator only, and each family has a code", () => {
  for (const [code, k] of Object.entries(SRS_SIM_CODES)) {
    assert.equal(classifySrsCode(code, true).family, k.family);
    assert.equal(classifySrsCode(code, false).family, "unknown", `${code} must not be known on a real car`);
  }
  const have = new Set([...Object.values(SRS_SIM_CODES), ...Object.values(SRS_PUBLIC_CODES)].map((k) => k.family));
  for (const id of Object.keys(SRS_FAMILIES)) if (id !== "unknown") assert.ok(have.has(id as never), `no code for ${id}`);
});

test("urgency: the lamp bit is red, a failing code is red, stored only is yellow, empty is green", () => {
  assert.equal(inv([row("930A60", 0x89)]).urgency, "red");
  assert.equal(inv([row("930A60", 0x09)]).urgency, "red", "failing now is red even without the lamp bit");
  assert.equal(inv([row("930A60", 0x88)]).urgency, "red", "lamp bit alone is red");
  assert.equal(inv([row("930A60", 0x28)]).urgency, "yellow");
  assert.equal(inv([row("930A60", 0x0a)]).urgency, "yellow");
  assert.equal(inv([row("930A60", 0x04)]).urgency, "yellow");
  assert.equal(inv([]).urgency, "green");
  assert.equal(inv([], { lamp: "off" }).urgency, "green");
});

test("urgency: no answer is red, a lamp with no code is red, and an empty list never reads as a clean bill", () => {
  const n = inv([], { answered: false });
  assert.equal(n.urgency, "red");
  assert.equal(n.answered, false);
  assert.match(n.airbagNow, /No answer is not the same as no fault/);
  const l = inv([], { lamp: "on" });
  assert.equal(l.urgency, "red");
  assert.match(l.headline, /light is on and no code/);
  assert.equal(l.who, "dealer-or-specialist");
  assert.match(inv([]).airbagNow, /light is on in the car/);
});

test("crash: a crash record, or four codes failing at once, turns it red, stops the plan, and says do not rely on the airbag", () => {
  const c = inv([row("93F060", 0x09)], { simulated: true });
  assert.equal(c.crashPlausible, true);
  assert.equal(c.urgency, "red");
  assert.equal(c.checks[0]?.id, "crash-stop");
  assert.ok(!c.checks.some((x) => x.id === "reseat-battery-off" || x.id === "look-connectors"), "no do-it-yourself step on a crash");
  assert.match(c.airbagNow, /not working/);
  assert.equal(c.who, "dealer-or-specialist");
  const many = inv([row("111111", 9), row("222222", 9), row("333333", 9), row("444444", 9)]);
  assert.equal(many.crashPlausible, true);
  assert.match(many.crashReasons.join(" "), /guess/);
  assert.equal(inv([row("111111", 9), row("222222", 9), row("333333", 9)]).crashPlausible, false);
  assert.equal(inv([row("93F060", 0x09)]).crashPlausible, false, "a simulator code is not a crash on a real car");
});

test("unknown stays unknown: raw bytes, no cause, no invented family, and still red when it is failing", () => {
  const i = inv([row("9C4A10", 0x89, { snapshotHex: "01 02 03".replace(/ /g, ""), extendedHex: "FF" })]);
  const c = i.codes[0]!;
  assert.equal(c.classification.family, "unknown");
  assert.equal(c.classification.known, false);
  assert.deepEqual(c.causes, []);
  assert.equal(c.spaced, "9C 4A 10");
  assert.match(c.meaning, /do not know what this code means/);
  assert.equal(c.snapshot.hex, "01 02 03");
  assert.equal(c.urgency, "red");
  assert.ok(i.notes.some((n) => /not known to us/.test(n)));
  assert.equal(c.who, "dealer-or-specialist");
});

test("a code with no snapshot or extended record says the module did not store it", () => {
  const c = inv([row("930A60", 0x28)]).codes[0]!;
  assert.equal(c.snapshot.present, false);
  assert.match(c.snapshot.note, /did not store a snapshot/);
  assert.match(c.extended.note, /did not store extended data/);
});

test("seat occupancy: stored is something the owner can start on, active goes to the dealer, causes are in the public order", () => {
  const stored = inv([row("930A60", 0x28)]);
  assert.equal(stored.who, "owner");
  const ids = stored.checks.map((x) => x.id);
  assert.ok(ids.indexOf("power") < ids.indexOf("seat-wet"), "power management first, as the bulletin says");
  assert.ok(ids.indexOf("seat-wet") < ids.indexOf("look-connectors"));
  assert.equal(ids.at(-1), "reread");
  assert.equal(inv([row("930A60", 0x89)]).who, "dealer-or-specialist");
  assert.match(stored.codes[0]!.causes[0]!.text, /Moisture/);
  assert.ok(stored.codes[0]!.causes.every((x) => x.evidence === "verified-public"));
});

test("every code in the read is a row, in the order it came, duplicates included. Nothing is merged or ranked away", () => {
  const rows = [row("930A60", 0x28), row("930A60", 0x09), row("93F001", 0x04), row("ABCDEF", 0x00)];
  const i = inv(rows, { simulated: true });
  assert.deepEqual(i.codes.map((c) => c.raw), rows.map((r) => r.raw));
});

test("no step mentions measuring a circuit as something to do, and every danger is listed", () => {
  const all = SRS_CASES.flatMap((c) => c.dtcs.map((d) => d.code));
  const i = inv(all.map((c) => row(c, 0x89)), { simulated: true });
  for (const c of i.checks) if (/\b(measure|probe|test lamp|meter)\b/i.test(c.detail + (c.danger ?? ""))) assert.match(c.detail + (c.danger ?? ""), /\b(never|do not|not a job)\b/i, c.id);
  assert.ok(SRS_DANGERS.some((d) => /Never probe/.test(d.text)));
  assert.ok(SRS_DANGERS.some((d) => /wait/.test(d.text) && /do not give a number/.test(d.text)));
  assert.deepEqual(i.dangers, SRS_DANGERS);
});

test("reading the pretend car: each case comes back as built, and only 0x19 and 0x22 went to the wire", async () => {
  for (const id of SRS_CASE_IDS) {
    const { r, rec } = await readCase(id);
    const want = SRS_CASES.find((c) => c.id === id)!;
    assert.equal(r.answered, true, id);
    assert.deepEqual(r.rows.map((x) => x.raw), want.dtcs.map((d) => d.code), id);
    assert.deepEqual(r.rows.map((x) => x.status), want.dtcs.map((d) => d.status), id);
    for (const s of rec.sent) assert.ok(s.hex.startsWith("19") || s.hex.startsWith("22"), `${id}: ${s.hex}`);
    assert.equal(rec.sent.some((s) => s.target === 0x01 && s.hex.startsWith("19") && !/^190[246]/.test(s.hex)), false);
    assert.equal(r.others.length, 2);
  }
  const { r } = await readCase("seat-mat");
  assert.ok(r.rows[0]!.snapshotHex?.endsWith("01027B001C4E20"), r.rows[0]!.snapshotHex);
  assert.ok(r.rows[0]!.extendedHex?.endsWith("0104"), r.rows[0]!.extendedHex);
});

test("the whole read of the pretend car gives the five owner cases and the investigation matches", async () => {
  const expect: Record<SrsCaseId, { urgency: string; family?: string; crash?: boolean }> = {
    clean: { urgency: "green" },
    "seat-mat": { urgency: "red", family: "seat-occupancy" },
    "seat-mat-dry": { urgency: "yellow", family: "seat-occupancy" },
    "belt-switch": { urgency: "red", family: "belt-switch" },
    "crash-flag": { urgency: "red", family: "crash-record", crash: true },
    "intermittent-connector": { urgency: "yellow", family: "seat-connector" },
  };
  for (const id of SRS_CASE_IDS) {
    const { r } = await readCase(id);
    const i = investigateSrs({ read: r, simulated: true });
    assert.equal(i.urgency, expect[id].urgency, id);
    if (expect[id].family) assert.ok(i.codes.some((c) => c.classification.family === expect[id].family), id);
    assert.equal(i.crashPlausible, expect[id].crash ?? false, id);
  }
});

test("the wall: every service other than a listed read is refused before it reaches the link", async () => {
  for (let sid = 0; sid < 256; sid++) {
    if (sid === 0x19 || sid === 0x22) continue;
    for (const target of [0x01, 0x12]) assert.notEqual(srsFrameRefusal(target, [sid, 0x01, 0x02, 0x03]), "", `0x${sid.toString(16)}`);
  }
  assert.equal(srsFrameRefusal(0x01, [0x19, 0x02, 0xff]), "");
  assert.equal(srsFrameRefusal(0x01, [0x19, 0x04, 0x93, 0x0a, 0x60, 0xff]), "");
  assert.equal(srsFrameRefusal(0x01, [0x19, 0x06, 0x93, 0x0a, 0x60, 0xff]), "");
  assert.notEqual(srsFrameRefusal(0x12, [0x19, 0x04, 0x93, 0x0a, 0x60, 0xff]), "", "records only from the airbag module");
  for (let sub = 0; sub < 256; sub++) if (![0x02, 0x04, 0x06].includes(sub)) assert.notEqual(srsFrameRefusal(0x01, [0x19, sub, 0x01, 0x02, 0x03, 0xff]), "", `19 ${sub}`);
  assert.notEqual(srsFrameRefusal(0x01, [0x19, 0x02]), "");
  assert.notEqual(srsFrameRefusal(0x01, []), "");
  assert.equal(srsFrameRefusal(0x01, [0x22, 0xf1, 0x95]), "");
  assert.notEqual(srsFrameRefusal(0x01, [0x22, 0x40, 0x00]), "", "no other block");
  assert.notEqual(srsFrameRefusal(0x12, [0x22, 0xf1, 0x95]), "");
  assert.notEqual(srsFrameRefusal(0x01, [0x22, 0xf1, 0x95, 0xf1, 0x87]), "", "one block at a time");
  const rec = new Rec(new SimTransport(proCar().car));
  const t = srsLookOnly(rec);
  for (const f of [[0x14, 0xff, 0xff, 0xff], [0x2e, 0x40, 0x00, 0x01], [0x31, 0x01, 0xff, 0x00], [0x2f, 0x01, 0x02, 0x03], [0x11, 0x01], [0x27, 0x01], [0x10, 0x03], [0x3e, 0x00], [0x85, 0x02], [0x28, 0x03, 0x01]]) {
    await assert.rejects(t.request(0x01, Uint8Array.from(f)), SrsReadRefused);
  }
  assert.equal(rec.sent.length, 0, "nothing reached the link");
});

test("before and after: a seat mat code that dried is better, still stored, and the clear route is explained", () => {
  const before = inv([row("930A60", 0x89)]);
  const after = inv([row("930A60", 0x28)]);
  const d = compareSrs(before, after);
  assert.equal(d.codes[0]!.change, "better");
  assert.equal(d.verdict, "better");
  assert.equal(d.countChanged, false);
  assert.match(d.codes[0]!.line, /still stored/);
  assert.ok(d.honest.some((h) => /does not clear airbag codes/.test(h)));
  assert.ok(d.honest.some((h) => /stay until it is cleared/.test(h)));
  assert.equal(d.clearRoute, SRS_CLEAR_ROUTE);
  assert.ok(SRS_CLEAR_ROUTE.some((l) => /removes the stored record, not the cause/.test(l)));
  assert.ok(SRS_CLEAR_ROUTE.some((l) => /dealer or an airbag specialist/.test(l)));
});

test("before and after: gone, still failing, worse, new, came back, count changed, unreadable", () => {
  const seat = inv([row("930A60", 0x89)]);
  const clean = inv([]);
  const gone = compareSrs(seat, clean);
  assert.equal(gone.verdict, "gone");
  assert.equal(gone.codes[0]!.change, "gone");
  assert.equal(gone.countChanged, true);
  assert.match(gone.honest.join(" "), /several ignition cycles/);
  assert.equal(gone.clearRoute, null, "nothing left stored, nothing to clear");
  assert.equal(compareSrs(seat, seat).codes[0]!.change, "still-active");
  assert.equal(compareSrs(seat, seat).verdict, "same");
  const stored = inv([row("930A60", 0x28)]);
  assert.equal(compareSrs(stored, stored).codes[0]!.change, "still-stored");
  assert.equal(compareSrs(stored, seat).codes[0]!.change, "worse");
  assert.equal(compareSrs(stored, seat).verdict, "worse");
  const more = inv([row("930A60", 0x28), row("930A1C", 0x28)]);
  const n = compareSrs(stored, more);
  assert.equal(n.codes.find((c) => c.raw === "930A1C")!.change, "new");
  assert.equal(n.verdict, "worse");
  const back = compareSrs(clean, seat, [seat]);
  assert.equal(back.codes[0]!.change, "came-back");
  assert.equal(back.verdict, "worse");
  const silent = compareSrs(seat, inv([], { answered: false }));
  assert.equal(silent.verdict, "unreadable");
  assert.match(silent.honest.join(" "), /No answer is not the same as a clean list/);
  const lamp = compareSrs(seat, inv([row("930A60", 0xa8)]));
  assert.equal(lamp.lampStillRequested, true);
  assert.match(lamp.honest.join(" "), /still asks for the airbag light/);
});

test("a record that could not be read is not reported as 'the module stored none', and is not counted as a change", async () => {
  const pc = proCar();
  applySrsCase(pc.car, "seat-mat");
  const sim = new SimTransport(pc.car);
  const flaky: DiagTransport = { name: "flaky", open: () => sim.open(), close: () => sim.close(), request: (t, d) => (d[0] === 0x19 && d[1] === 0x04 ? Promise.reject(new TimeoutError("lost")) : sim.request(t, d)) };
  const r = await readSrs(new DiagClient(flaky), []);
  assert.equal(r.rows[0]!.snapshotUnread, true);
  assert.ok(r.rows[0]!.extendedHex);
  const i = investigateSrs({ read: r, simulated: true });
  assert.equal(i.codes[0]!.snapshot.unread, true);
  assert.match(i.codes[0]!.snapshot.note, /failed, so we cannot say/);
  const full = investigateSrs({ read: (await readCase("seat-mat")).r, simulated: true });
  assert.equal(compareSrs(full, i).codes[0]!.snapshotChanged, false);
  const none = investigateSrs({ read: (await readCase("belt-switch")).r, simulated: true });
  assert.match(none.codes[0]!.snapshot.note, /did not store a snapshot/, "a real 'none' still says so");
});

test("before and after: changed record bytes are reported as changed, with no claim about what they mean", () => {
  const a = inv([row("930A60", 0x28, { extendedHex: "0102" })]);
  const b = inv([row("930A60", 0x28, { extendedHex: "0103" })]);
  const d = compareSrs(a, b);
  assert.equal(d.codes[0]!.extendedChanged, true);
  assert.equal(d.codes[0]!.snapshotChanged, false);
  assert.match(d.codes[0]!.line, /cannot say what that means/);
});

test("the report keeps every airbag row, red or not, known or not, and says it changed nothing", () => {
  const rows = [row("930A60", 0x89), row("930A1C", 0x28), row("9C4A10", 0x04), row("93F060", 0x09)];
  const i = inv(rows, { simulated: false });
  const t = srsReportText(i, { vin: "WBA000A05F0000001", takenAt: "2026-12-24T10:00:00.000Z", label: "before repair" });
  for (const r of rows) assert.ok(t.includes(r.raw.match(/../g)!.join(" ")), `${r.raw} missing`);
  assert.match(t, /AIRBAG CODES \(4\)/);
  assert.match(t, /Read only\. This report was made without clearing or changing anything/);
  assert.match(t, /WBA000A05F0000001/);
  assert.match(t, /Unknown code\. Raw bytes only/);
  assert.match(t, /BEFORE YOU TOUCH ANYTHING/);
  assert.doesNotMatch(t, /SRS_[A-Z]+/, "no internal name in a report the owner takes to a dealer");
  const none = srsReportText(inv([], { answered: false }));
  assert.match(none, /did not answer\. That is not the same as no codes/);
  const withDiff = srsReportText(inv([row("930A60", 0x28)]), { diff: compareSrs(inv([row("930A60", 0x89)]), inv([row("930A60", 0x28)])), done: ["power"] });
  assert.match(withDiff, /BEFORE AND AFTER/);
  assert.match(withDiff, /IF A CODE STAYS STORED AFTER THE REPAIR/);
  assert.match(withDiff, /\[x\] Test the battery/);
});
