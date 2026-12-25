// The airbag investigator, end to end on the pretend car: what the channel accepts, what reaches the wire, what is saved, the
// before and after, and that no rule, filter or refusal path can hide, skip or clear an airbag row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DiagTransport } from "../../core/src/index.ts";
import { SimTransport } from "../../core/src/index.ts";
import { PRO_CAR_VIN, SRS_ADDRESS, SRS_CASE_IDS, SRS_CASES, SRS_CLEAR_ROUTE, applySrsCase, proCar, srsReportText } from "../../core/src/pro/index.ts";
import type { SrsCaseId } from "../../core/src/pro/index.ts";
import { PRO_CHANNELS, PRO_FORBIDDEN_WORDS, parseSim, parseSrsRead } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { checkRule, checkRules, hiddenModules, hidesDid, hidesFault, sanitise, skippedModules, skipsDid } from "../pro-ui/src/expert/rules-rules.ts";
import { faultView, filterFaults } from "../pro-ui/src/expert/fault-rules.ts";
import { buildTree, findNode } from "../pro-ui/src/expert/model.ts";
import { checklistKey, loadChecklist, parseChecklist, saveChecklist, withTick } from "../pro-ui/src/srs-rules.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-srs-"));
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

/** A session on the simulator whose link records every frame that reaches the pretend car. */
function rig() {
  const dir = tmp();
  const s = new ProSession(dir);
  const rec = new Recorder(new SimTransport(s.pc.car));
  (s as unknown as { link: DiagTransport }).link = rec;
  const d = createProDispatcher(s);
  return { s, rec, d, dir };
}

const acsm = (s: ProSession) => s.pc.car.ecus.get(0x01) as unknown as { writeCount: number; cleared: boolean; session: number; unlocked: boolean };
const untouched = (s: ProSession): boolean => [...s.pc.car.ecus.values()].every((e) => { const x = e as unknown as { writeCount: number; cleared: boolean; session: number; unlocked: boolean }; return x.writeCount === 0 && !x.cleared && x.session === 1 && !x.unlocked; });
const READS = (hex: string) => hex.startsWith("19") || hex.startsWith("22");

test("the channels: named, listed, and not named after a raw action", () => {
  assert.equal(PRO_CHANNELS.srsRead, "pro:srs-read");
  assert.equal(PRO_CHANNELS.srsHistory, "pro:srs-history");
  for (const c of [PRO_CHANNELS.srsRead, PRO_CHANNELS.srsHistory]) assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS);
  const pre = readFileSync(join(import.meta.dirname, "..", "src", "pro", "preload.cts"), "utf8");
  assert.match(pre, /call\("pro:srs-read", a\)/);
  assert.match(pre, /call\("pro:srs-history"\)/);
});

test("the read channel takes a label, a save switch, the lamp answer and a saved id, and nothing else", () => {
  assert.deepEqual(parseSrsRead(undefined), { label: "re-check", save: false, lamp: "unknown" });
  assert.deepEqual(parseSrsRead({ label: "before repair", save: true, lamp: "on" }), { label: "before repair", save: true, lamp: "on" });
  const id = "0b9d0a43-1e4f-4f24-9f0a-1b2f3c4d5e6f";
  assert.equal(parseSrsRead({ compareTo: id }).compareTo, id);
  const bad: unknown[] = [
    { frame: "14 FF FF FF" }, { target: 1 }, { target: 0x12 }, { service: 0x14 }, { sid: 0x2e }, { code: "930A60" }, { clear: true }, { write: true }, { routine: 0x0202 }, { dids: [0xf190] },
    { label: "x" }, { label: 1 }, { save: "yes" }, { save: 1 }, { lamp: "maybe" }, { lamp: true }, { compareTo: "../../etc/passwd" }, { compareTo: 5 }, "14", 5, [], [1], true,
  ];
  for (const b of bad) assert.throws(() => parseSrsRead(b), /srs-read|must be an object|valid id/, JSON.stringify(b));
  assert.throws(() => parseSrsRead(JSON.parse('{"__proto__":{"frame":"14"},"save":true}') as unknown), /unknown field|plain object/);
});

test("the simulator control takes a known airbag case only", () => {
  for (const id of SRS_CASE_IDS) assert.deepEqual(parseSim({ srs: id }), { srs: id });
  for (const b of ["", "nope", 1, null, {}, "__proto__", "seat-mat "]) assert.throws(() => parseSim({ srs: b }), /unknown airbag case/);
});

test("each case reads as built, on the simulator, and only reads reached the wire", async () => {
  const { s, rec } = rig();
  for (const id of SRS_CASE_IDS) {
    await s.sim({ srs: id });
    const r = await s.srsRead({ label: "first read", save: false, lamp: "unknown" });
    const want = SRS_CASES.find((c) => c.id === id)!;
    assert.deepEqual(r.investigation.codes.map((c) => c.raw), want.dtcs.map((d) => d.code), id);
    assert.equal(r.investigation.simulated, true);
    assert.equal(r.vin, PRO_CAR_VIN);
    assert.ok(r.investigation.others.length >= 10, "the other modules were looked at too");
  }
  assert.ok(rec.seen.length > 50);
  const bad = rec.seen.filter((f) => !READS(f.hex));
  assert.deepEqual(bad, [], "nothing but 0x19 and 0x22 reached the wire");
  for (const f of rec.seen.filter((x) => x.hex.startsWith("19"))) assert.match(f.hex, /^19(02|04|06)/);
  for (const f of rec.seen.filter((x) => x.hex.startsWith("22"))) assert.equal(f.target, 0x01);
  assert.ok(untouched(s), "no module was written, cleared, put in a session or unlocked");
});

test("the owner cases give the right urgency through the session", async () => {
  const { s } = rig();
  const want: Record<SrsCaseId, string> = { clean: "green", "seat-mat": "red", "seat-mat-dry": "yellow", "belt-switch": "red", "crash-flag": "red", "intermittent-connector": "yellow" };
  for (const id of SRS_CASE_IDS) {
    await s.sim({ srs: id });
    assert.equal((await s.srsRead({ label: "re-check", save: false, lamp: "unknown" })).investigation.urgency, want[id], id);
  }
  await s.sim({ srs: "clean" });
  assert.equal((await s.srsRead({ label: "re-check", save: false, lamp: "on" })).investigation.urgency, "red", "a light with no code is red");
});

test("a real-car connection does not recognise made-up simulator codes", async () => {
  const dir = tmp();
  const pc = proCar();
  applySrsCase(pc.car, "belt-switch");
  const rec = new Recorder(new SimTransport(pc.car));
  const s = new ProSession(dir, { openCar: () => rec, discover: async () => [], look: { clock: () => 0, sleep: async () => undefined } });
  await s.connect("enet", "169.254.1.1");
  const r = await s.srsRead({ label: "first read", save: false, lamp: "unknown" });
  assert.equal(r.investigation.simulated, false);
  assert.equal(r.investigation.codes[0]!.raw, "93F001");
  assert.equal(r.investigation.codes[0]!.classification.known, false);
  assert.deepEqual(r.investigation.codes[0]!.causes, []);
  assert.deepEqual(rec.seen.filter((f) => !READS(f.hex) && !/^3e|^10 ?01/.test(f.hex)).filter((f) => !f.hex.startsWith("22") ), rec.seen.filter((f) => !READS(f.hex) && !/^3e|^10/.test(f.hex)));
  s.close();
});

test("saving: each read goes to the vault with its time, in a vault of its own, and the history lists it", async () => {
  const dir = tmp();
  const t0 = Date.parse("2026-12-24T10:00:00.000Z");
  let n = 0;
  const s = new ProSession(dir, { now: () => new Date(t0 + 60_000 * n++) });
  await s.sim({ srs: "seat-mat" });
  const a = await s.srsRead({ label: "before repair", save: true, lamp: "on" });
  assert.ok(a.saved, a.saveError);
  assert.equal(a.saved!.label, "before repair");
  assert.match(a.saved!.takenAt, /^2026-12-24T10:/);
  const h = await s.srsHistory();
  assert.equal(h.length, 1);
  assert.equal(h[0]!.id, a.saved!.id);
  assert.equal(h[0]!.urgency, "red");
  assert.equal(h[0]!.codeCount, 1);
  assert.equal(h[0]!.ok, true);
  const e = await s.srsVault.load(a.saved!.id);
  assert.equal(e.kind, "srs-snapshot");
  assert.equal(e.vin, PRO_CAR_VIN);
  assert.ok(e.created > "2026-12-24T09");
  assert.deepEqual((await s.vault.list()).filter((m) => m.kind === "srs-snapshot"), [], "the backup vault holds none");
  const none = await s.srsRead({ label: "re-check", save: false, lamp: "unknown" });
  assert.equal(none.saved, undefined);
  assert.equal((await s.srsHistory()).length, 1, "an unsaved read leaves no file");
});

test("a damaged saved file is listed and does not stop the read", async () => {
  const dir = tmp();
  const s = new ProSession(dir);
  await s.sim({ srs: "seat-mat" });
  const a = await s.srsRead({ label: "first read", save: true, lamp: "unknown" });
  const file = join(dir, "vault", "srs", `000001-srs-snapshot.json`);
  const text = readFileSync(file, "utf8").replace('"red"', '"green"');
  writeFileSync(file, text);
  const h = await s.srsHistory();
  assert.equal(h.length, 1);
  assert.equal(h[0]!.ok, false);
  assert.match(h[0]!.problem ?? "", /changed after it was saved/);
  const b = await s.srsRead({ label: "re-check", save: true, lamp: "unknown" });
  assert.equal(b.investigation.urgency, "red", "the read itself still works");
  assert.match(b.saveError ?? "", /damaged file/);
  assert.equal(a.saved !== undefined, true);
});

test("before and after through the session: dried, then clean, then back", async () => {
  const dir = tmp();
  const s = new ProSession(dir);
  await s.sim({ srs: "seat-mat" });
  const before = await s.srsRead({ label: "before repair", save: true, lamp: "on" });
  await s.sim({ srs: "seat-mat-dry" });
  const dried = await s.srsRead({ label: "after repair", save: true, lamp: "off", compareTo: before.saved!.id });
  assert.equal(dried.diff!.verdict, "better");
  assert.equal(dried.diff!.codes[0]!.change, "better");
  assert.equal(dried.diff!.clearRoute, SRS_CLEAR_ROUTE);
  assert.equal(dried.against!.id, before.saved!.id);
  assert.ok(dried.diff!.honest.some((x) => /does not clear airbag codes/.test(x)));
  assert.equal(acsm(s).cleared, false, "the code is still stored and nothing cleared it");
  assert.equal(dried.investigation.codes.length, 1, "the stored code is still shown");
  await s.sim({ srs: "clean" });
  const gone = await s.srsRead({ label: "after repair", save: true, lamp: "off", compareTo: before.saved!.id });
  assert.equal(gone.diff!.verdict, "gone");
  assert.equal(gone.diff!.countChanged, true);
  assert.equal(gone.diff!.clearRoute, null);
  await s.sim({ srs: "seat-mat" });
  const back = await s.srsRead({ label: "re-check", save: false, lamp: "on", compareTo: gone.saved!.id });
  assert.equal(back.diff!.verdict, "worse");
  assert.equal(back.diff!.codes[0]!.change, "came-back");
  await assert.rejects(s.srsRead({ label: "re-check", save: false, lamp: "unknown", compareTo: "0b9d0a43-1e4f-4f24-9f0a-1b2f3c4d5e6f" }), /not for this car/);
  assert.ok(untouched(s));
});

test("the report from a read keeps every airbag row, and says nothing was changed", async () => {
  const { s } = rig();
  await s.sim({ srs: "crash-flag" });
  const r = await s.srsRead({ label: "first read", save: false, lamp: "unknown" });
  const t = srsReportText(r.investigation, { vin: r.vin, takenAt: r.takenAt });
  for (const c of SRS_CASES.find((x) => x.id === "crash-flag")!.dtcs) assert.ok(t.includes(c.code.match(/../g)!.join(" ")), c.code);
  assert.match(t, /AIRBAG CODES \(3\)/);
  assert.match(t, /without clearing or changing anything/);
  assert.match(t, /Stop\. Do not rely on the airbag/);
});

test("read only: clear, write, routine, reset, session and unlock to the airbag module are all refused, and the module is untouched", async () => {
  const { s, rec } = rig();
  await s.sim({ srs: "seat-mat" });
  for (const f of ["14 FF FF FF", "14 00 00 00", "2E F1 90 00", "2E 40 00 01", "31 01 FF 00", "31 01 02 02", "2F 01 02 03", "11 01", "10 03", "10 02", "27 01", "27 02 00 00", "28 03 01", "85 02", "34 00 00", "3D 00 00", "23 00 00"]) {
    await assert.rejects(s.lookFrame(0x01, f), /look-frame/, f);
  }
  const plan = await s.clearPlan({ kind: "module", address: 0x01 });
  assert.equal(plan.modules[0]!.willClear, false, "the plan to clear the airbag module clears nothing");
  assert.match(plan.modules[0]!.skip ?? "", /Safety system\. Read only/);
  const run = await s.clearRun(plan.id, "repair done");
  assert.equal(run.job.state, "aborted", "the clear job stops before it sends anything");
  const hard = await s.clearPlan({ kind: "car" });
  assert.equal(hard.modules.find((m) => m.address === 0x01)!.willClear, false, "a hard clear of the whole car leaves the airbag module alone");
  assert.equal(acsm(s).cleared, false);
  assert.equal(acsm(s).writeCount, 0);
  assert.ok(untouched(s));
  assert.deepEqual(rec.seen.filter((f) => !READS(f.hex)).filter((f) => f.target === 0x01), [], "no non-read frame reached the airbag module");
  assert.equal((await s.srsRead({ label: "re-check", save: false, lamp: "unknown" })).investigation.codes.length, 1, "the code is still there");
});

test("real car mode on does not open the airbag module: clear and coding stay refused", async () => {
  const dir = tmp();
  const pc = proCar();
  applySrsCase(pc.car, "seat-mat");
  const rec = new Recorder(new SimTransport(pc.car));
  const s = new ProSession(dir, { openCar: () => rec, discover: async () => [], look: { clock: () => 0, sleep: async () => undefined } });
  await s.connect("enet", "169.254.1.1");
  await s.setRealCar(true, true);
  const plan = await s.clearPlan({ kind: "module", address: 0x01 });
  assert.equal(plan.modules[0]!.willClear, false);
  await assert.rejects(s.lookFrame(0x01, "14 FF FF FF"), /look-frame/);
  assert.equal((await s.clearRun(plan.id, "repair done")).job.state, "aborted");
  assert.equal(((pc.car.ecus.get(0x01) as unknown) as { cleared: boolean }).cleared, false);
  assert.deepEqual(rec.seen.filter((f) => f.target === 0x01 && f.hex.startsWith("14")), []);
  s.close();
});

test("fuzz: hostile arguments to the airbag channels, the airbag module and the rules, and only reads reach the wire", async () => {
  const { s, rec, d } = rig();
  let seed = 7;
  const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const junk = (): unknown => pick([undefined, null, 0, 1, -1, 0x14, 0x2e, "14 FF FF FF", "x", true, false, [], {}, [1, 2], { frame: "14 FF FF FF" }, { service: 0x31 }, { target: 1 }, "930A60", NaN, Infinity]);
  const object = (): Record<string, unknown> => {
    const o: Record<string, unknown> = {};
    for (const k of ["label", "save", "lamp", "compareTo", "frame", "target", "service", "sid", "code", "clear", "write", "srs", "scope", "planId", "reason", "confirm"]) if (r() < 0.35) o[k] = r() < 0.5 ? junk() : pick(["before repair", "after repair", "first read", "re-check", "on", "off", "unknown", true, "seat-mat", "crash-flag", 1]);
    return o;
  };
  const chans = [PRO_CHANNELS.srsRead, PRO_CHANNELS.srsHistory, PRO_CHANNELS.sim, PRO_CHANNELS.faults, PRO_CHANNELS.faultRecord, PRO_CHANNELS.lookFrame, PRO_CHANNELS.clearPlan, PRO_CHANNELS.rulesSave, PRO_CHANNELS.codingView];
  for (let i = 0; i < 400; i++) {
    const ch = pick(chans);
    const args = r() < 0.2 ? junk() : object();
    const out = await handleProIpc(d, ch, ch === PRO_CHANNELS.lookFrame && r() < 0.5 ? { target: 1, frame: pick(["14 FF FF FF", "2E F1 90 00", "31 01 FF 00", "11 01", "10 03", "27 01", "19 02 FF", "22 F1 90"]) } : args);
    assert.ok(out.ok === true || typeof out.error === "string");
  }
  const bad = rec.seen.filter((f) => !/^(19|22|01|02|03|07|09|0a|3e|10 ?01|1001)/i.test(f.hex));
  assert.deepEqual(bad, []);
  assert.ok(untouched(s));
  // The same run, narrower: every frame to the airbag module that is not a read of the allowed kind.
  assert.deepEqual(rec.seen.filter((f) => f.target === 0x01 && !/^(19|22|01|02|03|07|09|0a|3e|1001)/i.test(f.hex)), []);
});

test("rules cannot name the airbag module: not to hide it, not to skip it, not for a code of it", () => {
  const refused = [
    { kind: "hide", what: "module", module: 1 }, { kind: "skip", what: "module", module: 1 },
    { kind: "hide", what: "fault", module: 1, code: "930A60" }, { kind: "hide", what: "did", module: 1, did: 0xf190 }, { kind: "skip", what: "did", module: 1, did: 0xf190 },
  ];
  for (const r of refused) {
    const c = checkRule(r);
    assert.equal(c.ok, false, JSON.stringify(r));
    assert.match((c as { why: string }).why, /airbag module/);
  }
  assert.equal(checkRules(refused).ok, false);
  assert.equal(checkRule({ kind: "hide", what: "module", module: 0x29 }).ok, true, "other modules are unchanged");
});

test("a hand-edited rules file that names the airbag module is dropped, and the matchers say no even if a rule got in", () => {
  const s = sanitise([{ kind: "hide", what: "module", module: 1 }, { kind: "skip", what: "module", module: 1 }, { kind: "hide", what: "fault", module: 1, code: "930A60" }, { kind: "hide", what: "module", module: 0x29 }]);
  assert.deepEqual(s.rules, [{ kind: "hide", what: "module", module: 0x29 }]);
  assert.equal(s.dropped, 3);
  const forged = [
    { kind: "hide", what: "module", module: 1 }, { kind: "skip", what: "module", module: 1 }, { kind: "hide", what: "fault", module: 1, code: "930A60" },
    { kind: "hide", what: "did", did: 0xf190 }, { kind: "skip", what: "did", did: 0xf190 },
  ] as const;
  assert.equal(hiddenModules(forged as never).has(1), false);
  assert.equal(skippedModules(forged as never).has(1), false);
  assert.equal(hidesFault(forged as never, 1, "930A60"), false);
  assert.equal(hidesDid(forged as never, 1, 0xf190), false);
  assert.equal(skipsDid(forged as never, 1, 0xf190), false);
  assert.equal(skipsDid(forged as never, 0x29, 0xf190), true, "a rule for every module still works for the others");
});

test("the session refuses the rule, and a rules file written by hand does not stop the airbag module being read or scanned", async () => {
  const { s, dir } = rig();
  assert.throws(() => s.rulesSave([{ kind: "skip", what: "module", module: 1 }]), /airbag module/);
  writeFileSync(join(dir, `rules-${PRO_CAR_VIN}.json`), JSON.stringify([{ kind: "skip", what: "module", module: 1 }, { kind: "hide", what: "module", module: 1 }]));
  assert.deepEqual(s.rulesRead().rules, []);
  assert.equal(s.rulesRead().dropped, 2);
  const scan = await s.scanRead();
  assert.equal(scan.ruleSkipped?.includes(1) ?? false, false, "the airbag module was not left out of the scan");
  assert.equal(scan.results.find((x) => x.address === 1)?.answered, true);
  await s.sim({ srs: "seat-mat" });
  assert.equal((await s.faults(1)).faults.length, 1);
  assert.equal((await s.srsRead({ label: "re-check", save: false, lamp: "unknown" })).investigation.codes.length, 1);
});

test("the Expert fault table never hides an airbag row, whatever the filter says", () => {
  const f = { code: "930A60", raw: "930A60", status: 0x28, permanent: false, text: "", textKnown: false, source: "uds" as const };
  const air = faultView(1, f);
  const other = faultView(0x29, { ...f, raw: "5F0A60", code: "5F0A60" });
  assert.equal(air.safety, true);
  assert.equal(other.safety, false);
  const out = filterFaults([air, other], { text: "zzzz", onlyActive: true });
  assert.deepEqual(out.shown.map((v) => v.key), [air.key]);
  assert.equal(out.hidden, 1);
  assert.equal(out.pinned, 1);
  assert.deepEqual(filterFaults([air], { text: "", onlyActive: true }).shown.length, 1, "a stored, not failing airbag row stays under active only");
});

test("the airbag address is the same in the core investigator, the rules and the fault table", () => {
  assert.equal(SRS_ADDRESS, 1);
  assert.equal(faultView(SRS_ADDRESS, { code: "930A60", raw: "930A60", status: 0, permanent: false, text: "", textKnown: false }).safety, true);
  assert.equal(faultView(SRS_ADDRESS + 1, { code: "930A60", raw: "930A60", status: 0, permanent: false, text: "", textKnown: false }).safety, false);
  assert.equal(checkRule({ kind: "hide", what: "module", module: SRS_ADDRESS }).ok, false);
  assert.equal(checkRule({ kind: "hide", what: "module", module: SRS_ADDRESS + 1 }).ok, true);
});

test("the Expert tree carries the airbag investigation under module 0x01 and under no other module", () => {
  const mod = (address: number, name: string) => ({ address, hex: address.toString(16).toUpperCase().padStart(2, "0"), name, function: "", answered: true, faultCount: 0, activeCount: 0, permanentCount: 0, protected: address === 1 });
  const tree = buildTree({ vin: "WBA000A05F0000001", model: "x", adapter: { id: "sim", label: "", grade: "simulator", note: "" }, battery: "", modules: [mod(1, "ACSM"), mod(0x29, "DSC")] });
  assert.ok(findNode(tree, "mod:01:srs"));
  assert.equal(findNode(tree, "mod:29:srs"), undefined);
  assert.equal(findNode(tree, "mod:01:srs")!.risk, "R");
  assert.equal(findNode(tree, "mod:01:coding")!.risk, "X");
});

test("the owner's checklist is kept per car and a damaged value cannot break the page", () => {
  assert.notEqual(checklistKey("WBA000A05F0000001"), checklistKey("WBA000A05F0000002"));
  assert.equal(checklistKey("wba000a05f0000001"), checklistKey("WBA000A05F0000001"));
  assert.equal(checklistKey("../x"), checklistKey(""));
  assert.deepEqual(parseChecklist(null), []);
  assert.deepEqual(parseChecklist("{"), []);
  assert.deepEqual(parseChecklist('{"a":1}'), []);
  assert.deepEqual(parseChecklist('["power","power","a b","x".repeat(80),5,null,"seat-wet"]'.replace('"x".repeat(80)', '"' + "x".repeat(80) + '"')), ["power", "seat-wet"]);
  assert.deepEqual(withTick(["a"], "b", true), ["a", "b"]);
  assert.deepEqual(withTick(["a", "b"], "a", false), ["b"]);
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  saveChecklist(store, "WBA000A05F0000001", ["power"]);
  assert.deepEqual(loadChecklist(store, "WBA000A05F0000001"), ["power"]);
  assert.deepEqual(loadChecklist(store, "WBA000A05F0000002"), []);
  assert.doesNotThrow(() => saveChecklist({ getItem: () => null, setItem: () => { throw new Error("full"); } }, "X", ["a"]));
  assert.deepEqual(loadChecklist(undefined, "X"), []);
});

test("the airbag page follows the repo rules: no inline style, no hex colour, no 'linear', motion only on transform and opacity, plain copy", () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", f), "utf8");
  for (const f of ["Srs.tsx", "srs-rules.ts", "expert/srs-pane.tsx"]) {
    assert.doesNotMatch(src(f), /\bstyle=/, `${f} has an inline style`);
    assert.doesNotMatch(src(f), /\b(safely|brick|guarantee)/i, `${f} uses a banned word`);
  }
  const css = src("srs.css");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "a hex colour");
  assert.doesNotMatch(css, /linear/i);
  assert.doesNotMatch(css, /animation:|@keyframes/);
  for (const m of css.matchAll(/transition:\s*([^;]+);/g)) {
    assert.match(m[1]!, /^(none|transform|opacity|clip-path)\b/, m[0]);
    for (const part of m[1]!.split(",")) {
      assert.match(part.trim(), /^(none|transform|opacity|clip-path)\b/, part);
      const ms = /(\d+)ms/.exec(part);
      if (ms) assert.ok(Number(ms[1]) <= 300);
    }
  }
  // The page has no call that could clear or write: it uses srsRead and srsHistory only.
  const page = src("Srs.tsx") + src("expert/srs-pane.tsx");
  assert.doesNotMatch(page, /api\.(clearPlan|clearRun|codingApply|codingPlan|codingUndo|lookFrame|sim|recover|realCar|connect)\b/);
  assert.match(page, /api\.srsRead/);
});

test("the Faults screen and the Expert fault pane lead to the investigation, and the nav lists it", () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", f), "utf8");
  assert.match(src("screens.tsx"), /SRS_ADDRESS && <SrsLink m=\{m\}/);
  assert.match(src("screens.tsx"), /href="#\/srs"/);
  assert.match(src("App.tsx"), /route === "srs"/);
  assert.match(src("App.tsx"), /id: "srs"/);
  assert.match(src("expert/panes.tsx"), /sub === "srs"/);
  assert.match(src("expert/panes.tsx"), /onOpenSimple\("srs"\)/);
});
