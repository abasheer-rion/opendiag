// Seams between the MVP (assisted job, clear, hard ceiling) and Expert (frame log, look channels, console, rules).
// Each test names one place where the two meet and asserts that neither side's guard was lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { block, eq, original, rig } from "../../sim/src/car-faults.ts";
import type { Rig } from "../../sim/src/car-faults.ts";
import { assistFor } from "../src/pro/assist-run.ts";
import { PRO_CHANNELS } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import type { ProSession } from "../src/pro/session.ts";

const START = { value: 1, name: "Sim Tester", ack: false, confirm: true };
const withRig = async (fn: (x: Rig) => Promise<void>) => {
  const x = rig({}, { session: { discover: async () => [], look: { clock: (() => { let t = 0; return () => (t += 1000); })(), sleep: async () => undefined } } });
  try {
    await fn(x);
  } finally {
    x.cleanup();
  }
};

/** Every entry point that reaches the car or the link, with arguments that would be fine if nothing else was going on. */
function everyCall(s: ProSession): [string, () => Promise<unknown>][] {
  return [
    ["scan", () => s.scanRead()],
    ["value read", () => s.valueRead(0x40, [0xf190])],
    ["probe", () => s.valueProbe(0x40, 0xf180, 0xf185)],
    ["fault record", () => s.faultRecord(0x40, "480A01")],
    ["coding view", () => s.codingView(0x40)],
    ["console", () => s.lookFrame(0x40, "3E 00")],
    ["find adapters", () => s.discover()],
    ["connect", () => s.connect("sim")],
    ["coding plan", () => s.codingPlan("drl-night-dim", 2)],
    ["coding apply", () => s.codingApply("nope", "Sim Tester")],
    ["coding undo", () => s.codingUndo("nope", "drl-night-dim")],
    ["clear run", () => s.clearRun("nope", "other")],
    ["leave stopped", () => s.leaveStopped({ confirm: true, understood: true })],
    ["recover", () => s.recover()],
  ];
}

test("[SR-015][SR-076] while an assisted job runs, every look, every other job and a reconnect turn away, and the job's own frames are the only writes", async () => {
  await withRig(async (x) => {
    const calls = everyCall(x.s);
    const replies: Promise<{ name: string; why: string }>[] = [];
    let held: boolean | undefined;
    let fired = false;
    x.link.faults = {
      hook: () => {
        if (fired || (assistFor(x.s) as unknown as { live?: { tracker: { current: string } } }).live?.tracker.current !== "write") return;
        fired = true;
        held = x.s.status().assistHeld;
        for (const [name, run] of calls) replies.push(run().then(() => ({ name, why: "" }), (e: unknown) => ({ name, why: e instanceof Error ? e.message : String(e) })));
        // A second job through the channel, as a double click or a second pane would make it.
        replies.push(handleProIpc(createProDispatcher(x.s), PRO_CHANNELS.assistStart, START).then((r) => ({ name: "second assisted job", why: r.ok ? "" : r.error })));
      },
    };
    const v = await assistFor(x.s).start(START);
    assert.equal(fired, true, "the calls were made in the middle of the write stage");
    assert.equal(held, true, "status says an assisted job holds the car, so the style switch is off");
    assert.equal(x.s.status().assistHeld, false, "and it says so no longer afterwards");
    for (const r of await Promise.all(replies)) assert.match(r.why, /assisted job|job is running/i, `${r.name} was turned away`);
    assert.equal(v.report?.end, "done");
    assert.equal(eq(block(x.s), original()), false, "the change landed once");
    assert.deepEqual(x.link.writes.map((w) => w.sid), [0x2e, 0x2e], "the canary and the real write, nothing else (no clear, no routine)");
  });
});

test("[SR-043] an assisted job does not begin while a scan, a read, a probe, a job or another window is holding the car, and the refusal leaves nothing half started", async () => {
  await withRig(async (x) => {
    const priv = x.s as unknown as { looking: boolean; scanning: boolean; active: unknown; lockView: () => unknown };
    for (const [flag, why] of [["looking", /read of data identifiers/], ["scanning", /scan is running/], ["active", /job is running/]] as const) {
      const before = x.link.requests;
      const was = priv[flag];
      (priv as Record<string, unknown>)[flag] = flag === "active" ? {} : true;
      await assert.rejects(assistFor(x.s).start(START), why, flag);
      (priv as Record<string, unknown>)[flag] = was;
      assert.equal(x.link.requests, before, `${flag}: nothing was sent`);
      assert.equal((await assistFor(x.s).view()).active, false, `${flag}: no job is shown as running`);
    }
    const lock = priv.lockView;
    priv.lockView = () => ({ state: "other", message: "Another Pro window is working on this car." });
    await assert.rejects(assistFor(x.s).start(START), /Another Pro window/);
    priv.lockView = lock;
    const v = await assistFor(x.s).start(START);
    assert.equal(v.report?.end, "done", "once the car is free the same job runs");
    // The answer (put back) is held to the same door.
    priv.looking = true;
    await assert.rejects(assistFor(x.s).answer("put-back"), /read of data identifiers/);
    priv.looking = false;
    assert.equal(eq(block(x.s), original()), false, "the refused answer put nothing back");
  });
});

test("Stop still works during an assisted job and the look channels stay shut until it has ended", async () => {
  await withRig(async (x) => {
    let fired = false;
    x.link.faults = {
      hook: () => {
        if (fired || (assistFor(x.s) as unknown as { live?: { tracker: { current: string } } }).live?.tracker.current !== "canary") return;
        fired = true;
        assert.equal(assistFor(x.s).stop().stopping, true);
      },
    };
    const v = await assistFor(x.s).start(START);
    assert.equal(fired, true);
    assert.notEqual(v.report?.end, "done");
    assert.notEqual(x.s.status().safeMode.state, "armed", "writing is off");
    assert.equal(x.s.status().assistHeld, false);
    await x.s.lookFrame(0x40, "3E 00");
  });
});

test("the frame log records the armed link's frames: writes marked as changes, unlock data hidden, chain intact", async () => {
  await withRig(async (x) => {
    await assistFor(x.s).start(START);
    const all = x.s.frames.all();
    const tx2e = all.filter((e) => e.dir === "tx" && e.hex.startsWith("2E"));
    assert.equal(tx2e.length, 2, "both writes are in the log");
    assert.ok(tx2e.every((e) => e.changes), "each is marked as a change");
    assert.ok(all.some((e) => e.dir === "rx" && e.decode.includes("write data")), "the answers are in the log too");
    for (const e of all.filter((q) => /^(27|67) /.test(q.hex))) assert.match(e.hex, /^(27|67) [0-9A-F]{2}( •+)?$/, "seed and key bytes never reach the log");
    assert.equal(x.s.frames.verify().ok, true);
    const read = x.s.logRead(0);
    assert.equal(read.chainOk, true);
    assert.ok(read.entries.length > 20, "reads are there too");
  });
});

test("a clear travels only through the armed link: the console and every look refuse the clear services, and the log marks the clear as a change", async () => {
  await withRig(async (x) => {
    const n = x.link.requests;
    for (const f of ["14 FF FF FF", "04", "31 01 FF 00", "11 01", "2E F1 90 00", "27 01", "10 03", "14 FF FF 33"]) {
      await assert.rejects(x.s.lookFrame(0x40, f), /look-frame/, f);
    }
    assert.equal(x.link.requests, n, "nothing was sent");
    const plan = await x.s.clearPlan({ kind: "module", address: 0x63 });
    const run = await x.s.clearRun(plan.id, "other");
    assert.ok(run.job.state !== undefined);
    const clears = x.link.writes.filter((w) => w.sid === 0x14);
    assert.ok(clears.length >= 1, "the clear went out");
    assert.ok(clears.every((w) => w.hex.startsWith("14ffffff") && w.target === 0x63), "all-codes, to the planned module only");
    const logged = x.s.frames.all().filter((e) => e.dir === "tx" && e.hex.startsWith("14"));
    assert.equal(logged.length, clears.length, "the log holds exactly the clears that went out");
    assert.ok(logged.every((e) => e.changes));
  });
});

test("Simple and Expert: the switch is off while an assisted job holds the car, and Expert is not drawn until it ends", () => {
  const ui = join(import.meta.dirname, "..", "pro-ui", "src");
  const sw = readFileSync(join(ui, "expert", "mode-switch.tsx"), "utf8");
  assert.match(sw, /s\?\.job \|\| s\?\.assistHeld/);
  const app = readFileSync(join(ui, "App.tsx"), "utf8");
  assert.match(app, /const shownMode: Mode = status\?\.assistHeld \? "simple" : mode;/);
  assert.match(app, /shownMode === "expert"/);
  assert.match(app, /<ModeSwitch mode=\{shownMode\}/);
  const job = readFileSync(join(ui, "AssistedJob.tsx"), "utf8");
  assert.match(job, /sending\.current/, "the double-click guard on start and answer");
});
