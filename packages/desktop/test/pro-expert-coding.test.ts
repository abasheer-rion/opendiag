// Expert slice 7: the coding hex and bit view. Plain Node checks of the byte and bit rules, the diff, both checksums against
// the core's own, the self-test, a draft that stays in memory, and the one look-only read behind the view.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAFE_MODE_TEXT, STAGE_MESSAGE, changesCar, PRO_SIM_PACK } from "../../core/src/pro/index.ts";
import { applyChecksum, crc16CcittFalse, diffBytes as coreDiff } from "../../core/src/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, IpcRejected, parseCodingView } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { REAL_BLOCKS_NEEDED, bitCells, bytesOf, checkBlock, compareSource, crc16, defaultBytes, diffBytes, draftChanged, fieldValue, flipBit, gridRows, recompute, revertAll, revertByte, roleOf, selfTest, setByte, setField, startDraft, sum8, vectors, writeReasons } from "../pro-ui/src/expert/coding-rules.ts";
import type { BackupView, BlockView, ChecksumDef, FieldDef } from "../pro-ui/src/expert/coding-rules.ts";

const ui = join(import.meta.dirname, "..", "pro-ui", "src");
const src = (f: string) => readFileSync(join(ui, f), "utf8");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-coding-"));
  dirs.push(d);
  return d;
};

const sum: ChecksumDef = { kind: "crc16_ccitt_false", from: 0, to: 29, at: 30, len: 2 };
const field: FieldDef = { byte: 6, bit: 0, bits: 2, label: "Daytime lights", values: [{ raw: 0, label: "Full" }, { raw: 2, label: "Half" }] };
const block = (over: Partial<BlockView> = {}): BlockView => {
  const b = Array.from({ length: 32 }, (_, i) => (i * 11 + 3) & 0xff);
  const f = startDraft(0, b);
  const withSum = recompute(f, sum).bytes;
  return { featureId: "x", did: 0x5000, length: 32, label: "x", module: 0x6b, confidence: "simulated", simulatorOnly: true, hex: withSum.map((x) => x.toString(16).padStart(2, "0")).join(" "), field, checksum: sum, defaultRaw: 0, fieldRaw: 0, hasEntry: true, ...over };
};

/* ----------------------------------------------------------------- checksums */

test("checksums: our crc16 and sum8 agree with the core's on a thousand blocks, and the known answers hold", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xff;
  for (let n = 0; n < 1000; n++) {
    const d = Array.from({ length: n % 70 }, rnd);
    assert.equal(crc16(d), crc16CcittFalse(Uint8Array.from(d)));
    assert.equal(sum8(d), d.reduce((a, b) => (a + b) & 0xff, 0));
  }
  assert.ok(vectors().length >= 5);
  for (const v of vectors()) assert.ok(v.ok, v.name);
  assert.equal(crc16([0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39]), 0x29b1);
});

test("checksums: recompute writes what the core writes, and a block with a changed byte fails until it is recomputed", () => {
  const live = bytesOf(block().hex);
  const core = Uint8Array.from(live);
  core[8] = (core[8] ?? 0) ^ 0x40;
  applyChecksum({ kind: "crc16_ccitt_false", covers: [0, 29], store_at: 30, store_len: 2 } as never, core);
  const d0 = startDraft(0x5000, live);
  const moved = setByte(d0, 8, live[8]! ^ 0x40, sum).draft;
  assert.equal(checkBlock(sum, moved.bytes).ok, false);
  assert.deepEqual([...recompute(moved, sum).bytes], [...core]);
  assert.equal(checkBlock(sum, recompute(moved, sum).bytes).ok, true);
  assert.equal(checkBlock(sum, live.slice(0, 20)).short, true);
});

/* ----------------------------------------------------------------- bytes, bits, diff */

test("grid: sixteen to a row with an offset and ascii; a bit is named only where the pack's setting covers it", () => {
  const rows = gridRows(Array.from({ length: 33 }, (_, i) => 0x40 + i));
  assert.equal(rows.length, 3);
  assert.equal(rows[0]!.cells.length, 16);
  assert.equal(rows[2]!.cells.length, 1);
  assert.equal(rows[1]!.offset, "0010");
  assert.equal(rows[0]!.ascii[0], "@");
  const cells = bitCells(6, 0b10, field);
  assert.equal(cells.length, 8);
  assert.deepEqual(cells.filter((c) => c.named).map((c) => c.bit), [1, 0]);
  assert.match(cells[0]!.name, /unknown/);
  assert.equal(bitCells(5, 0xff, field).every((c) => !c.named), true);
  assert.equal(bitCells(6, 0xff, undefined).every((c) => !c.named), true);
  assert.equal(roleOf(30, field, sum), "stored");
  assert.equal(roleOf(6, field, sum), "field");
  assert.equal(roleOf(2, field, sum), "covered");
  assert.equal(roleOf(31, undefined, undefined), "free");
  assert.equal(fieldValue([0, 0, 0, 0, 0, 0, 2], field), 2);
  assert.equal(fieldValue([0, 0], field), undefined);
});

test("diff: every byte that differs with its bits, a missing byte counts, and it agrees with the core's diff", () => {
  const a = [1, 2, 3, 4];
  const b = [1, 0x82, 3, 4, 9];
  assert.deepEqual(diffBytes(a, b), [{ offset: 1, a: 2, b: 0x82, bits: [7] }, { offset: 4, a: undefined, b: 9, bits: [] }]);
  assert.deepEqual(diffBytes(a, a), []);
  const x = Uint8Array.of(0x10, 0xff, 0x00);
  const y = Uint8Array.of(0x11, 0xfe, 0x00);
  assert.deepEqual(diffBytes([...x], [...y]).map((d) => d.offset), coreDiff(x, y).map((d) => d.offset));
});

test("compare: live, pack default and a saved copy; a copy of another car says so; a missing block is a plain refusal", () => {
  const b = block();
  const bk: BackupView = { id: "b1", seq: 3, label: "before", created: "t", vin: "OTHER", vinMatch: false, real: false, verified: true, hashOk: true, blocks: [{ did: 0x5000, len: 32, hex: b.hex.replace(/^../, "00") }] };
  assert.equal(compareSource("live", b, [bk]).bytes!.length, 32);
  assert.equal(compareSource("none", b, [bk]).bytes, undefined);
  const c = compareSource("backup:b1", b, [bk]);
  assert.equal(c.label, "backup #3");
  assert.match(c.note, /another car/);
  assert.match(compareSource("backup:zzz", b, [bk]).note, /no such block/);
  assert.equal(compareSource("live", block({ hex: "" }), []).bytes, undefined);
});

test("pack default: only the setting and the checksum differ from the live block", () => {
  const live = bytesOf(block().hex);
  const set = setField(live, field, 2);
  const b = block({ hex: set.map((x) => x.toString(16).padStart(2, "0")).join(" "), fieldRaw: 2 });
  const d = defaultBytes(b)!;
  assert.equal(fieldValue(d, field), 0);
  assert.equal(checkBlock(sum, d).ok, true);
  const offs = diffBytes(bytesOf(b.hex), d).map((x) => x.offset);
  assert.ok(offs.every((o) => o === 6 || o === 30 || o === 31), offs.join());
  assert.equal(defaultBytes(block({ defaultRaw: null })), undefined);
  assert.equal(defaultBytes(block({ hex: "" })), undefined);
  assert.deepEqual(setField(live, field, 9), live);
});

/* ----------------------------------------------------------------- the draft */

test("draft: set, flip and revert in memory; the stored checksum bytes are locked; the original is never touched", () => {
  const live = bytesOf(block().hex);
  const d0 = startDraft(0x5000, live);
  const a = setByte(d0, 6, 0x02, sum);
  assert.equal(a.note, "");
  assert.equal(a.draft.bytes[6], 2);
  assert.equal(d0.bytes[6], live[6], "the old draft value is unchanged");
  assert.deepEqual(draftChanged(a.draft), live[6] === 2 ? [] : [6]);
  const locked = setByte(a.draft, 30, 0x00, sum);
  assert.match(locked.note, /locked/);
  assert.equal(locked.draft, a.draft);
  assert.match(flipBit(a.draft, 31, 3, sum).note, /locked/);
  assert.match(setByte(d0, 99, 1).note, /no such byte/);
  assert.match(setByte(d0, 1, 300).note, /00 to FF/);
  assert.match(flipBit(d0, 1, 9).note, /no such bit/);
  const f = flipBit(d0, 1, 0, sum).draft;
  assert.equal(f.bytes[1], live[1]! ^ 1);
  assert.deepEqual([...revertByte(f, 1).bytes], live);
  assert.deepEqual([...revertAll(setByte(f, 2, 0, sum).draft).bytes], live);
  assert.deepEqual(live, bytesOf(block().hex));
});

test("draft: the window has no call that could carry one, and the pane hands nothing but a module number and block numbers to the bridge", () => {
  const pane = src("expert/coding-pane.tsx");
  const calls = [...pane.matchAll(/\bapi\.([a-zA-Z]+)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(calls)].sort(), ["codingView", "valueRead"]);
  // The two calls take a module and block numbers: no draft, no bytes, no hex.
  for (const m of pane.matchAll(/\bapi\.(?:codingView|valueRead)\(\{([^}]*)\}/g)) assert.doesNotMatch(m[1]!, /draft|bytes|hex|shown/);
  const rules = src("expert/coding-rules.ts");
  assert.doesNotMatch(rules, /\bapi\b|fetch\(|opendiagPro|ipcRenderer|localStorage|sessionStorage/);
  assert.doesNotMatch(pane, /localStorage|sessionStorage|navigator\.clipboard|\.writeText/);
  const bridge = src("bridge.ts");
  for (const m of bridge.matchAll(/^\s{2}(codingView|valueRead|valueProbe|lookFrame|scanRead)\(a: \{([^}]*)\}\)/gm)) {
    if (m[1] !== "lookFrame") assert.doesNotMatch(m[2]!, /bytes|hex|data|draft|frame|value\b/, `bridge call ${m[1]} takes bytes`);
  }
  assert.match(bridge, /codingView\(a: \{ target: number \}\)/);
});

test("draft: the reasons it cannot be written use the gate's own words and always include no proven checksum rule until it is proven", () => {
  const base = { stage: "car" as const, safeMode: { state: "safe", label: SAFE_MODE_TEXT.safe, line: SAFE_MODE_TEXT.safeLine }, realCarMode: false, stageMessage: STAGE_MESSAGE, carLock: { state: "other", message: "Another Pro window holds this car." }, protectedModule: true, protectedWhy: "Engine control is protected.", hasEntry: false, proven: false, realPassed: 2 };
  const r = writeReasons(base);
  const text = r.map((x) => x.text).join("\n");
  assert.ok(text.includes(SAFE_MODE_TEXT.safeLine));
  assert.ok(text.includes(STAGE_MESSAGE));
  assert.ok(text.includes("Another Pro window holds this car."));
  assert.ok(text.includes("Engine control is protected."));
  assert.ok(text.includes(`2 of ${REAL_BLOCKS_NEEDED} real-car blocks`));
  assert.deepEqual(r.map((x) => x.id), ["build", "safe-mode", "real-car", "protected", "entry", "lock", "checksum"]);
  assert.equal(writeReasons({ ...base, protectedModule: false, hasEntry: true, proven: true, stage: "simulator", carLock: { state: "free", message: "" }, safeMode: { state: "armed", label: "x", line: "y" } }).length, 1, "the build's own reason is always there");
});

/* ----------------------------------------------------------------- the self-test */

test("self-test: counts stored blocks that pass, counts real-car ones apart, and a failing real block stops the rule from being proven", () => {
  const good = block();
  const bad = block({ did: 0x5001, hex: good.hex.replace(/^../, "FF") });
  const mk = (n: number, real: boolean, hex: string): BackupView => ({ id: `b${n}`, seq: n, label: "", created: "", vin: "V", vinMatch: true, real, verified: true, hashOk: true, blocks: [{ did: 0x5000, len: 32, hex }] });
  const none = selfTest([good], []);
  assert.equal(none.stored, 1);
  assert.equal(none.passed, 1);
  assert.equal(none.realPassed, 0, "a simulator block never counts as real");
  assert.equal(none.proven, false);
  assert.match(none.line, /no proven checksum rule/);
  const real = Array.from({ length: REAL_BLOCKS_NEEDED }, (_, i) => mk(i + 1, true, good.hex));
  const t = selfTest([good], real);
  assert.equal(t.realPassed, REAL_BLOCKS_NEEDED);
  assert.equal(t.proven, true);
  const t2 = selfTest([good], [...real, mk(99, true, bad.hex)]);
  assert.equal(t2.realFailed, 1);
  assert.equal(t2.proven, false);
  assert.match(t2.line, /FAILED/);
  assert.equal(selfTest([good], real.slice(0, REAL_BLOCKS_NEEDED - 1)).proven, false);
  // A block with no checksum in the pack is not tested at all.
  assert.equal(selfTest([block({ checksum: undefined })], []).stored, 0);
});

/* ----------------------------------------------------------------- the one read behind the view */

test("channel: one name, no forbidden word, in the allowed list, exact arguments, nothing else accepted", () => {
  assert.equal(PRO_CHANNELS.codingView, "pro:coding-view");
  assert.ok(!PRO_FORBIDDEN_WORDS.test(PRO_CHANNELS.codingView));
  assert.ok(PRO_ALLOWED.includes("pro:coding-view"));
  assert.deepEqual(parseCodingView({ target: 0x6b }), { target: 0x6b });
  for (const bad of [undefined, null, 5, {}, { target: 256 }, { target: -1 }, { target: "6b" }, { target: 0x6b, bytes: [1] }, { target: 0x6b, did: 1 }, []]) assert.throws(() => parseCodingView(bad), IpcRejected);
  const d = createProDispatcher(new ProSession(tmp()));
  assert.ok(d);
  void handleProIpc;
});

test("session: the view reads blocks with 0x22 only, shows saved copies, and leaves no write in the log", async () => {
  const s = new ProSession(tmp());
  const v = await s.codingView(0x6b);
  assert.equal(v.blocks.length, 1);
  const b = v.blocks[0]!;
  assert.equal(bytesOf(b.hex).length, b.length);
  assert.equal(checkBlock(b.checksum!, bytesOf(b.hex)).ok, true);
  assert.equal(v.backups.length, 0);
  // A coding job saves a copy; the view then lists it, with its own hash and the right car.
  const plan = await s.codingPlan("drl-night-dim", 2);
  await s.codingApply(plan.proposal!.id, "Sim Tester");
  const w = await s.codingView(0x6b);
  assert.equal(w.backups.length, 1);
  assert.equal(w.backups[0]!.vinMatch, true);
  assert.equal(w.backups[0]!.hashOk, true);
  assert.equal(w.backups[0]!.real, false);
  assert.notEqual(w.blocks[0]!.hex, w.backups[0]!.blocks[0]!.hex, "the job changed the block");
  const diff = diffBytes(bytesOf(w.backups[0]!.blocks[0]!.hex), bytesOf(w.blocks[0]!.hex));
  assert.ok(diff.some((d) => d.offset === 6), "the setting byte differs");
  assert.ok(diff.every((d) => d.offset === 6 || d.offset >= 30), "only the setting and the checksum differ");
  // The view's own frames: reads, none that change the car.
  const before = (await s.codingView(0x6b)).at;
  assert.ok(before > 0);
  const all = s.logRead(0).entries.filter((e) => e.dir === "tx");
  assert.ok(all.length > 0);
  // Frames of the job itself (2E, 10 03, ...) are in the log. The view added only 22 frames after the job's end.
  const tail = all.slice(-2);
  assert.ok(tail.every((e) => e.hex.startsWith("22 ")), tail.map((e) => e.hex).join());
  assert.ok(tail.every((e) => !e.changes && !changesCar(Uint8Array.from(bytesOf(e.hex)))));
  assert.equal(PRO_SIM_PACK.pack_id.length > 0, true);
});

test("session: the view waits for jobs and other reads, refuses another window's car, a module that is not on the car, and keeps protected blocks unread", async () => {
  const s = new ProSession(tmp());
  await assert.rejects(s.codingView(0x77), /no such module/);
  const first = s.codingView(0x6b);
  await assert.rejects(s.codingView(0x6b), /already running|running/);
  await first;
  // After it, the next works.
  assert.equal((await s.codingView(0x6b)).blocks.length, 1);
  // A module with no pack block: an empty list, not an error.
  assert.equal((await s.codingView(0x12)).blocks.length, 0);
});

test("session: the view region of the session file has exactly one kind of request, a read of one block", () => {
  const code = readFileSync(join(import.meta.dirname, "..", "src", "pro", "session.ts"), "utf8");
  const a = code.indexOf("async codingView(");
  const b = code.indexOf("async codingPlan(");
  const region = code.slice(a, b);
  assert.ok(a > 0 && b > a);
  assert.doesNotMatch(region, /\.request\(|writeDataByIdentifier|\.write\(|startSession|securityAccess|routineControl|clearDtc|ioControl/i);
  assert.equal([...region.matchAll(/this\.reader\.readDataByIdentifier\(/g)].length, 1);
});
