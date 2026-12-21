// Expert slice 6: the frame console. Filters and a detail view on plain Node, a look-only compose that refuses every frame
// that could change a car (including the extended session), a console that is off while a job holds the car, a redacted
// export, and no way in for a script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changesCar, checkFrame } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, IpcRejected, parseLookFrame } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { COMPOSE_GAP_MS, DIRS, MAX_DIDS, MAX_FRAME, NO_FILTER, bytesOfLog, composeCheck, consoleOff, exportText, filterActive, filterFrames, hexOfBytes, isNegative, pairOf, parseFrameText, pieces, redactHex } from "../pro-ui/src/expert/console-rules.ts";
import type { Filter, OffFacts } from "../pro-ui/src/expert/console-rules.ts";
import { STANDARD_DIDS } from "../pro-ui/src/expert/did-rules.ts";
import type { LogEntry } from "../pro-ui/src/bridge.ts";

const ui = join(import.meta.dirname, "..", "pro-ui", "src");
const src = (f: string) => readFileSync(join(ui, f), "utf8");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-console-"));
  dirs.push(d);
  return d;
};
const ok = (bytes: number[], o: { protectedModule?: boolean; realCar?: boolean } = {}) => composeCheck({ bytes, protectedModule: o.protectedModule ?? false, realCar: o.realCar ?? false });

/* ----------------------------------------------------------------- one frame, one line */

test("frame text: hex in any spacing, one line only, short, and nothing that looks like a list or a script", () => {
  assert.deepEqual(parseFrameText("22 F1 90"), { ok: true, bytes: [0x22, 0xf1, 0x90] });
  assert.deepEqual(parseFrameText("22f190"), { ok: true, bytes: [0x22, 0xf1, 0x90] });
  assert.deepEqual(parseFrameText(" 0x22 0xF1 0x90 "), { ok: true, bytes: [0x22, 0xf1, 0x90] });
  for (const bad of ["22 F1 90\n22 F1 91", "22 F1 90;22 F1 91", "22 F1 90, 22 F1 91", "22 F1 90 | 3E 00", "22\r\nF1", "", "   ", "22 F", "22 F1 9G", "x", "22 F1 90 // loop", "repeat 5"]) {
    assert.equal(parseFrameText(bad).ok, false, JSON.stringify(bad));
  }
  const long = Array.from({ length: MAX_FRAME + 1 }, () => "00").join(" ");
  assert.match((parseFrameText(long) as { why: string }).why, /at most/);
  assert.equal(parseFrameText(Array.from({ length: MAX_FRAME }, () => "00").join(" ")).ok, true);
  assert.match((parseFrameText("22\n33") as { why: string }).why, /no script/);
  assert.equal(hexOfBytes([0x0a, 0xff]), "0A FF");
});

/* ----------------------------------------------------------------- the list of reads */

test("compose: what is allowed is a short list of reads, and the list is exactly this", () => {
  assert.equal(ok([0x19, 0x02, 0xff]).allowed, true);
  assert.equal(ok([0x22, 0xf1, 0x90]).allowed, true);
  assert.equal(ok([0x22, 0xf1, 0x90, 0xf1, 0x95]).reads, "data read of 2 identifiers");
  assert.equal(ok([0x3e, 0x00]).allowed, true);
  assert.equal(ok([0x3e, 0x80]).allowed, true);
  assert.equal(ok([0x10, 0x01]).allowed, true);
  for (const f of [[0x01, 0x0c], [0x02, 0x0c, 0x00], [0x03], [0x07], [0x09, 0x02], [0x0a]]) assert.equal(ok(f).allowed, true, hexOfBytes(f));
  // Shapes that are almost allowed.
  for (const f of [[0x3e], [0x3e, 0x01], [0x3e, 0x00, 0x00], [0x22], [0x22, 0xf1], [0x22, 0xf1, 0x90, 0xf1], [0x19], [0x10], [0x10, 0x01, 0x00], [0x01], [0x03, 0x00], [0x02, 0x0c]]) assert.equal(ok(f).allowed, false, hexOfBytes(f));
  assert.equal(ok(Array.from({ length: 1 + 2 * (MAX_DIDS + 1) }, (_, i) => (i === 0 ? 0x22 : 0x10 + i))).allowed, false, "at most eight identifiers");
  assert.equal(ok(Array.from({ length: 1 + 2 * MAX_DIDS }, (_, i) => (i === 0 ? 0x22 : 0x10 + i))).allowed, true);
});

test("compose: every frame that changes the car is refused, for every service byte and every sub-function, and the extended session first of all", () => {
  const allowedSids = new Set<number>();
  let seen = 0;
  for (let sid = 0; sid <= 0xff; sid++) {
    for (let sub = 0; sub <= 0xff; sub++) {
      for (const f of [[sid], [sid, sub], [sid, sub, 0], [sid, sub, 0, 0], [sid, sub, 0x12, 0x34, 0x56, 0x78]]) {
        seen++;
        const v = ok(f);
        if (changesCar(Uint8Array.from(f))) assert.equal(v.allowed, false, `${hexOfBytes(f)} changes the car but was allowed`);
        if (v.allowed) {
          allowedSids.add(sid);
          // Underneath, the hard ceiling must agree, with no permission to write at all.
          assert.equal(checkFrame(0x12, Uint8Array.from(f), undefined, 0).ok, true, `${hexOfBytes(f)} is allowed here and refused by the ceiling`);
        }
        assert.ok(v.allowed || v.why.length > 0, "a refusal says why");
      }
    }
  }
  assert.ok(seen > 300_000);
  assert.deepEqual([...allowedSids].sort((a, b) => a - b), [0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x10, 0x19, 0x22, 0x3e]);
  // The extended session, by name.
  const v = ok([0x10, 0x03]);
  assert.equal(v.allowed, false);
  assert.match(v.why, /extended session is never opened from the console/);
  assert.match(ok([0x10, 0x02]).why, /programming session/);
  assert.match(ok([0x10, 0x4f]).why, /not allowed/);
  for (const [f, word] of [[[0x27, 0x01], /unlock/], [[0x29, 0x00], /authentication/], [[0x2e, 0x50, 0x00, 0x01], /write data/], [[0x2f, 0x50, 0x00, 0x03], /output control/], [[0x31, 0x01, 0xff, 0x00], /routine/], [[0x14, 0xff, 0xff, 0xff], /clear fault memory/], [[0x11, 0x01], /reset/], [[0x28, 0x03, 0x01], /communication control/], [[0x85, 0x02], /fault recording/], [[0x34, 0x00], /download/], [[0x36, 0x01], /transfer/], [[0x23, 0x12, 0x00, 0x00, 0x00, 0x10], /read memory by address/]] as const) {
    const r = ok([...f]);
    assert.equal(r.allowed, false, hexOfBytes(f));
    assert.match(r.why, word, hexOfBytes(f));
  }
  assert.match(ok([0x6b]).why, /not on the console's list/);
  assert.equal(ok([]).allowed, false);
});

test("compose: a memory read is refused here because the hard ceiling does not list it, even though the link's own list counts it as a look", () => {
  // Honest note: the spec lists 0x23 as look only. The ceiling under the link refuses it, and that wins.
  assert.equal(changesCar(Uint8Array.of(0x23, 0x12, 0, 0, 0, 0x10)), false);
  assert.equal(checkFrame(0x12, Uint8Array.of(0x23, 0x12, 0, 0, 0, 0x10), undefined, 0).ok, false);
  assert.equal(ok([0x23, 0x12, 0, 0, 0, 0x10]).allowed, false);
});

test("compose: on a protected module of a real car only fault, identification and keep-alive reads go through", () => {
  const strict = { protectedModule: true, realCar: true };
  assert.equal(ok([0x19, 0x02, 0xff], strict).allowed, true);
  assert.equal(ok([0x3e, 0x00], strict).allowed, true);
  const std = STANDARD_DIDS[0]!.did;
  assert.equal(ok([0x22, std >> 8, std & 0xff], strict).allowed, true);
  const not = ok([0x22, 0x50, 0x00], strict);
  assert.equal(not.allowed, false);
  assert.match(not.why, /protected module on a real car/);
  assert.equal(ok([0x22, std >> 8, std & 0xff, 0x50, 0x00], strict).allowed, false, "one unnamed identifier in the list is enough to refuse it");
  assert.equal(ok([0x10, 0x01], strict).allowed, false);
  assert.equal(ok([0x03], strict).allowed, false);
  // The same frames on the pretend car, or on a module that is not protected, are fine.
  assert.equal(ok([0x22, 0x50, 0x00], { protectedModule: true, realCar: false }).allowed, true);
  assert.equal(ok([0x22, 0x50, 0x00], { protectedModule: false, realCar: true }).allowed, true);
  assert.equal(ok([0x10, 0x01], { protectedModule: false, realCar: true }).allowed, true);
});

/* ----------------------------------------------------------------- off while a job holds the car */

test("console off: not connected, a job at any phase, another window holding the car, and a busy car each say why in words", () => {
  const free: OffFacts = { connected: true, jobPhase: null, busy: false, lock: "free", lockMessage: "" };
  assert.equal(consoleOff(free), "");
  assert.equal(consoleOff({ ...free, lock: "mine" }), "", "holding the car with no job is not a reason");
  assert.match(consoleOff({ ...free, connected: false }), /not connected/);
  for (const phase of ["write checking", "write writing", "review checking", "undo putting-back", "clear written"]) {
    const w = consoleOff({ ...free, jobPhase: phase });
    assert.match(w, /a job is running/, phase);
    assert.match(w, /default session request would end the job's session/);
  }
  assert.match(consoleOff({ ...free, lock: "other", lockMessage: "Another Pro window is working on this car." }), /Another Pro window is working/);
  assert.match(consoleOff({ ...free, lock: "waiting", lockMessage: "" }), /another Pro window/);
  assert.match(consoleOff({ ...free, busy: true }), /busy/);
  // A job is named before a busy flag, so the reason is the one that matters.
  assert.match(consoleOff({ ...free, busy: true, jobPhase: "write writing" }), /a job is running/);
});

/* ----------------------------------------------------------------- the main process says the same, whatever the window does */

test("channel: look-frame passes the word ban, takes a module and one frame and nothing else, and is on the list", () => {
  assert.equal(PRO_CHANNELS.lookFrame, "pro:look-frame");
  assert.ok(PRO_ALLOWED.includes("pro:look-frame"));
  assert.doesNotMatch(PRO_CHANNELS.lookFrame, PRO_FORBIDDEN_WORDS);
  assert.deepEqual(parseLookFrame({ target: 0x12, frame: "22 F1 90" }), { target: 0x12, frame: "22 F1 90" });
  for (const bad of [undefined, null, [], "22 F1 90", { target: 0x12 }, { frame: "22 F1 90" }, { target: 0x12, frame: 5 }, { target: 0x12, frame: ["22 F1 90"] }, { target: 0x12, frame: "22 F1 90\n3E 00" }, { target: 0x12, frame: "22 F1 90; 3E 00" }, { target: 0x12, frames: ["22 F1 90"] }, { target: 0x12, frame: "22 F1 90", repeat: 3 }, { target: 0x12, frame: "22 F1 90", every: 100 }, { target: 0xdf, frame: "22 F1 90" }, { target: 0x1ff, frame: "22 F1 90" }, { target: -1, frame: "22 F1 90" }, { target: 1.5, frame: "22 F1 90" }, { target: 0x12, frame: "x".repeat(200) }]) {
    assert.throws(() => parseLookFrame(bad), IpcRejected, JSON.stringify(bad));
  }
  assert.match(src("bridge.ts"), /lookFrame: "pro:look-frame"/);
  const pre = readFileSync(join(import.meta.dirname, "..", "src", "pro", "preload.cts"), "utf8");
  assert.match(pre, /lookFrame: \(a: unknown\) => call\("pro:look-frame", a\)/);
});

test("session: a look is asked, answered and logged; a no is a result, not a failure; silence is a result too", async () => {
  const s = new ProSession(tmp());
  const d = createProDispatcher(s);
  const yes = (await handleProIpc(d, PRO_CHANNELS.lookFrame, { target: 0x12, frame: "22 F1 90" })) as { ok: true; data: Awaited<ReturnType<ProSession["lookFrame"]>> };
  assert.equal(yes.ok, true);
  assert.equal(yes.data.kind, "ok");
  assert.equal(yes.data.request, "22 F1 90");
  assert.match(yes.data.response, /^62 F1 90 /);
  assert.equal(yes.data.reads, "data read");
  const no = await s.lookFrame(0x12, "22 F1 FF");
  assert.equal(no.kind, "nrc");
  assert.equal(no.nrc, 0x31);
  assert.equal(no.name, "requestOutOfRange");
  assert.match(no.reading, /^no to read data/);
  // Both frames are in the log through the same door as every other read, and neither is marked as a change.
  const log = s.logRead(0).entries;
  assert.ok(log.some((e) => e.dir === "tx" && e.hex === "22 F1 90" && e.target === 0x12));
  assert.ok(log.some((e) => e.dir === "rx" && e.hex.startsWith("7F 22 31")));
  assert.ok(log.every((e) => !e.changes));
  assert.equal(s.logRead(0).chainOk, true);
  // A tester present and the default session are asked and answered.
  assert.equal((await s.lookFrame(0x12, "3E 00")).kind, "ok");
  assert.equal((await s.lookFrame(0x12, "10 01")).kind, "ok");
  // No answer at all.
  s.pc.car.ecus.get(0x12)!.faults.offline = true;
  const none = await s.lookFrame(0x12, "22 F1 90");
  assert.equal(none.kind, "timeout");
  assert.equal(none.response, "");
});

test("session: every frame that changes the car is refused in main, before anything is sent, and the log shows nothing from the refusal", async () => {
  const s = new ProSession(tmp());
  await s.vehicle();
  const before = s.logRead(0).last;
  for (const f of ["10 03", "10 02", "27 01", "27 02 11 22 33 44", "29 00", "2E 50 00 01", "2F 50 00 03", "31 01 FF 00", "14 FF FF FF", "11 01", "28 03 01", "85 02", "34 00", "23 12 00 00 00 10", "3E 01", "10", "6B"]) {
    await assert.rejects(s.lookFrame(0x12, f), IpcRejected, f);
    await assert.rejects(handleProIpc(createProDispatcher(s), PRO_CHANNELS.lookFrame, { target: 0x12, frame: f }).then((r) => (r.ok ? Promise.resolve() : Promise.reject(new Error(r.error)))), /look-frame:/, f);
  }
  assert.equal(s.logRead(0).last, before, "a refused frame leaves no line in the log");
  await assert.rejects(s.lookFrame(0x12, "10 03"), /extended session is never opened from the console/);
  // The car itself was never told anything.
  assert.ok(!s.pc.car.ecus.get(0x12)!.faults.offline);
  await assert.rejects(s.lookFrame(0x77, "22 F1 90"), /no such module/);
});

test("session: off while a job holds the car, a scan or another read runs, or another window holds the lock, even for a default session request", async () => {
  const job = new ProSession(tmp());
  (job as unknown as { active: unknown }).active = {};
  for (const f of ["22 F1 90", "10 01", "3E 00", "19 02 FF"]) await assert.rejects(job.lookFrame(0x12, f), /job is running/, f);
  const cur = new ProSession(tmp());
  (cur as unknown as { current: unknown }).current = { kind: "write", phase: "writing", cancelling: false, inWrite: true };
  await assert.rejects(cur.lookFrame(0x12, "10 01"), /job is running/);
  const scan = new ProSession(tmp());
  (scan as unknown as { scanning: boolean }).scanning = true;
  await assert.rejects(scan.lookFrame(0x12, "3E 00"), /scan is running/);
  const look = new ProSession(tmp());
  (look as unknown as { looking: boolean }).looking = true;
  await assert.rejects(look.lookFrame(0x12, "3E 00"), /already running/);
  const other = new ProSession(tmp());
  (other as unknown as { lockView: () => unknown }).lockView = () => ({ state: "other", message: "Another Pro window is working on this car." });
  await assert.rejects(other.lookFrame(0x12, "10 01"), /Another Pro window is working on this car/);
  (other as unknown as { lockView: () => unknown }).lockView = () => ({ state: "waiting", message: "" });
  await assert.rejects(other.lookFrame(0x12, "10 01"), /another Pro window/i);
  // After the job ends the same session answers again.
  (job as unknown as { active: unknown }).active = undefined;
  assert.equal((await job.lookFrame(0x12, "10 01")).kind, "ok");
});

test("session: the console waits for a running read and a running read waits for the console", async () => {
  // A clock that does not move, so the second frame has to wait out the gap, and the wait is real time here.
  const s = new ProSession(tmp(), { look: { sleep: () => new Promise((r) => setTimeout(r, 30)), clock: () => 1000 } });
  assert.equal((await s.lookFrame(0x12, "3E 00")).kind, "ok");
  const first = s.lookFrame(0x12, "22 F1 90");
  await assert.rejects(s.lookFrame(0x12, "3E 00"), /already running/);
  await assert.rejects(s.valueRead(0x12, [0xf190]), /already running/);
  assert.equal((await first).kind, "ok");
  assert.equal((await s.lookFrame(0x12, "3E 00")).kind, "ok");
});

test("session: the rate limit holds with the real clock handed in, and the one request goes over the read-only link", async () => {
  let t = 1000;
  const waits: number[] = [];
  const s = new ProSession(tmp(), { look: { clock: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } } });
  await s.lookFrame(0x12, "3E 00");
  await s.lookFrame(0x12, "3E 00");
  t += 10;
  await s.lookFrame(0x12, "3E 00");
  assert.equal(waits.length, 2, "the first needs no wait, the others do");
  assert.ok(waits.every((w) => w >= COMPOSE_GAP_MS - 20 && w <= COMPOSE_GAP_MS), JSON.stringify(waits));
  const code = readFileSync(join(import.meta.dirname, "..", "src", "pro", "session.ts"), "utf8");
  const from = code.indexOf("the console: one look-only frame");
  const to = code.indexOf("  async connect(", from);
  const part = code.slice(from, to);
  assert.ok(part.length > 1500);
  assert.deepEqual([...part.matchAll(/\.request\(/g)].length, 1);
  assert.match(part, /this\.safe\.request\(/);
  assert.doesNotMatch(part, /\.transport|writeDataByIdentifier|clearDtcs|sessionControl|securityAccess|armedLink|makeArmed|this\.link\b|this\.wire\b|this\.armer|codingApply/);
});

/* ----------------------------------------------------------------- filters, detail, pairs */

const E = (seq: number, dir: LogEntry["dir"], target: number | null, hex: string, decode: string, o: Partial<LogEntry> = {}): LogEntry => ({ seq, t: 1_700_000_000_000 + seq * 10, dir, target, hex, hidden: 0, decode, ms: dir === "rx" ? 4 : null, changes: false, hash: `h${seq}`.padEnd(12, "0"), ...o });
const FRAMES: LogEntry[] = [
  E(1, "tx", 0x12, "22 F1 90", "read data F190"),
  E(2, "rx", 0x12, "62 F1 90 57 42 41", "yes to read data", { ms: 3.2 }),
  E(3, "tx", 0x40, "22 50 00", "read data 5000"),
  E(4, "rx", 0x40, "7F 22 31", "no to read data: requestOutOfRange 0x31", { ms: 9.5 }),
  E(5, "tx", 0x12, "10 03", "session", { changes: true }),
  E(6, "err", 0x6b, "", "no answer in time", { ms: 1500 }),
  E(7, "evt", null, "", "scan: 3 of 4 answered"),
  E(8, "tx", 0x12, "27 02 ••••", "unlock", { hidden: 4, changes: true }),
];

test("filter: by text, direction, module, negative answers, changing requests and slow replies, alone and together", () => {
  const f = (o: Partial<Filter>) => filterFrames(FRAMES, { ...NO_FILTER, ...o }).shown.map((e) => e.seq);
  assert.deepEqual(f({}), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(f({ text: "f1 90" }), [1, 2]);
  assert.deepEqual(f({ text: "F190" }), [1, 2], "spacing does not matter");
  assert.deepEqual(f({ text: "requestoutofrange" }), [4]);
  assert.deepEqual(f({ dirs: ["tx"] }), [1, 3, 5, 8]);
  assert.deepEqual(f({ dirs: ["rx", "err"] }), [2, 4, 6]);
  assert.deepEqual(f({ target: "12" }), [1, 2, 5, 8]);
  assert.deepEqual(f({ target: "0x40" }), [3, 4]);
  assert.deepEqual(f({ target: "6B" }), [6]);
  assert.deepEqual(f({ negOnly: true }), [4, 6]);
  assert.deepEqual(f({ changesOnly: true }), [5, 8]);
  assert.deepEqual(f({ slowMs: 9 }), [4, 6]);
  assert.deepEqual(f({ target: "40", negOnly: true }), [4]);
  assert.deepEqual(f({ text: "zzzz" }), []);
  assert.equal(filterFrames(FRAMES, { ...NO_FILTER, dirs: ["tx"] }).hidden, 4);
  assert.equal(filterActive(NO_FILTER), false);
  assert.equal(filterActive({ ...NO_FILTER, text: "x" }), true);
  assert.deepEqual([...DIRS], ["tx", "rx", "err", "evt"]);
  // A line that has no address is never kept by an address filter: it belongs to no module.
  assert.deepEqual(f({ target: "12", dirs: ["evt"] }), []);
});

test("filter: no owner rule is a parameter of the console's filter, so no hide rule can take a frame off it", () => {
  assert.equal(filterFrames.length, 2);
  assert.equal(exportText.length, 3);
  assert.doesNotMatch(src("expert/console-rules.ts"), /rules-rules|ownerRules|hideRule|skipRule/i);
  assert.doesNotMatch(src("expert/console-pane.tsx"), /rules-rules|useRules|hideRule|skipRule/i);
});

test("negative answers: a refusal, an error line and a rejected request are all negative; a yes is not", () => {
  assert.equal(isNegative(FRAMES[3]!), true);
  assert.equal(isNegative(FRAMES[5]!), true);
  assert.equal(isNegative(FRAMES[1]!), false);
  assert.equal(isNegative(FRAMES[0]!), false);
});

test("pairs: a request finds its answer at the same address, an answer finds its request, and nothing pairs across modules", () => {
  assert.equal(pairOf(FRAMES, 1)?.seq, 2);
  assert.equal(pairOf(FRAMES, 2)?.seq, 1);
  assert.equal(pairOf(FRAMES, 3)?.seq, 4);
  assert.equal(pairOf(FRAMES, 4)?.seq, 3);
  assert.equal(pairOf(FRAMES, 5), undefined, "the session request has no answer in this list");
  assert.equal(pairOf(FRAMES, 7), undefined);
  assert.equal(pairOf(FRAMES, 99), undefined);
  assert.equal(pairOf([E(1, "tx", 0x12, "3E 00", "x"), E(2, "tx", 0x12, "3E 00", "x"), E(3, "rx", 0x12, "7E 00", "y")], 1), undefined, "a second request in between ends the pair");
});

test("detail: a request, a positive answer and a refusal are taken apart byte by byte, in our words", () => {
  assert.deepEqual(pieces(FRAMES[0]!).map((p) => [p.at, p.bytes, p.what]), [[0, "22", "read data"], [1, "F1 90", "data identifier"]]);
  assert.deepEqual(pieces(FRAMES[1]!).map((p) => [p.at, p.bytes, p.what]), [[0, "62", "positive answer to read data"], [1, "F1 90", "data identifier"], [3, "57 42 41", "data"]]);
  assert.deepEqual(pieces(FRAMES[3]!).map((p) => [p.at, p.bytes]), [[0, "7F"], [1, "22"], [2, "31"]]);
  assert.match(pieces(FRAMES[3]!)[1]!.what, /to service 0x22, read data/);
  assert.deepEqual(pieces(E(1, "tx", 0x12, "22 F1 90 F1 95", "x")).filter((p) => p.what === "data identifier").map((p) => p.bytes), ["F1 90", "F1 95"]);
  assert.equal(pieces(FRAMES[5]!).length, 0, "an error line has no bytes");
  const sec = pieces(FRAMES[7]!);
  assert.equal(sec[0]!.what, "unlock");
  assert.equal(sec[1]!.what, "sub-function");
  assert.equal(sec.length, 2, "the bullets are not bytes");
  assert.deepEqual(bytesOfLog("22 F1 90 …+4"), [0x22, 0xf1, 0x90]);
});

/* ----------------------------------------------------------------- export */

test("export: unlock data is hidden again on the way out, even if a line arrives with it", () => {
  assert.equal(redactHex("27 02 AA BB CC DD"), "27 02 ••••");
  assert.equal(redactHex("27 01"), "27 01");
  assert.equal(redactHex("67 02 AA BB"), "67 02 ••");
  assert.equal(redactHex("29 00 11 22 33"), "29 00 •••");
  assert.equal(redactHex("69 00 11 22 33 44 55 66"), "69 00 ••••");
  assert.equal(redactHex("22 F1 90"), "22 F1 90");
  assert.equal(redactHex("7F 27 35"), "7F 27 35", "a refusal of the unlock carries no secret");
  assert.equal(redactHex(""), "");
  // A hand-made list with unredacted secrets, as a bug upstream or an edited file might give.
  const dirty = [E(1, "tx", 0x12, "27 02 DE AD BE EF", "unlock"), E(2, "rx", 0x12, "67 01 CA FE F0 0D", "yes to unlock"), E(3, "tx", 0x12, "29 00 11 22 33 44", "authentication")];
  const text = exportText(dirty, undefined, NO_FILTER);
  for (const secret of ["DE AD", "BE EF", "CA FE", "F0 0D", "11 22", "33 44"]) assert.doesNotMatch(text, new RegExp(secret), secret);
  assert.match(text, /27 02 ••••/);
  assert.match(text, /67 01 ••••/);
});

test("export: the header names the chain, the count and the filter; every line is tab separated and one per frame; a line break in a reading cannot make a second line", () => {
  const meta = { count: 8, cap: 4000, dropped: 0, head: "abc123def456", chainOk: true };
  const shown = FRAMES.slice(0, 2);
  const text = exportText(shown, meta, { ...NO_FILTER, target: "12" });
  const lines = text.split("\n");
  assert.equal(lines[0], "# OpenDiag Pro frame export");
  assert.match(lines[1]!, /# frames 2 of 8 kept \(cap 4000, dropped 0\)/);
  assert.match(lines[2]!, /chain ok  head abc123def456/);
  assert.match(lines[3]!, /# filter .*"target":"12"/);
  const body = lines.filter((l) => !l.startsWith("#"));
  assert.equal(body.length, 2);
  for (const l of body) assert.equal(l.split("\t").length, 9);
  assert.match(exportText([], { ...meta, chainOk: false }, NO_FILTER), /chain BROKEN/);
  assert.match(exportText([], undefined, NO_FILTER), /# filter none/);
  const nasty = exportText([E(1, "evt", null, "", "line one\nline two\tafter")], meta, NO_FILTER);
  assert.equal(nasty.split("\n").filter((l) => !l.startsWith("#")).length, 1);
});

/* ----------------------------------------------------------------- no script, no way to write from here */

test("no script entry: one input, one call to the bridge, no timer, no list of frames, no replay", () => {
  const pane = src("expert/console-pane.tsx");
  const rules = src("expert/console-rules.ts");
  assert.equal([...pane.matchAll(/\bapi\.lookFrame\(/g)].length, 1, "one call, from the one function that asks");
  assert.deepEqual([...new Set([...pane.matchAll(/\bapi\.([a-zA-Z]+)\(/g)].map((m) => m[1]))], ["lookFrame"]);
  for (const code of [pane, rules]) {
    assert.doesNotMatch(code, /setInterval|setTimeout|requestAnimationFrame|\beval\(|new Worker/, "no timer, no eval, no worker");
  }
  // The only textarea is the read-only export.
  assert.equal([...pane.matchAll(/<textarea/g)].length, 1);
  assert.match(pane, /<textarea[^>]*readOnly/);
  // The input is a single line, and the contract takes one frame string.
  assert.match(pane, /<input\s[^>]*ref=\{input\}/);
  assert.doesNotMatch(src("bridge.ts"), /lookFrames|frames: string\[\]|script/i);
  // Nothing the console imports can reach the car other than the bridge.
  for (const f of ["console-pane.tsx", "console-rules.ts"]) {
    for (const m of src(`expert/${f}`).matchAll(/(?:^|\n)\s*import\s[^;]*?from\s+["']([^"']+)["']/g)) assert.match(m[1]!, /^(react|@opendiag\/ui|\.\.\/bridge\.ts|\.\/[a-z-]+\.(ts|tsx))$/, `${f} imports ${m[1]}`);
  }
  assert.doesNotMatch(pane, /\bstyle=/);
  assert.doesNotMatch(pane + rules, /\b(safely|brick(ed)?|guarantee[ds]?)\b/i);
});
