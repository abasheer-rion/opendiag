import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOG_CAP_BYTES, MemoryLogStorage, readLog } from "../../core/src/pro/index.ts";
import type { LogStorage } from "../../core/src/pro/index.ts";
import { IpcRejected, parseLogOpen } from "../src/pro/contract.ts";
import { ProSession } from "../src/pro/session.ts";
import { LogService } from "../src/pro/logging.ts";
import type { LogDeps } from "../src/pro/logging.ts";
import { DiskLogStorage } from "../src/pro/log-disk.ts";

/* Independent review of sensor logging (pro-logging): hostile files in the logs folder, hostile profile file, interplay with other work on the car. */

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "pro-logrev-"));
  dirs.push(d);
  return d;
};
function fakeTime(jump?: { at: number; by: number }) {
  let now = 0;
  let slept = 0;
  return {
    clock: () => (jump && slept >= jump.at ? now - jump.by : now),
    sleep: async (ms: number) => {
      await new Promise<void>((r) => setImmediate(r));
      now += ms;
      slept++;
    },
  };
}
const rig = (look = fakeTime()) => {
  const dir = tmp();
  const s = new ProSession(dir, { look });
  return { s, dir };
};

test("[SR-129] review: a link, a pipe, a huge file or a bad header in the logs folder never takes the list down, is never followed, and is never read into memory", async () => {
  const { s, dir } = rig();
  await s.logStart({ profile: "battery-voltage", durationS: 4 });
  await s.logs.finished();
  const logs = join(dir, "logs");
  const [real] = readdirSync(logs) as [string];
  const outside = join(tmp(), "outside.odlog");
  writeFileSync(outside, readFileSync(join(logs, real)));
  symlinkSync(outside, join(logs, "log-zz-link.odlog"));
  execFileSync("mkfifo", [join(logs, "log-zz-pipe.odlog")]);
  writeFileSync(join(logs, "log-zz-big.odlog"), "");
  truncateSync(join(logs, "log-zz-big.odlog"), LOG_CAP_BYTES + 5 * 1024 * 1024);
  writeFileSync(join(logs, "log-zz-hostile.odlog"), `${JSON.stringify({ format: "opendiag.log/1", kind: "header", session: "x", signals: [null] })}\n`);
  mkdirSync(join(logs, "log-zz-dir.odlog"));
  const list = s.logList();
  assert.deepEqual(list.recordings.map((r) => r.file), [real]);
  const said = list.problems.join("\n");
  assert.match(said, /log-zz-big\.odlog is larger than a recording can be/);
  assert.match(said, /log-zz-hostile\.odlog could not be read as a recording/);
  assert.doesNotMatch(said, /log-zz-link|log-zz-pipe|log-zz-dir/, "a link, a pipe and a folder are not recordings at all");
  for (const f of ["log-zz-link.odlog", "log-zz-pipe.odlog", "log-zz-dir.odlog", "log-zz-big.odlog", "log-zz-hostile.odlog"]) assert.throws(() => s.logOpen({ file: f }), IpcRejected, f);
  await assert.rejects(() => s.logExport({ file: "log-zz-link.odlog" }), IpcRejected);
  // A file written in the middle of a log's own folder by someone else is not appended to through a link either.
  const st = new DiskLogStorage(logs);
  assert.equal(st.read("log-zz-link.odlog"), undefined);
  assert.equal(st.bytes("log-zz-link.odlog"), undefined);
  assert.throws(() => st.append("log-zz-link.odlog", "x"), /ELOOP|ENOENT|EMLINK/);
  assert.equal(readFileSync(outside, "utf8"), readFileSync(join(logs, real), "utf8"), "the file the link pointed at was not changed");
  assert.equal(st.read("log-zz-big.odlog"), undefined, "a file past the size limit is not read");
  assert.equal(st.read("log-..odlog"), undefined);
  assert.doesNotThrow(() => st.names());
});

test("[SR-127] review: a profile file that is a link, a pipe or a folder is not read, and says so", () => {
  const { s, dir } = rig();
  const target = join(tmp(), "p.json");
  writeFileSync(target, "[]");
  symlinkSync(target, join(dir, "log-profiles.json"));
  assert.match(s.logProfiles().problems.join(), /not a plain file/);
  rmSync(join(dir, "log-profiles.json"));
  execFileSync("mkfifo", [join(dir, "log-profiles.json")]);
  assert.match(s.logProfiles().problems.join(), /not a plain file/);
  rmSync(join(dir, "log-profiles.json"));
  mkdirSync(join(dir, "log-profiles.json"));
  assert.match(s.logProfiles().problems.join(), /not a plain file/);
});

test("[SR-133] review: a recording name from the window can only be a plain name in the logs folder", () => {
  for (const f of ["../log-a.odlog", "log-a/../../x.odlog", "log-a.odlog\0.txt", "log-a.odlog/", "/etc/passwd", "log-%2e%2e%2fx.odlog", "log-a\\..\\x.odlog", "LOG-a.odlog", "log-a.ODLOG", " log-a.odlog", `log-${"a".repeat(130)}.odlog`]) assert.throws(() => parseLogOpen({ file: f }), IpcRejected, JSON.stringify(f));
  const st = new MemoryLogStorage();
  assert.equal(st.read("../x"), undefined);
});

test("[SR-128] review: a log never reads a recording past the size limit into memory", async () => {
  const dir = tmp();
  let reads = 0;
  const inner = new MemoryLogStorage();
  inner.createNew("log-zz-big.odlog", "x");
  const storage: LogStorage = {
    createNew: (n, t) => inner.createNew(n, t), append: (n, t) => inner.append(n, t), names: () => inner.names(), sync: () => undefined,
    bytes: (n) => (n === "log-zz-big.odlog" ? LOG_CAP_BYTES + 2 * 1024 * 1024 : inner.bytes(n)),
    read: (n) => (reads++, inner.read(n)),
  };
  const deps: LogDeps = { dir, storage, vin: () => "v", isCar: () => false, hold: () => () => undefined, ask: async () => ({ kind: "timeout", ms: 1 }), allow: () => undefined, interrupt: () => undefined, record: () => ({ ok: true, message: "" }), now: () => new Date("2026-12-25T10:00:00Z"), clock: () => 0, sleep: async () => undefined, appVersion: () => "t", protectedDirs: () => [] };
  const svc = new LogService(deps);
  assert.throws(() => svc.open({ file: "log-zz-big.odlog" }), /larger than a recording can be/);
  assert.equal(reads, 0, "the file was not read");
  assert.match(svc.list().problems.join(), /larger than a recording can be/);
  assert.equal(reads, 0, "the list did not read it either");
});

test("[SR-128] review: a log yields to an assisted job and to an armed link, and nothing else can start while it runs", async () => {
  const { s } = rig();
  s.holdForAssist(true);
  await assert.rejects(() => s.logStart({ profile: "battery-voltage", durationS: 3 }), /assisted job/);
  s.holdForAssist(false);
  await s.logStart({ profile: "battery-voltage", durationS: 60 });
  assert.throws(() => s.assistGate(), /read of data identifiers is running/);
  await assert.rejects(() => s.connect("sim"), /running/);
  // An armed link appearing while the log runs ends the log at its next request, with the reason "another job".
  (s as unknown as { armedLink: unknown }).armedLink = { armed: true, end: () => undefined, disarm: () => undefined };
  await s.logs.finished();
  assert.equal(s.logLive().stop, "job");
  await assert.rejects(() => s.logStart({ profile: "battery-voltage", durationS: 3 }), /Writing is armed/);
  (s as unknown as { armedLink: unknown }).armedLink = undefined;
  await s.logStart({ profile: "battery-voltage", durationS: 3 });
  await s.logs.finished();
  assert.equal(s.logLive().stop, "done");
});

test("[SR-128] review: switching Real car mode on or off while a log runs changes nothing it sends: every frame is still one read, to a listed module", async () => {
  const t = fakeTime();
  const dir = tmp();
  const { proCar } = await import("../../core/src/pro/index.ts");
  const { SimTransport } = await import("../../core/src/index.ts");
  const pc = proCar();
  const s = new ProSession(dir, { look: t, openCar: () => new SimTransport(pc.car) });
  await s.connect("enet", "127.0.0.1");
  const before = s.logRead(0).entries.length;
  await s.logStart({ profile: "idle-check", durationS: 30 });
  let sent = 0;
  for (let i = 0; i < 5; i++) {
    try {
      s.setRealCar(i % 2 === 0, true);
    } catch {
      // Refusing is fine: the point is that it sends nothing.
    }
    await new Promise((r) => setImmediate(r));
    sent++;
  }
  await s.logs.finished();
  assert.ok(sent > 0);
  const tx = s.logRead(0).entries.slice(before).filter((e) => e.dir === "tx");
  assert.ok(tx.length > 10);
  for (const e of tx) {
    assert.equal(e.changes, false, e.decode);
    assert.match(e.decode, /^read data D[12][0-9A-F]{2}$/, e.decode);
  }
});

test("[SR-128] review: a wall clock or a monotonic clock that steps back during a log ends it as it would anyway, never as a failed disk, and the file reads whole", async () => {
  const { s, dir } = rig(fakeTime({ at: 12, by: 4000 }));
  await s.logStart({ profile: "battery-voltage", durationS: 10 });
  await s.logs.finished();
  const l = s.logLive();
  assert.notEqual(l.stop, "disk");
  const [f] = readdirSync(join(dir, "logs"));
  const r = readLog(readFileSync(join(dir, "logs", f as string), "utf8"));
  assert.ok(r.ok && r.log.state === "complete", r.ok ? r.log.problems.join() : r.why);
  let last = -1;
  if (r.ok) for (const x of r.log.samples) {
    assert.ok(x.ms >= last);
    last = x.ms;
  }
});

test("[SR-131] review: the Logging screen can only call the logging channels, and the replay and live views cannot be mistaken for each other", () => {
  const ui = readFileSync(new URL("../pro-ui/src/Logging.tsx", import.meta.url), "utf8");
  const calls = [...ui.matchAll(/\bapi\.(\w+)/g)].map((m) => m[1]);
  assert.ok(calls.length > 5);
  for (const c of calls) assert.match(c as string, /^log(Profiles|Start|Stop|Live|List|Open|Export)$/, c);
  assert.doesNotMatch(ui, /style=\{/);
});

test("[SR-128] review: another Pro window taking the car while a log runs ends the log, and a log does not start while another window holds it", async () => {
  const other = { state: "other", message: "Another Pro window holds this car." };
  let setLock: ((v: unknown) => void) | undefined;
  let steps = 0;
  // The other window arrives after a fixed number of frames, not after a real-time wait, so the result cannot depend on how fast the machine is.
  const base = fakeTime();
  const look = {
    clock: base.clock,
    sleep: async (ms: number) => {
      await base.sleep(ms);
      if (++steps === 3) setLock?.(other);
    },
  };
  const { s } = rig(look);
  setLock = (v) => ((s as unknown as { lockView: () => unknown }).lockView = () => v);
  setLock(other);
  await assert.rejects(() => s.logStart({ profile: "battery-voltage", durationS: 3 }), /Another Pro window/);
  setLock({ state: "free", message: "" });
  await s.logStart({ profile: "battery-voltage", durationS: 120 });
  await s.logs.finished();
  const l = s.logLive();
  assert.equal(l.stop, "job");
  assert.ok(l.elapsedMs < 120_000);
});

test("[SR-128] review: whatever goes wrong at the end of a log, the run ends with a reason, the car is released and nothing is left unhandled", async () => {
  const dir = tmp();
  let held = 0;
  const deps: LogDeps = {
    dir, storage: new MemoryLogStorage(), vin: () => "v", isCar: () => false, hold: () => (held++, () => void held--), ask: async () => ({ kind: "ok", ms: 5, data: Uint8Array.from([0x32, 0xc8]) }), allow: () => undefined, interrupt: () => undefined,
    record: () => {
      throw new Error("the history broke");
    },
    now: () => new Date("2026-12-25T10:00:00Z"), clock: (() => { let n = 0; return () => (n += 10); })(), sleep: async () => undefined, appVersion: () => "t", protectedDirs: () => [],
  };
  const svc = new LogService(deps);
  await svc.start({ profile: "battery-voltage", durationS: 2 });
  await svc.finished();
  assert.equal(svc.running, false);
  assert.equal(held, 0, "the car is released");
  assert.ok(svc.live().stop, "it ended with a reason");
});
