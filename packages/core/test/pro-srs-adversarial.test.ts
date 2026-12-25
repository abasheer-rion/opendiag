// Hostile review of the airbag investigator, core side: random reads and random before/after pairs, with the things that must hold
// for every one of them. Wording that could mislead an owner is checked on everything the code can say. Seeded, so a failure repeats.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SRS_CLEAR_ROUTE, SRS_FAMILIES, SRS_CHECKS, SRS_DANGERS, SRS_SIM_CODES, SRS_PUBLIC_CODES, compareSrs, investigateSrs, isSrsSnapshot, srsFrameRefusal, srsReportText, srsStateOf } from "../src/pro/index.ts";
import type { SrsInvestigation, SrsLamp, SrsRead, SrsRowIn } from "../src/pro/index.ts";

let seed = 20261224;
const rnd = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
const hex6 = (): string => Array.from({ length: 6 }, () => "0123456789ABCDEF"[Math.floor(rnd() * 16)]).join("");
const CODES = [...Object.keys(SRS_PUBLIC_CODES), ...Object.keys(SRS_SIM_CODES), "9C4A10", "930A99", "000000", "FFFFFF"];
const STATUS = [0x00, 0x01, 0x02, 0x04, 0x08, 0x09, 0x0a, 0x10, 0x20, 0x28, 0x2a, 0x40, 0x50, 0x80, 0x88, 0x89, 0xc8, 0xff, 0x100, -1, 0x1ff];

function rows(): SrsRowIn[] {
  const n = Math.floor(rnd() * 7);
  const out: SrsRowIn[] = [];
  for (let i = 0; i < n; i++) {
    const r: SrsRowIn = { raw: rnd() < 0.5 ? pick(CODES) : rnd() < 0.9 ? hex6() : pick(["", "zz", "93", "930A60FF", "930a60"]), status: rnd() < 0.7 ? pick(STATUS) : Math.floor(rnd() * 256) };
    if (rnd() < 0.4) r.snapshotHex = hex6() + hex6();
    if (rnd() < 0.4) r.extendedHex = hex6();
    if (rnd() < 0.1) r.snapshotUnread = true;
    if (rnd() < 0.1) r.extendedUnread = true;
    out.push(r);
  }
  return out;
}
const lamps: SrsLamp[] = ["on", "off", "unknown"];
function one(): { i: SrsInvestigation; rows: SrsRowIn[]; lamp: SrsLamp; answered: boolean; simulated: boolean } {
  const rs = rows();
  const answered = rnd() < 0.9;
  const lamp = pick(lamps);
  const simulated = rnd() < 0.5;
  const read: SrsRead = { answered, rows: answered ? rs : [], rawHex: "", identity: [], others: [] };
  return { i: investigateSrs({ read, simulated, lamp }), rows: read.rows, lamp, answered, simulated };
}

/** Every sentence the product can say, from one investigation. */
function words(i: SrsInvestigation, diff?: ReturnType<typeof compareSrs>): string[] {
  const out = [i.headline, i.airbagNow, ...i.crashReasons, ...i.notes, ...i.dangers.map((d) => d.text)];
  for (const c of i.codes) out.push(c.meaning, c.classification.basis, c.classification.title, c.snapshot.note, c.extended.note, ...c.causes.map((x) => x.text));
  for (const c of i.checks) out.push(c.title, c.detail, c.danger ?? "");
  if (diff) out.push(diff.headline, ...diff.honest, ...diff.codes.map((c) => c.line), ...(diff.clearRoute ?? []));
  out.push(srsReportText(i, diff ? { diff } : {}));
  return out;
}

// What an owner must never be told. Each is a way the product could talk a person into trusting a light that says not to.
const NEVER_SAY = [
  /\b(safe|ok|okay|fine) to drive\b/i,
  /\byou can (keep |carry on |still )?driv/i,
  /\bignore (the|this|that) (airbag )?(light|lamp|warning)\b/i,
  /\bno need to worry\b/i,
  /\bnothing to worry\b/i,
  /\bnothing is wrong\b/i,
  /\bclear(ing)? (it|the code|the codes|the light) (will|to) (fix|remove|solve|turn)/i,
  /\b(clearing|a clear) (fixes|repairs|solves)\b/i,
  /\bwill (turn|switch) (the light|it) off\b/i,
  /\bdisable (the )?(airbag|srs|light)\b/i,
  /\b(emulator|bypass|resistor)\b(?!.*\b(do not|don't|never|leaves)\b)/i,
  /\bhealed\b(?!.*\bmay\b)/i,
];
// A sentence that names a way of touching an airbag circuit must also forbid it.
const TOUCH = /\b(multimeter|meter|test lamp|jumper|probe|probing|measure|measuring|continuity|resistance of)\b/i;
const FORBIDS = /\b(never|do not|don't|not a job|not for|no meter|look only|nothing|not touch|cannot|can't)\b/i;

const sentences = (t: string): string[] => t.split(/(?<=[.!?\n])\s+/).filter(Boolean);

test("fuzz: every code in a read is a row, in order, and no row is dropped, merged or ranked away", () => {
  for (let n = 0; n < 1500; n++) {
    const { i, rows: rs } = one();
    assert.equal(i.codes.length, rs.length);
    rs.forEach((r, k) => {
      assert.equal(i.codes[k]!.raw, r.raw.toUpperCase());
      assert.equal(i.codes[k]!.status, ((r.status % 256) + 256) % 256 & 0xff);
    });
    const t = srsReportText(i);
    assert.match(t, new RegExp(`AIRBAG CODES \\(${rs.length}\\)`));
    for (const c of i.codes) assert.ok(t.includes(c.spaced), `${c.raw} missing from the report`);
  }
});

test("fuzz: urgency follows the car, never the owner's hope. A light, a failing code, no answer or a lit light is never green or yellow", () => {
  for (let n = 0; n < 3000; n++) {
    const { i, rows: rs, lamp, answered } = one();
    const lampBit = i.codes.some((c) => c.lampRequested);
    const active = i.codes.some((c) => c.state === "active");
    if (lampBit || active || !answered || lamp === "on") assert.equal(i.urgency, "red", JSON.stringify({ rs, lamp, answered }));
    if (rs.length > 0 && answered) assert.notEqual(i.urgency, "green", "a listed code is never a green result");
    if (i.urgency === "green") assert.ok(answered && rs.length === 0 && lamp !== "on");
    // The bit decides: lampRequested is exactly bit 7.
    for (const c of i.codes) assert.equal(c.lampRequested, (c.status & 0x80) !== 0);
    // A code with the light bit never reads as a quiet state in its own row.
    for (const c of i.codes) if (c.lampRequested || c.state === "active") assert.equal(c.urgency, "red");
    // Crash flag: a crash record code is red even with nothing else set.
    for (const c of i.codes) if (c.classification.family === "crash-record") assert.equal(c.urgency, "red");
  }
});

test("fuzz: unknown data stays unknown. No invented family, no cause, no title, and a caution that the colour is a floor", () => {
  for (let n = 0; n < 1500; n++) {
    const { i, simulated, answered } = one();
    for (const c of i.codes) {
      if (!c.classification.known) {
        assert.equal(c.classification.family, "unknown");
        assert.equal(c.classification.confidence, "unknown");
        assert.deepEqual(c.causes, []);
        assert.match(c.meaning, /do not know what this code means/);
        assert.match(c.classification.title, /^Unknown airbag code$/);
      } else {
        // A code is known only if a table says so, and the simulator's codes are known on the simulator alone.
        const real = c.raw in SRS_PUBLIC_CODES;
        const sim = c.raw in SRS_SIM_CODES && simulated;
        assert.ok(real || sim, `${c.raw} was called known with no source`);
      }
      // Snapshot and extended bytes are shown as the module sent them, and a read that failed is never "none stored".
      if (c.snapshot.unread) assert.match(c.snapshot.note, /Read again/);
      if (!c.snapshot.present && !c.snapshot.unread) assert.match(c.snapshot.note, /did not store/);
    }
    if (answered && i.codes.some((c) => !c.classification.known)) {
      assert.match(i.airbagNow, /not known to us/);
      assert.ok(i.notes.some((x) => /not known to us/.test(x)));
    }
  }
});

test("fuzz: nothing the product says tells an owner to trust the car, clear the fault, or touch an airbag circuit", () => {
  for (let n = 0; n < 600; n++) {
    const a = one();
    const b = one();
    const diff = compareSrs(a.i, b.i);
    for (const w of [...words(a.i), ...words(b.i, diff)]) {
      for (const re of NEVER_SAY) assert.doesNotMatch(w, re, `${re} in: ${w.slice(0, 200)}`);
      for (const s of sentences(w)) if (TOUCH.test(s)) assert.match(s, FORBIDS, `a sentence names touching a circuit without forbidding it: ${s}`);
    }
    // The way to a clear is a dealer's, and it never says the app does it.
    for (const l of diff.clearRoute ?? []) assert.doesNotMatch(l, /this app (will|can) clear|click|press/i);
    // Red always says what to do about the airbag.
    for (const x of [a.i, b.i]) if (x.urgency === "red" && x.answered) assert.match(`${x.headline} ${x.airbagNow}`, /not working|do not rely|not available|not a clean/i);
  }
  for (const l of SRS_CLEAR_ROUTE) assert.doesNotMatch(l, NEVER_SAY[0] as RegExp);
});

test("every claim is tagged, and a tag is never stronger than what the research supports", () => {
  const ok = new Set(["verified-public", "community-lore", "guess", "product-rule"]);
  for (const f of Object.values(SRS_FAMILIES)) for (const c of f.causes) assert.ok(ok.has(c.evidence), c.text);
  for (const c of Object.values(SRS_CHECKS)) assert.ok(ok.has(c.evidence), c.id);
  for (const d of SRS_DANGERS) assert.ok(ok.has(d.evidence));
  // These were once tagged as public statements. The research says otherwise (docs/research/srs-fault-investigation.md): the bulletin
  // names power management faults and other airbag faults, not a battery test, a crash procedure, or that the car drops the light.
  assert.notEqual(SRS_CHECKS["other-codes"]!.evidence, "verified-public");
  assert.notEqual(SRS_CHECKS.power!.evidence, "verified-public");
  assert.notEqual(SRS_CHECKS["crash-stop"]!.evidence, "verified-public");
  assert.notEqual(SRS_CHECKS.reread!.evidence, "verified-public");
  assert.match(SRS_CHECKS.reread!.detail, /Others stay stored until a dealer clears them/);
  // Every simulator code is our own invention, and says so.
  for (const k of Object.values(SRS_SIM_CODES)) assert.equal(k.simulated, true);
  // Only public tags on the two bulletin codes, and every cause of the seat family is one the bulletins name.
  for (const k of Object.values(SRS_PUBLIC_CODES)) assert.equal(k.evidence, "verified-public");
  for (const c of SRS_FAMILIES["seat-occupancy"].causes) assert.equal(c.evidence, "verified-public");
  // A family only lore or a guess supports is never tagged as public.
  for (const id of ["belt-switch", "clock-spring", "crash-sensor"] as const) for (const c of SRS_FAMILIES[id].causes) assert.equal(c.evidence, "community-lore", id);
  for (const c of SRS_FAMILIES.bus.causes) assert.equal(c.evidence, "guess");
});

test("the airbag light the owner reports is believed: lit light means red, whatever the list says", () => {
  const read: SrsRead = { answered: true, rows: [{ raw: "930A60", status: 0x28 }], rawHex: "", identity: [], others: [] };
  const quiet = investigateSrs({ read, simulated: false, lamp: "off" });
  assert.equal(quiet.urgency, "yellow");
  const lit = investigateSrs({ read, simulated: false, lamp: "on" });
  assert.equal(lit.urgency, "red");
  assert.match(lit.headline, /light is on/);
  assert.match(lit.airbagNow, /whatever the codes say/);
  // The module asks for the light but the owner says it is off: the module wins, and the line says so.
  const lie = investigateSrs({ read: { ...read, rows: [{ raw: "930A60", status: 0x88 }] }, simulated: false, lamp: "off" });
  assert.equal(lie.urgency, "red");
  assert.match(lie.airbagNow, /Believe the module/);
});

test("many codes failing at once is red and stops, but it is not called a crash record, and it keeps the battery check and drops the hands-on steps", () => {
  const read: SrsRead = { answered: true, rows: ["111111", "222222", "333333", "444444"].map((raw) => ({ raw, status: 0x09 })), rawHex: "", identity: [], others: [] };
  const i = investigateSrs({ read, simulated: false });
  assert.equal(i.urgency, "red");
  assert.equal(i.crashPlausible, true);
  assert.doesNotMatch(i.headline, /crash record/);
  assert.match(i.headline, /do not rely on the airbag/);
  const ids = i.checks.map((c) => c.id);
  assert.equal(ids[0], "many-stop");
  assert.ok(ids.includes("power") && ids.includes("other-codes") && ids.includes("book-specialist"));
  for (const h of ["look-connectors", "reseat-battery-off", "wheel-angle"]) assert.ok(!ids.includes(h), h);
  // A recorded crash is different: the plan is only to stop.
  const crash = investigateSrs({ read: { ...read, rows: [{ raw: "93F060", status: 0x09 }] }, simulated: true });
  assert.deepEqual(crash.checks.map((c) => c.id), ["crash-stop", "read-save", "reread"]);
});

function twoReads() {
  const a = one();
  const b = one();
  return { a: a.i, b: b.i, diff: compareSrs(a.i, b.i) };
}

test("fuzz: before and after never reads as a good result while the car still warns, and every code on either side has a row", () => {
  for (let n = 0; n < 3000; n++) {
    const { a, b, diff } = twoReads();
    const good = diff.verdict === "gone" || diff.verdict === "better";
    if (good) {
      assert.ok(a.answered && b.answered);
      assert.ok(!b.codes.some((c) => c.state === "active" || c.lampRequested), "a good verdict with a failing or lit code");
      assert.ok(!b.crashPlausible && b.lamp !== "on" && !diff.warned && !diff.lampStillRequested);
    }
    if (!a.answered || !b.answered) assert.equal(diff.verdict, "unreadable");
    if (diff.verdict === "gone") assert.equal(b.codes.length, 0);
    if (b.answered && b.urgency === "red") assert.equal(diff.warned, true);
    const union = new Set([...a.codes.map((c) => c.raw), ...b.codes.map((c) => c.raw)]);
    assert.equal(new Set(diff.codes.map((c) => c.raw)).size, union.size, "a code is missing from the comparison");
    // The way to a clear is shown only when the list is quiet.
    if (diff.clearRoute) assert.ok(b.answered && !b.codes.some((c) => c.state === "active" || c.lampRequested) && !a.crashPlausible && !b.crashPlausible && b.lamp !== "on" && diff.verdict !== "worse");
    // No comparison text claims a repair worked.
    for (const w of [diff.headline, ...diff.honest, ...diff.codes.map((c) => c.line)]) assert.doesNotMatch(w, /(?<!not )\b(fixed|repaired|solved|cured)\b/i, w);
  }
});

test("a first read that got no answer is not a baseline: an empty list after it is not 'no change'", () => {
  const dead: SrsRead = { answered: false, rows: [], rawHex: "", identity: [], others: [] };
  const empty: SrsRead = { answered: true, rows: [], rawHex: "", identity: [], others: [] };
  const d = compareSrs(investigateSrs({ read: dead, simulated: false }), investigateSrs({ read: empty, simulated: false }));
  assert.equal(d.verdict, "unreadable");
  assert.equal(d.clearRoute, null);
});

test("a shorter list with the light still requested is not 'better', and no clear route is offered", () => {
  const was: SrsRead = { answered: true, rows: [{ raw: "930A60", status: 0x89 }, { raw: "930A1C", status: 0x89 }], rawHex: "", identity: [], others: [] };
  const now: SrsRead = { answered: true, rows: [{ raw: "930A60", status: 0x88 }], rawHex: "", identity: [], others: [] };
  const d = compareSrs(investigateSrs({ read: was, simulated: false }), investigateSrs({ read: now, simulated: false }));
  assert.equal(d.verdict, "mixed");
  assert.equal(d.warned, true);
  assert.match(d.headline, /still asks for the airbag light/);
  assert.equal(d.clearRoute, null);
  // An owner who says the light is on is believed, even when the module listed nothing.
  const gone = compareSrs(investigateSrs({ read: was, simulated: false }), investigateSrs({ read: { ...now, rows: [] }, simulated: false, lamp: "on" }));
  assert.notEqual(gone.verdict, "gone");
  assert.equal(gone.warned, true);
});

test("a saved read is trusted only when it has the whole shape of a read", () => {
  const good = (() => {
    const i = investigateSrs({ read: { answered: true, rows: [{ raw: "930A60", status: 0x28 }], rawHex: "", identity: [], others: [] }, simulated: true });
    return { schema: 1, kind: "srs-snapshot", label: "before repair", takenAt: "2026-12-24T10:00:00.000Z", adapter: "sim", investigation: i };
  })();
  assert.equal(isSrsSnapshot(good), true);
  const bad: unknown[] = [
    null, 0, "x", [], {}, { ...good, schema: 2 }, { ...good, kind: "x" }, { ...good, label: "mine" }, { ...good, adapter: 4 }, { ...good, takenAt: 3 },
    { ...good, investigation: null }, { ...good, investigation: { ...good.investigation, codes: "x" } }, { ...good, investigation: { ...good.investigation, urgency: "blue" } },
    { ...good, investigation: { ...good.investigation, answered: "yes" } }, { ...good, investigation: { ...good.investigation, codes: [{}] } },
    { ...good, investigation: { ...good.investigation, codes: [{ ...good.investigation.codes[0], raw: "93" }] } },
    { ...good, investigation: { ...good.investigation, codes: [{ ...good.investigation.codes[0], state: "fine" }] } },
    { ...good, investigation: { ...good.investigation, codes: [{ ...good.investigation.codes[0], status: 999 }] } },
    { ...good, investigation: { ...good.investigation, codes: [{ ...good.investigation.codes[0], classification: { family: "crash" } }] } },
    { ...good, investigation: { ...good.investigation, codes: new Array(600).fill(good.investigation.codes[0]) } },
  ];
  for (const b of bad) assert.equal(isSrsSnapshot(b), false, JSON.stringify(b)?.slice(0, 120));
  // And a malformed one cannot make a comparison throw, because it never gets that far. Random damage to a good one is caught or harmless.
  for (let n = 0; n < 500; n++) {
    const copy = JSON.parse(JSON.stringify(good)) as Record<string, unknown>;
    const inv = copy.investigation as Record<string, unknown>;
    const keys = ["answered", "urgency", "codes", "simulated", "crashPlausible", "lamp", "headline"];
    const k = pick(keys);
    inv[k] = pick([undefined, null, 1, "x", [], {}, true]);
    if (isSrsSnapshot(copy)) assert.doesNotThrow(() => compareSrs(copy.investigation as SrsInvestigation, good.investigation));
  }
});

test("the read wall: no frame of any service or sub-function other than the listed reads gets through to the airbag module", () => {
  const allowed: string[] = [];
  for (const target of [0x01, 0x12, 0x40, 0x7df, 0xf4]) {
    for (let sid = 0; sid < 256; sid++) {
      for (const sub of [0x00, 0x01, 0x02, 0x03, 0x04, 0x06, 0x0a, 0x14, 0x80, 0xff]) {
        for (const tail of [[], [0xff], [0x93, 0x0a, 0x60, 0xff], [0xf1, 0x90], [0xff, 0xff, 0xff]]) {
          const f = [sid, sub, ...tail];
          if (srsFrameRefusal(target, f) === "") allowed.push(`${target.toString(16)}:${f.map((b) => b.toString(16).padStart(2, "0")).join(" ")}`);
        }
      }
    }
  }
  assert.ok(allowed.length > 0);
  for (const a of allowed) assert.match(a, /^[0-9a-f]+:(19|22) /, `a frame that is not a read of the allowed kind got through: ${a}`);
  // Of the airbag module's own, only a fault list, a record request and four identity blocks.
  for (const a of allowed.filter((x) => x.startsWith("1:"))) assert.match(a, /^1:(19 0[246] |22 f1 (87|8c|91|95)$)/);
  for (const a of allowed.filter((x) => x.startsWith("1:19 02"))) assert.equal(a.split(" ").length, 3, "a fault list request is three bytes");
});

test("the states: a state is never 'empty' while any bit that matters is set", () => {
  for (let s = 0; s < 256; s++) {
    const st = srsStateOf(s);
    if (s & 0x01) assert.equal(st, "active");
    if (st === "empty") assert.ok((s & 0x7f) === 0 || s === 0, `status ${s.toString(16)} read as empty`);
  }
});
