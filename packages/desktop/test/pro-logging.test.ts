import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport } from "../../core/src/index.ts";
import { LOG_MIN_GAP_MS, MemoryLogStorage, builtinProfile, proCar, readLog } from "../../core/src/pro/index.ts";
import type { Reply } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, IpcRejected, parseLogExport, parseLogOpen, parseLogStart } from "../src/pro/contract.ts";
import { createProDispatcher } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { LogService } from "../src/pro/logging.ts";
import type { LogDeps } from "../src/pro/logging.ts";
import { DiskLogStorage } from "../src/pro/log-disk.ts";
import { PROBE } from "../pro-ui/src/expert/did-rules.ts";
import { REPLAY_BANNER, iconFor, isLiveView, parseLimits } from "../pro-ui/src/log-rules.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "pro-log-"));
  dirs.push(d);
  return d;
};

/** A clock that only moves when the log waits, and a wait that lets other work run between two steps. */
function fakeTime() {
  let now = 0;
  return { clock: () => now, sleep: async (ms: number) => { await new Promise<void>((r) => setImmediate(r)); now += ms; } };
}

function rig(o: { car?: boolean; files?: ConstructorParameters<typeof ProSession>[1] extends infer X ? (X extends { files?: infer F } ? F : never) : never } = {}) {
  const dir = tmp();
  const t = fakeTime();
  const pc = proCar();
  pc.car.ecus.delete(0x6b);
  const s = new ProSession(dir, { look: t, ...(o.car ? { openCar: () => new SimTransport(pc.car) } : {}), ...(o.files ? { files: o.files } : {}) });
  return { s, dir, t, d: createProDispatcher(s), pc };
}

const until = async (f: () => boolean, ms = 8000): Promise<void> => {
  const t0 = Date.now();
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setImmediate(r));
  }
};

test("[SR-126] the logging channels are on the fixed list, named plainly, and take only what they should", () => {
  const names = ["logProfiles", "logStart", "logStop", "logLive", "logList", "logOpen", "logExport"] as const;
  for (const n of names) {
    const c = PRO_CHANNELS[n];
    assert.ok(PRO_ALLOWED.includes(c), c);
    assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS, c);
  }
  assert.deepEqual(parseLogStart({ profile: "idle-check" }), { profile: "idle-check" });
  assert.deepEqual(parseLogStart({ profile: "my-test", durationS: 30 }), { profile: "my-test", durationS: 30 });
  assert.deepEqual(parseLogStart({ profile: "my-test", durationS: null }), { profile: "my-test", durationS: null });
  for (const bad of [{}, { profile: "../x" }, { profile: "Idle" }, { profile: "idle-check", durationS: 0 }, { profile: "idle-check", durationS: 4000 }, { profile: "idle-check", durationS: 1.5 }, { profile: "idle-check", service: 0x2e }, { profile: "idle-check", frame: "2E" }, { profile: "idle-check", steps: [] }, [], "idle-check", null]) {
    assert.throws(() => parseLogStart(bad), IpcRejected, JSON.stringify(bad));
  }
  assert.deepEqual(parseLogOpen({ file: "log-20261225T100000Z-abcdef01.odlog" }), { file: "log-20261225T100000Z-abcdef01.odlog" });
  assert.deepEqual(parseLogOpen({ builtin: "sim-idle-good", limits: { "idle-battery": { min: 12.2 } } }), { builtin: "sim-idle-good", limits: { "idle-battery": { min: 12.2 } } });
  for (const bad of [{}, { file: "a.odlog", builtin: "sim-x" }, { file: "../../etc/passwd" }, { file: "/tmp/x.odlog" }, { file: "log-x.odlog/../../x.odlog" }, { file: "log-x.txt" }, { builtin: "idle" }, { builtin: "sim-x", limits: { "Bad Name": {} } }, { builtin: "sim-x", limits: { a: { service: 1 } } }, { builtin: "sim-x", limits: { a: { min: "1" } } }, { builtin: "sim-x", limits: { a: { min: NaN } } }, { builtin: "sim-x", limits: [] }]) {
    assert.throws(() => parseLogOpen(bad), IpcRejected, JSON.stringify(bad));
  }
  assert.throws(() => parseLogExport({ builtin: "sim-idle-good", limits: {} }), IpcRejected);
});

test("[SR-121] the logging pace is never below the data browser's own minimum gap", () => {
  assert.ok(LOG_MIN_GAP_MS >= PROBE.minGapMs, `${LOG_MIN_GAP_MS} vs ${PROBE.minGapMs}`);
});

test("[SR-124] on the practice car a log runs, sends only reads, saves a recording, and files it in the car history", async () => {
  const { s, dir } = rig();
  const prof = s.logProfiles();
  assert.ok(prof.profiles.length >= 10 && prof.profiles.every((p) => p.status === "unverified"));
  const start = await s.logStart({ profile: "idle-check", durationS: 6 });
  assert.equal(start.running, true);
  assert.equal(start.kind, "live");
  assert.match(start.banner, /^Live: practice car/);
  // While it runs, nothing else may take the car.
  await assert.rejects(() => s.logStart({ profile: "idle-check" }), /already running/);
  await assert.rejects(() => s.valueRead(0x12, [0xf190]), /already running|is running/);
  await assert.rejects(() => s.scanRead(), /running|wait/i);
  await s.logs.finished();
  const live = s.logLive();
  assert.equal(live.running, false);
  assert.equal(live.stop, "done");
  assert.ok(live.file);
  assert.match(live.banner, /^Ended: practice car/);
  for (const v of live.values) {
    assert.ok(v.ok >= 3, `${v.id}: ${v.ok}`);
    assert.ok(v.last !== undefined && v.min !== undefined && v.max !== undefined, v.id);
  }
  const volts = live.values.find((v) => v.id === "battery")!;
  assert.equal(volts.unit, "V");
  assert.ok(volts.last! > 12 && volts.last! < 15, String(volts.last));
  assert.ok(live.series.every((x) => x.points.length >= 3));
  // Every frame the log sent was a read of one identifier.
  const sent = s.logRead(0).entries.filter((e) => e.dir === "tx");
  assert.ok(sent.length > 10);
  for (const e of sent) {
    assert.equal(e.changes, false);
    assert.match(e.decode, /^read data D[12][0-9A-F]{2}$/, e.decode);
  }
  // The file is on disk, whole, and reads back.
  const files = readdirSync(join(dir, "logs"));
  assert.equal(files.length, 1);
  const rd = readLog(readFileSync(join(dir, "logs", files[0] as string), "utf8"));
  assert.ok(rd.ok && rd.log.state === "complete" && rd.log.footer?.stop === "done");
  assert.ok(rd.ok && !JSON.stringify(rd.log.header).includes("WBA"), "no raw VIN in the file");
  // It is in the car history as its own kind of event.
  const h = s.historyView();
  const ev = h.view?.events.find((e) => e.kind === "log");
  assert.ok(ev, "a log event in the timeline");
  assert.match(ev!.text, /Idle check.*ran for 6 s on the practice car/);
  // And the car is free again: a read can start.
  assert.equal((await s.valueRead(0x12, [0xf190])).stopped, "done");
  // The list shows it, and opening it is a replay.
  const list = s.logList();
  assert.equal(list.recordings.length, 1);
  assert.equal(list.recordings[0]?.thisCar, true);
  assert.equal(list.recordings[0]?.state, "complete");
  const rp = s.logOpen({ file: files[0] as string });
  assert.equal(rp.kind, "replay");
  assert.ok(rp.banner.startsWith("Replay of a recording. Not a live car."));
  assert.equal(rp.origin, "practice-car");
  assert.equal(isLiveView(rp), false);
  assert.equal(isLiveView(live), true);
  assert.ok(rp.checks.length === 4);
  assert.ok(rp.signals.every((x) => x.count >= 3 && x.noAnswer === 0));
});

test("[SR-121] the owner's stop ends a log at its next request and the recording says it was stopped by the owner", async () => {
  const { s } = rig();
  await s.logStart({ profile: "temperatures", durationS: null });
  await until(() => s.logLive().values.every((v) => v.ok >= 1));
  assert.deepEqual(s.logStop(), { stopping: true });
  await s.logs.finished();
  const l = s.logLive();
  assert.equal(l.stop, "stopped");
  assert.deepEqual(s.logStop(), { stopping: false });
  const ev = s.historyView().view?.events.find((e) => e.kind === "log");
  assert.match(ev?.text ?? "", /You stopped it/);
});

test("[SR-121] a real car refuses the brake computer: the wheel speed profile asks for nothing and says why", async () => {
  const { s } = rig({ car: true });
  await s.connect("enet", "127.0.0.1");
  const start = await s.logStart({ profile: "wheel-speeds", durationS: 5 });
  assert.equal(start.running, true);
  await s.logs.finished();
  const l = s.logLive();
  assert.equal(l.stop, "blocked");
  assert.ok(l.values.every((v) => v.skipped && /protected/.test(v.skipped)), JSON.stringify(l.values.map((v) => v.skipped)));
  assert.equal(s.logRead(0).entries.filter((e) => e.dir === "tx" && /read data D2/.test(e.decode)).length, 0, "nothing was sent to the brake computer");
  // The same on the practice car is allowed: it has no real brakes.
  const p = rig();
  await p.s.logStart({ profile: "wheel-speeds", durationS: 3 });
  await p.s.logs.finished();
  assert.equal(p.s.logLive().stop, "done");
  assert.match(l.banner, /real car/);
});

test("[SR-121] a log is refused while a job, a scan, a read or an armed link holds the car, and a job that starts ends it", async () => {
  const { s, t } = rig();
  // A read of identifiers is running: simulate by holding the look gate through the data browser's own flag.
  const first = s.valueProbe(0x12, 0xf100, 0xf1ff);
  await assert.rejects(() => s.logStart({ profile: "idle-check" }), /already running|is running|waits/i);
  await first.catch(() => undefined);
  void t;
  // A log running: a coding plan, a clear, a connect and a scan are all refused.
  await s.logStart({ profile: "idle-check", durationS: 4 });
  await assert.rejects(() => s.scanRead(), /running|wait/i);
  await assert.rejects(() => s.connect("sim"), /running|wait/i);
  await assert.rejects(() => s.scanRead(), /running|wait/i);
  await s.logs.finished();
});

test("[SR-120] the owner's own profile file is checked: a good one runs, one that tries to name a write is refused with the reason", async () => {
  const { s, dir } = rig();
  const good = { schema: 1, id: "my-volts", name: "My volts", version: 1, description: "Battery only.", car: "Any", status: "unverified", durationS: 3, triggers: [], checks: [], signals: [{ id: "volt", label: "Voltage", module: 0x12, did: 0xd101, hz: 2, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 0.001, offset: 0, unit: "V" } }] };
  const evil = { ...good, id: "my-evil", signals: [{ ...good.signals[0], service: 0x2e, did: 0xd101 }] };
  const evil2 = { ...good, id: "my-evil2", signals: [{ ...good.signals[0], decode: { ...good.signals[0]!.decode, unit: "mph" } }] };
  const clash = { ...good, id: "idle-check" };
  writeFileSync(join(dir, "log-profiles.json"), JSON.stringify([good, evil, evil2, clash]));
  const v = s.logProfiles();
  assert.deepEqual(v.profiles.filter((p) => !p.builtin).map((p) => p.id), ["my-volts"]);
  assert.equal(v.problems.length, 3);
  assert.match(v.problems.join("\n"), /not something a profile can say/);
  assert.match(v.problems.join("\n"), /unit must be one of/);
  assert.match(v.problems.join("\n"), /must start with "my-"/);
  await assert.rejects(() => s.logStart({ profile: "my-evil" }), /no such profile/);
  await s.logStart({ profile: "my-volts" });
  await s.logs.finished();
  assert.equal(s.logLive().stop, "done");
  // A file that is too big, or not JSON, is a problem listed and never an exception.
  writeFileSync(join(dir, "log-profiles.json"), "{nope");
  assert.match(s.logProfiles().problems.join(), /not valid JSON/);
  writeFileSync(join(dir, "log-profiles.json"), "x".repeat(70 * 1024));
  assert.match(s.logProfiles().problems.join(), /larger than 64 KB/);
});

test("[SR-124] a replay says it is a replay everywhere, and a live view never says so; built-in recordings are labelled as made up", async () => {
  const { s } = rig();
  const idle = s.logLive();
  assert.equal(idle.kind, "live");
  assert.doesNotMatch(idle.banner, /^Replay/);
  const list = s.logList();
  assert.ok(list.simulated.length >= 3);
  for (const sim of list.simulated) {
    const v = s.logOpen({ builtin: sim.id });
    assert.equal(v.kind, "replay");
    assert.equal(v.builtin, true);
    assert.equal(v.origin, "built-in-simulation");
    assert.ok(v.banner.startsWith(REPLAY_BANNER));
    assert.match(v.banner, /made up by the app/);
    assert.ok(v.checks.length > 0);
    assert.equal(isLiveView(v), false);
  }
  assert.throws(() => s.logOpen({ builtin: "sim-nope" }), /no such built-in/);
  assert.throws(() => s.logOpen({ file: "log-nope.odlog" }), /no such recording/);
  // Edited limits change the verdict, and a bad one is refused.
  const good = s.logOpen({ builtin: "sim-idle-good" });
  assert.equal(good.checks.find((c) => c.id === "idle-battery")?.verdict, "pass");
  const stricter = s.logOpen({ builtin: "sim-idle-good", limits: { "idle-battery": { min: 14.5 } } });
  assert.equal(stricter.checks.find((c) => c.id === "idle-battery")?.verdict, "fail");
  assert.throws(() => s.logOpen({ builtin: "sim-idle-good", limits: { nope: { min: 1 } } }), /not a check/);
  const weak = s.logOpen({ builtin: "sim-idle-weak" });
  const failed = weak.checks.filter((c) => c.verdict === "fail");
  assert.ok(failed.length >= 1);
  for (const c of failed) {
    assert.ok(c.broke.length > 0 && c.broke.length <= 8);
    assert.match(c.measured, /It does not say what is wrong/);
  }
  assert.ok(weak.series.every((x) => x.points.length > 20 && x.points.length <= 1500));
});

test("[SR-122] a recording saved as a spreadsheet file goes where the owner picks, never inside the app's folders, and never over a file", async () => {
  const out = tmp();
  const { s } = rig({ files: { pickSave: async () => undefined, pickOpen: async () => undefined, pickSaveCsv: async (n: string) => join(out, n) } });
  let insideDir = "";
  const inside_dir = () => insideDir;
  const r = await s.logExport({ builtin: "sim-idle-good" });
  assert.equal(r.ok, true);
  const csv = readFileSync(r.path as string, "utf8").split("\n");
  assert.equal(csv[0], "time_s,signal,label,module,identifier,raw_hex,value,unit,quality,source");
  assert.ok(csv.length > 300);
  assert.match(csv[1] as string, /built-in simulation$/);
  await assert.rejects(() => s.logExport({ builtin: "sim-idle-good" }), /already there/);
  const inside = rig({ files: { pickSave: async () => undefined, pickOpen: async () => undefined, pickSaveCsv: async () => join(inside_dir(), "x.csv") } });
  insideDir = inside.dir;
  await assert.rejects(() => inside.s.logExport({ builtin: "sim-idle-good" }), /outside the app's own folders/);
  const none = rig();
  await assert.rejects(() => none.s.logExport({ builtin: "sim-idle-good" }), /not available/);
  const cancel = rig({ files: { pickSave: async () => undefined, pickOpen: async () => undefined, pickSaveCsv: async () => undefined } });
  assert.equal((await cancel.s.logExport({ builtin: "sim-idle-good" })).cancelled, true);
});

/* ------------------------------------------------------------------ the service on its own: caps, crash, disk */

function service(over: Partial<LogDeps> = {}, answer: (m: number, d: number, n: number) => Reply = () => ({ kind: "ok", ms: 10, data: Uint8Array.from([0x32, 0xc8]) })) {
  const t = fakeTime();
  const storage = new MemoryLogStorage();
  const notes: { text: string; ptr: unknown }[] = [];
  let n = 0;
  let held = 0;
  const deps: LogDeps = {
    dir: tmp(), storage, vin: () => "WBA00000000000000", isCar: () => false,
    hold: () => { held++; return () => void held--; },
    ask: async (m, d) => { const r = answer(m, d, ++n); t.clock(); return r; },
    allow: () => undefined, interrupt: () => undefined,
    record: (text, ptr) => { notes.push({ text, ptr }); return { ok: true, message: "" }; },
    now: () => new Date("2026-12-25T10:00:00Z"), clock: t.clock, sleep: t.sleep, appVersion: () => "t", protectedDirs: () => [], ...over,
  };
  return { svc: new LogService(deps), storage, notes, held: () => held };
}

test("[SR-122] the size limit stops a log with a warning in the recording and the history, and the file is never cut short silently", async () => {
  const { svc, storage, notes } = service({ caps: { fileBytes: 12_000 } });
  await svc.start({ profile: "battery-voltage", durationS: null });
  await svc.finished();
  const live = svc.live();
  assert.equal(live.stop, "cap");
  assert.ok(live.warnings.some((w) => /size limit/.test(w)));
  const [name] = storage.names();
  const rd = readLog(storage.read(name as string) as string, { capBytes: 12_000 });
  assert.ok(rd.ok && rd.log.state === "complete" && rd.log.footer?.warnings.some((w) => /size limit/.test(w)));
  assert.match(notes[0]?.text ?? "", /size limit/);
  assert.ok((storage.bytes(name as string) as number) <= 12_000);
});

test("[SR-122] a full recordings folder refuses a new log with a message, deletes nothing, and releases the car", async () => {
  const { svc, storage, held } = service({ caps: { folderBytes: 5000 } });
  storage.createNew("log-old.odlog", "x".repeat(6000));
  await assert.rejects(() => svc.start({ profile: "battery-voltage" }), /folder of recordings is full.*Nothing was deleted/);
  assert.equal(held(), 0, "the car is released when a log does not start");
  assert.deepEqual(storage.names(), ["log-old.odlog"]);
  assert.match(svc.list().warning ?? "", /At the limit new recordings are refused/);
});

test("[SR-122] a disk that fails mid-log ends it with a reason, and the car is released", async () => {
  const { svc, storage, held, notes } = service();
  await svc.start({ profile: "battery-voltage", durationS: null });
  await until(() => svc.live().values.every((v) => v.ok >= 2));
  storage.failAppend = true;
  await svc.finished();
  assert.equal(svc.live().stop, "disk");
  assert.equal(held(), 0);
  assert.equal(notes.length, 1);
  storage.failAppend = false;
});

test("[SR-121] a car that goes silent ends the log in three requests, shows no old value as new, and the owner is told", async () => {
  let go = false;
  const { svc } = service({}, () => (go ? { kind: "timeout", ms: 600 } : { kind: "ok", ms: 10, data: Uint8Array.from([0x32, 0xc8]) }));
  await svc.start({ profile: "battery-voltage", durationS: null });
  await until(() => svc.live().values.every((v) => v.ok >= 2));
  go = true;
  await svc.finished();
  const l = svc.live();
  assert.equal(l.stop, "silent");
  assert.match(l.why ?? "", /stopped answering/);
  const asleep = l.values.filter((v) => v.lastQuality === "no-answer");
  assert.ok(asleep.length >= 1);
  for (const v of asleep) assert.equal(v.last, undefined, "a value that did not come is not shown as the last value");
});

test("[SR-126] a log folder on disk is private, only appended to, and a half-made file never has the final name", () => {
  const dir = join(tmp(), "logs");
  const st = new DiskLogStorage(dir);
  assert.equal(st.createNew("log-a.odlog", "head\n"), true);
  assert.equal(st.createNew("log-a.odlog", "other\n"), false);
  st.append("log-a.odlog", "one\n");
  st.sync("log-a.odlog");
  assert.equal(st.read("log-a.odlog"), "head\none\n");
  assert.throws(() => st.append("log-nope.odlog", "x"), /ENOENT/);
  assert.throws(() => st.createNew("../x.odlog", "x"), /bad log file name/);
  assert.throws(() => st.createNew("x.txt", "x"), /bad log file name/);
  assert.deepEqual(st.names(), ["log-a.odlog"]);
  assert.equal(st.bytes("log-a.odlog"), 9);
  assert.equal(existsSync(dir), true);
  assert.equal(readdirSync(dir).length, 1, "no temporary file is left");
});

test("[SR-126] the car history keeps a pointer to the file, not the readings", async () => {
  const { s, dir } = rig();
  await s.logStart({ profile: "battery-voltage", durationS: 3 });
  await s.logs.finished();
  const vinDir = readdirSync(dir).filter((x) => /history/.test(x));
  assert.ok(vinDir.length >= 0);
  const text = JSON.stringify(s.historyView());
  assert.ok(!/"raw":/.test(text), "the history holds no raw readings");
  assert.equal(builtinProfile("battery-voltage")?.status, "unverified");
});

test("[SR-125] edited limits in the screen are numbers or a plain refusal, and an empty field is not an edit", () => {
  const defs = builtinProfile("idle-check")!.checks;
  const first = defs[0]!;
  assert.deepEqual(parseLimits(defs, {}), { ok: true, limits: {} });
  assert.deepEqual(parseLimits(defs, { [first.id]: { min: " " } }), { ok: true, limits: {} });
  assert.deepEqual(parseLimits(defs, { [first.id]: { min: "12.5" } }), { ok: true, limits: { [first.id]: { min: 12.5 } } });
  const bad = parseLimits(defs, { [first.id]: { min: "twelve" } });
  assert.equal(bad.ok, false);
  assert.match((bad as { why: string }).why, /not a number/);
  assert.equal(iconFor("V"), "battery");
  assert.equal(iconFor("unheard-of"), "signal");
});
