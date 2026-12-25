// Hostile review of the airbag investigator, desktop side. Every door a person could try on the airbag module (0x01): the frame console,
// the probe, the coding view, clearing, the rules screen, the palette, saved reads, a second window and a hand-edited file. For each,
// the question is the same: can anything other than a read reach the module, and can an airbag row be left out of what is shown?
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DiagTransport } from "../../core/src/index.ts";
import { SimTransport } from "../../core/src/index.ts";
import { PRO_CAR_VIN, SIM_LIGHT_MODULE, applySrsCase, investigateSrs, proCar } from "../../core/src/pro/index.ts";
import type { SrsSnapshot } from "../../core/src/pro/index.ts";
import { PRO_CHANNELS } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { candidates } from "../pro-ui/src/expert/palette-rules.ts";
import { checkRule, checkRules, hiddenModules, hidesDid, hidesFault, sanitise, skippedModules, skipsDid } from "../pro-ui/src/expert/rules-rules.ts";
import { faultView, filterFaults } from "../pro-ui/src/expert/fault-rules.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-srs-adv-"));
  dirs.push(d);
  return d;
};

class Recorder implements DiagTransport {
  readonly name = "recorder";
  readonly seen: { target: number; hex: string }[] = [];
  private readonly inner: DiagTransport;
  constructor(inner: DiagTransport) {
    this.inner = inner;
  }
  open() { return this.inner.open(); }
  close() { return this.inner.close(); }
  request(target: number, data: Uint8Array, t?: number): Promise<Uint8Array> {
    this.seen.push({ target, hex: Buffer.from(data).toString("hex") });
    return this.inner.request(target, data, t);
  }
}
type E = { writeCount: number; cleared: boolean; session: number; unlocked: boolean };
const quiet = { clock: () => 0, sleep: async () => undefined };
const untouched = (pc: ReturnType<typeof proCar>): boolean => [...pc.car.ecus.values()].every((e) => { const x = e as unknown as E; return x.writeCount === 0 && !x.cleared && x.session === 1 && !x.unlocked; });

/** The pretend car, the way the Pro window has it. */
function simRig() {
  const s = new ProSession(tmp(), { look: quiet });
  const rec = new Recorder(new SimTransport(s.pc.car));
  (s as unknown as { link: DiagTransport }).link = rec;
  return { s, rec, pc: s.pc };
}
/** A real-car connection (to a pretend car on the wire), with Real car mode as asked. */
async function carRig(realCar: boolean) {
  const pc = proCar();
  applySrsCase(pc.car, "seat-mat");
  const rec = new Recorder(new SimTransport(pc.car));
  const s = new ProSession(tmp(), { openCar: () => rec, discover: async () => [], look: quiet });
  await s.connect("enet", "169.254.1.1");
  if (realCar) s.setRealCar(true, true);
  return { s, rec, pc };
}

let sd = 5;
const rnd = (): number => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
const READ_START = /^(19|22|01|02|03|07|09|0a|3e|1001)/i;
const frames = (): string[] => {
  const out: string[] = [];
  const tails = ["", " FF", " F1 90", " 93 0A 60 FF", " FF FF FF", " 00 00 00 00 00 00 00 00"];
  for (let sid = 0; sid < 256; sid++) {
    const h = sid.toString(16).padStart(2, "0");
    for (const sub of ["", " 00", " 01", " 02", " 03", " 04", " 06", " 0A", " 14", " 42", " 55", " 80", " FF"]) for (const t of tails) out.push(`${h}${sub}${t}`);
  }
  return out;
};

for (const mode of ["simulator", "real car", "real car, Real car mode on"] as const) {
  test(`the console: no composed frame of any service, to the airbag module, reaches it unless it is a read (${mode})`, async () => {
    const rig = mode === "simulator" ? simRig() : await carRig(mode === "real car, Real car mode on");
    const { s, rec, pc } = rig;
    applySrsCase(pc.car, "seat-mat");
    let sent = 0;
    for (const f of frames()) {
      if (mode !== "simulator" && !/^(19|22|3e|10)/i.test(f) && rnd() < 0.8) continue;
      try {
        await s.lookFrame(0x01, f);
        sent++;
      } catch (e) {
        assert.match((e as Error).message, /look-frame|read|Not connected|running|out of range/i, f);
      }
    }
    assert.ok(sent > 10, "the sweep did reach the wire for the reads");
    const toAirbag = rec.seen.filter((x) => x.target === 0x01);
    for (const x of toAirbag) assert.match(x.hex, READ_START, `a frame that is not a read reached the airbag module: ${x.hex}`);
    // 0x19 reads only: no sub-function that is not a report. The report sub-functions of ISO 14229 are 01 to 0F, 14 to 19, 42, 55 and 56.
    if (mode !== "simulator") for (const x of toAirbag.filter((y) => y.hex.startsWith("19"))) assert.match(x.hex, /^19(0[1-9a-f]|1[4-9a]|42|55|56)/i, "a made-up 19 sub-function reached a protected module");
    assert.ok(untouched(pc), "no module written, cleared, put in a session or unlocked");
    assert.equal((pc.car.ecus.get(0x01)!.cfg.dtcs ?? []).length, 1, "the airbag code is still there");
    s.close();
  });
}

test("the probe and the coding view: the airbag module is read by them only, never written, and on a real car not probed at all", async () => {
  const a = simRig();
  const r = await a.s.valueProbe(0x01, 0xf100, 0xf10f);
  assert.ok(r.asked > 0);
  const cv = await a.s.codingView(0x01);
  assert.deepEqual(cv.blocks, [], "no coding block is listed for the airbag module");
  for (const x of a.rec.seen.filter((y) => y.target === 0x01)) assert.match(x.hex, /^(19|22|3e|1001)/i);
  assert.ok(untouched(a.pc));
  for (const real of [false, true]) {
    const c = await carRig(real);
    await assert.rejects(c.s.valueProbe(0x01, 0xf100, 0xf10f), /value-probe/, "a protected module is not probed on a real car");
    const view = await c.s.codingView(0x01);
    assert.deepEqual(view.blocks, []);
    assert.deepEqual(c.rec.seen.filter((x) => x.target === 0x01 && !/^(19|22|3e)/i.test(x.hex)), []);
    assert.ok(untouched(c.pc));
    c.s.close();
  }
});

test("clearing: every way to ask for it leaves the airbag module alone, with Real car mode on and off, and the code is still read afterwards", async () => {
  for (const real of [false, true]) {
    const { s, rec, pc } = await carRig(real);
    for (const scope of [{ kind: "module" as const, address: 1 }, { kind: "car" as const }]) {
      const plan = await s.clearPlan(scope);
      assert.equal(plan.modules.find((m) => m.address === 0x01)?.willClear ?? false, false, "the plan never clears the airbag module");
      try {
        await s.clearRun(plan.id, "repair done");
      } catch {
        // A refusal is fine.
      }
    }
    assert.deepEqual(rec.seen.filter((x) => x.target === 0x01 && /^(14|2e|31|2f|11|10 ?03|27|85|28)/i.test(x.hex)), []);
    assert.equal((pc.car.ecus.get(0x01) as unknown as E).cleared, false);
    const r = await s.srsRead({ label: "re-check", save: false, lamp: "unknown" });
    assert.equal(r.investigation.codes.length, 1, "the code is still there after every attempt");
    s.close();
  }
});

test("the simulator's airbag case control does nothing to a real car, and the real car's airbag list is not touched by it", async () => {
  const { s, pc } = await carRig(false);
  const before = JSON.stringify(pc.car.ecus.get(0x01)!.cfg.dtcs);
  assert.throws(() => s.sim({ srs: "clean" }), /do nothing to a real car/);
  assert.equal(JSON.stringify(pc.car.ecus.get(0x01)!.cfg.dtcs), before);
  s.close();
});

test("the dispatcher: every channel, with the airbag module named in every way, sends only reads to it", async () => {
  const { s, rec, pc } = simRig();
  const d = createProDispatcher(s);
  let seed = 99;
  const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const channels = Object.values(PRO_CHANNELS);
  const val = (): unknown => pick([1, 0x01, "1", "0x01", true, null, undefined, -1, 1.5, NaN, [1], { address: 1 }, { target: 1, frame: "14 FF FF FF" }, { target: 1, frame: "2E F1 90 00" }, { target: 1, frame: "31 01 02 02" }, { kind: "module", address: 1 }, { kind: "car" }, { module: 1, kind: "hide", what: "module" }, "930A60", "14 FF FF FF"]);
  for (let i = 0; i < 1500; i++) {
    const ch = pick(channels);
    const args: Record<string, unknown> = {};
    for (const k of ["target", "address", "module", "frame", "scope", "kind", "what", "code", "did", "rules", "from", "to", "dids", "planId", "reason", "confirm", "understood", "label", "save", "lamp", "srs", "feature", "value", "name", "ack"]) if (r() < 0.3) args[k] = val();
    // A clear that is really asked for: ask for the plan first, then run it with that id.
    const out = await handleProIpc(d, ch, r() < 0.15 ? val() : args);
    assert.ok(out.ok === true || typeof out.error === "string");
  }
  // Assisted jobs and connection changes could change what is on the wire, so look only at what reached the airbag module.
  for (const x of rec.seen.filter((y) => y.target === 0x01)) assert.match(x.hex, /^(19|22|3e|1001|01|02|03|07|09|0a)/i, x.hex);
  assert.equal((pc.car.ecus.get(0x01) as unknown as E).cleared, false);
  assert.equal((pc.car.ecus.get(0x01) as unknown as E).writeCount, 0);
  void SIM_LIGHT_MODULE;
});

test("rules: no way of naming the airbag module gets a rule in, and one that did get in does nothing", () => {
  let seed = 4242;
  const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const moduleLike: unknown[] = [1, 0x01, 1.0, "1", "01", "0x01", true, [1], { valueOf: () => 1 }, 1.0000001, 0.9999999, 257, -255, 0x101, NaN, null, undefined, 1n, "١", " 1", "1 "];
  const rules: Record<string, unknown>[] = [];
  for (let i = 0; i < 4000; i++) {
    const o: Record<string, unknown> = { kind: pick(["hide", "skip", "Hide", "SKIP", "", null]), what: pick(["module", "fault", "did", "Module", "FAULT", "", null]) };
    if (r() < 0.9) o.module = pick(moduleLike);
    if (r() < 0.6) o.code = pick(["930A60", "930a60", " 930A60", "93-0A-60", "930A", "9", "930A60FF", "", "93 0A 60"]);
    if (r() < 0.6) o.did = pick([0xf190, 0xf187, 0, -1, "F190", 0xffff, 0x10000]);
    if (r() < 0.2) o.note = pick(["x", "a\nb", "y".repeat(80)]);
    rules.push(o);
  }
  let accepted = 0;
  for (const raw of rules) {
    const c = checkRule(raw);
    if (!c.ok) continue;
    accepted++;
    const rule = c.rule;
    // Whatever got in, the matchers say nothing about the airbag module.
    assert.equal(hiddenModules([rule]).has(1), false, JSON.stringify(raw));
    assert.equal(skippedModules([rule]).has(1), false, JSON.stringify(raw));
    assert.equal(hidesFault([rule], 1, "930A60"), false, JSON.stringify(raw));
    assert.equal(hidesFault([rule], 1, "930A1C"), false);
    assert.equal(hidesDid([rule], 1, 0xf190), false);
    assert.equal(skipsDid([rule], 1, 0xf190), false);
    assert.equal(skipsDid([rule], 1, 0xf187), false);
    // And a rule that names module 1 was refused: it never got here.
    assert.notEqual((rule as { module?: number }).module, 1, JSON.stringify(raw));
  }
  assert.ok(accepted > 0, "some rules were fine, so the check is not vacuous");
  // The whole list at once, and a list written by hand.
  const forged = rules.filter((x) => x.module === 1 || x.module === 1.0) as never[];
  assert.ok(forged.length > 10);
  assert.equal(hiddenModules(forged).has(1), false);
  assert.equal(skippedModules(forged).has(1), false);
  assert.equal(sanitise(forged).rules.length, 0, "every rule that names the airbag module is dropped from a file");
  assert.equal(checkRules(forged.slice(0, 5)).ok, false);
});

test("the palette: ignore never makes a rule for the airbag module, and nothing else in it acts on the car", () => {
  const facts = { modules: [1, 0x12, 0x40], chosen: 1 };
  for (const line of ["ignore", "ignore 01", "ignore 1", "ignore 0x01", "ignore code 930A60", "ignore code 930a60", "ignore did F190", "ignore did f187", "IGNORE", "ignore  code  930A60"]) {
    for (const c of candidates(line, facts)) {
      if (c.cmd.c === "rule") {
        const r = c.cmd.rule as { module?: number };
        assert.notEqual(r.module, 1, `${line} made a rule for the airbag module`);
        // A rule for "every module" is only a rule for the others: the matchers keep the airbag module out.
        assert.equal(hidesDid([c.cmd.rule], 1, 0xf190), false);
        assert.equal(skipsDid([c.cmd.rule], 1, 0xf190), false);
      } else assert.match(c.why || "none", /airbag|choose|did|hex|none|not understood|nothing/i, `${line}: ${c.text}`);
    }
  }
  assert.match(candidates("ignore 01", facts)[0]!.why, /airbag module/);
  assert.match(candidates("ignore", facts)[0]!.why, /airbag module/);
  assert.match(candidates("ignore code 930A60", facts)[0]!.why, /airbag module/);
  // Every verb that sounds like a change opens a screen of this window and does nothing.
  for (const v of ["clear", "code", "restore", "backup"]) for (const c of candidates(v, facts)) assert.ok(c.cmd.c === "simple" || c.cmd.c === "none", `${v} -> ${c.cmd.c}`);
});

test("the fault table and the tree: a filter never hides an airbag row, and a rule file naming it changes nothing", () => {
  const rows = [0x89, 0x28, 0x09, 0x00, 0x88].map((status, i) => faultView(1, { code: `930A${i}0`, raw: `930A${i}0`.padEnd(6, "0"), status, permanent: false, text: "", textKnown: false, source: "uds" }));
  for (const text of ["", "zzzz", "P0420", "active", "930A60", "!", "  "]) {
    for (const onlyActive of [false, true]) {
      const f = filterFaults(rows, { text, onlyActive });
      assert.equal(f.shown.length, rows.length, `filter "${text}" active=${onlyActive} hid an airbag row`);
      assert.equal(f.hidden, 0);
    }
  }
  const other = rows.map((v) => ({ ...v, safety: false }));
  assert.ok(filterFaults(other, { text: "zzzz", onlyActive: false }).hidden > 0, "the same filter hides rows of an ordinary module, so the check is not vacuous");
});

test("two windows: while another window holds the car, an airbag read is turned away and sends nothing; once free it works", async () => {
  const dir = tmp();
  const t = { ms: Date.now() };
  const alive = new Set<number>([111, 222]);
  const open = (pid: number) => new ProSession(dir, { pid, pidAlive: (p) => alive.has(p), lockNow: () => t.ms, lockTtlMs: 30_000, look: quiet });
  const a = open(111);
  const b = open(222);
  const rec = new Recorder(new SimTransport(b.pc.car));
  (b as unknown as { link: DiagTransport }).link = rec;
  (a as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  await assert.rejects(b.srsRead({ label: "re-check", save: false, lamp: "unknown" }), /Another Pro window/);
  await assert.rejects(b.lookFrame(0x01, "19 02 FF"), /Another Pro window/);
  assert.deepEqual(rec.seen, [], "nothing was asked of the car");
  (a as unknown as { close(): void }).close();
  const ok = await b.srsRead({ label: "re-check", save: false, lamp: "unknown" });
  assert.equal(ok.investigation.answered, true);
  // Two reads at once in one window: the second is turned away, not interleaved.
  const first = b.srsRead({ label: "re-check", save: false, lamp: "unknown" });
  await assert.rejects(b.srsRead({ label: "re-check", save: false, lamp: "unknown" }), /already running/);
  await first;
  b.close();
});

/** Saves a hand-made value into the airbag vault the way a real read is saved, so its hash is right and only its content is wrong. */
async function plant(s: ProSession, payload: unknown, vin: string | null = PRO_CAR_VIN): Promise<string> {
  const m = await s.srsVault.save("srs-snapshot", "planted", vin, payload as never);
  return m.id;
}

test("saved reads: a wrong-shaped one, one of another car, and one from the pretend car are never a before, and a wrong id costs no read", async () => {
  const s = new ProSession(tmp(), { look: quiet });
  await s.sim({ srs: "seat-mat" });
  const mine = await s.srsRead({ label: "before repair", save: true, lamp: "on" });
  const good = (await s.srsVault.load(mine.saved!.id)).payload as SrsSnapshot;
  const odd = await plant(s, { ...good, investigation: { ...good.investigation, codes: [{ raw: "93" }] } });
  const other = await plant(s, good, "WBA0000000OTHERCAR");
  const noCar = await plant(s, good, null);
  // A read that says it came from a real car, filed under this car's number: refused as a before on the pretend car.
  const real = await plant(s, { ...good, investigation: { ...good.investigation, simulated: false } });
  const h = await s.srsHistory();
  const byId = new Map(h.map((x) => [x.id, x]));
  assert.equal(byId.get(mine.saved!.id)?.ok, true);
  assert.equal(byId.get(odd)?.ok, false, "a wrong-shaped file is listed, not hidden");
  assert.match(byId.get(odd)?.problem ?? "", /not a readable airbag record/);
  for (const id of [other, noCar, real]) assert.equal(byId.get(id)?.ok ?? false, false, "another car's or another kind of link's read is not this car's history");
  for (const id of [odd, other, noCar, real]) await assert.rejects(s.srsRead({ label: "after repair", save: false, lamp: "unknown", compareTo: id }), /not for this car/, id);
  // The right one works, and a wrong id sent nothing to the car and saved nothing.
  const rec = new Recorder(new SimTransport(s.pc.car));
  (s as unknown as { link: DiagTransport }).link = rec;
  const before = (await s.srsVault.list()).length;
  await assert.rejects(s.srsRead({ label: "after repair", save: true, lamp: "unknown", compareTo: "0b9d0a43-1e4f-4f24-9f0a-1b2f3c4d5e6f" }), /not for this car/);
  assert.deepEqual(rec.seen, []);
  assert.equal((await s.srsVault.list()).length, before);
  const fine = await s.srsRead({ label: "after repair", save: false, lamp: "unknown", compareTo: mine.saved!.id });
  assert.equal(fine.diff!.verdict, "same");
});

test("saved reads: a read from a real car with no car number never stands in as the before for the pretend car or for another real car", async () => {
  const c = await carRig(false);
  const first = await c.s.srsRead({ label: "before repair", save: true, lamp: "unknown" });
  assert.ok(first.saved, first.saveError);
  const sim = new ProSession(tmp(), { look: quiet });
  // The pretend car has its own folder and its own number: it cannot see the real car's reads at all.
  assert.deepEqual(await sim.srsHistory(), []);
  const planted = await plant(c.s, { schema: 1, kind: "srs-snapshot", label: "before repair", takenAt: "2026-12-24T10:00:00.000Z", adapter: "sim", investigation: investigateSrs({ read: { answered: true, rows: [], rawHex: "", identity: [], others: [] }, simulated: true }) }, null);
  await assert.rejects(c.s.srsRead({ label: "after repair", save: false, lamp: "unknown", compareTo: planted }), /not for this car/);
  c.s.close();
});

test("a rules file written by hand cannot stop the airbag module being read, scanned, shown in the tree or counted", async () => {
  const dir = tmp();
  const s = new ProSession(dir, { look: quiet });
  await s.sim({ srs: "crash-flag" });
  const plain = await s.srsRead({ label: "re-check", save: false, lamp: "unknown" });
  writeFileSync(join(dir, `rules-${PRO_CAR_VIN}.json`), JSON.stringify([{ kind: "skip", what: "module", module: 1 }, { kind: "hide", what: "module", module: 1 }, { kind: "skip", what: "did", did: 0xf187 }, { kind: "hide", what: "fault", module: 1, code: "93F060" }]));
  const read = await s.srsRead({ label: "re-check", save: false, lamp: "unknown" });
  assert.equal(read.investigation.codes.length, 3);
  assert.deepEqual(read.investigation.identity, plain.investigation.identity, "the identity blocks are read the same with a rule that names one of them");
  assert.equal(read.investigation.others.length, plain.investigation.others.length, "every other module is still read for context");
  assert.equal((await s.faults(1)).faults.length, 3);
  const v = await s.vehicle();
  assert.equal(v.modules.find((m) => m.address === 1)?.faultCount, 3);
});
