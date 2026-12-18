import { test } from "node:test";
import assert from "node:assert/strict";
import { Busy, CheckFailed, JobRunner, VerifyMismatch, MemoryStorage, Vault, assertWritesEnabled, WritesNotEnabled, STAGE_MESSAGE, PRO_ADAPTERS, protectionOf, SIM_MODULES } from "../src/pro/index.ts";
import type { Job, JobLog, Step } from "../src/pro/index.ts";
import { loadModules } from "../src/vehicles.ts";

function recorder() {
  const sent: string[] = [];
  const events: string[] = [];
  const log: JobLog = { append: (_j, ev, d) => void events.push(ev + (d?.step ? `:${d.step}` : "")) };
  const step = (id: string, kind: Step["kind"], run?: () => Promise<string | void>, undo?: () => Promise<void>): Step => ({
    id,
    label: id,
    kind,
    run: run ?? (async () => void sent.push(id)),
    ...(undo ? { undo } : {}),
  });
  return { sent, events, log, step };
}

test("a failed check aborts and nothing after it runs", async () => {
  const r = recorder();
  const job: Job = {
    id: "j",
    title: "t",
    steps: [r.step("a", "check"), r.step("b", "check", async () => { throw new CheckFailed("battery low"); }), r.step("w", "write")],
  };
  const rep = await new JobRunner().run(job, { log: r.log });
  assert.equal(rep.state, "aborted");
  assert.equal(rep.reason, "battery low");
  assert.deepEqual(r.sent, ["a"]);
  assert.deepEqual(rep.steps.map((s) => s.state), ["ok", "failed", "skipped"]);
});

test("a verify mismatch after a write puts the change back", async () => {
  const r = recorder();
  let value = "old";
  const job: Job = {
    id: "j",
    title: "t",
    steps: [
      r.step("w", "write", async () => { value = "new"; }, async () => { value = "old"; }),
      r.step("v", "verify", async () => { throw new VerifyMismatch("read back differs"); }),
    ],
  };
  const rep = await new JobRunner().run(job, { log: r.log });
  assert.equal(rep.state, "rolled-back");
  assert.equal(value, "old");
  assert.deepEqual(rep.steps.map((s) => s.state), ["undone", "failed"]);
});

test("an undo that fails is reported, never hidden", async () => {
  const r = recorder();
  const job: Job = {
    id: "j",
    title: "t",
    steps: [r.step("w", "write", undefined, async () => { throw new Error("cannot restore"); }), r.step("v", "verify", async () => { throw new VerifyMismatch("x"); })],
  };
  const rep = await new JobRunner().run(job);
  assert.equal(rep.state, "rollback-failed");
  assert.equal(rep.steps[0]?.state, "undo-failed");
});

test("a change with no undo is reported as changed, not rolled back", async () => {
  const r = recorder();
  const rep = await new JobRunner().run({ id: "j", title: "t", steps: [r.step("w", "write"), r.step("v", "verify", async () => { throw new Error("x"); })] });
  assert.equal(rep.state, "changed");
});

test("the journal line is written before the step runs, and a broken journal stops the step", async () => {
  const order: string[] = [];
  const log: JobLog = { append: (_j, ev, d) => void order.push(ev + (d?.step ? `:${d.step}` : "")) };
  await new JobRunner().run({ id: "j", title: "t", steps: [{ id: "w", label: "w", kind: "write", run: async () => void order.push("RUN") }] }, { log });
  assert.ok(order.indexOf("step_start:w") < order.indexOf("RUN"));
  let ran = false;
  const bad: JobLog = { append: (_j, ev) => { if (ev === "step_start") throw new Error("disk full"); } };
  const rep = await new JobRunner().run({ id: "j", title: "t", steps: [{ id: "w", label: "w", kind: "write", run: async () => { ran = true; } }] }, { log: bad });
  assert.equal(ran, false);
  assert.notEqual(rep.state, "done");
});

test("a silent car ends the step by deadline", async () => {
  const rep = await new JobRunner().run({ id: "j", title: "t", steps: [{ id: "r", label: "read", kind: "read", run: () => new Promise(() => {}) }] }, { stepTimeoutMs: 20 });
  assert.equal(rep.state, "aborted");
  assert.match(rep.reason ?? "", /took longer/);
});

test("only one job runs at a time", async () => {
  const runner = new JobRunner();
  let release!: () => void;
  const first = runner.run({ id: "1", title: "t", steps: [{ id: "s", label: "s", kind: "read", run: () => new Promise<void>((r) => (release = r)) }] });
  await assert.rejects(runner.run({ id: "2", title: "t", steps: [] }), Busy);
  release();
  assert.equal((await first).state, "done");
  assert.equal((await runner.run({ id: "3", title: "t", steps: [] })).state, "done");
});

test("cancel works before the first write", async () => {
  const ac = new AbortController();
  const r = recorder();
  const rep = await new JobRunner().run(
    { id: "j", title: "t", steps: [r.step("a", "check", async () => { ac.abort(); }), r.step("w", "write")] },
    { signal: ac.signal },
  );
  assert.equal(rep.state, "aborted");
  assert.deepEqual(r.sent, []);
});

test("refusal list: real cars, safety modules and unknown modules are refused", () => {
  assert.throws(() => assertWritesEnabled(PRO_ADAPTERS.find((a) => a.id === "enet")!), (e) => e instanceof WritesNotEnabled && e.message === STAGE_MESSAGE);
  assert.doesNotThrow(() => assertWritesEnabled(PRO_ADAPTERS.find((a) => a.id === "sim")!));
  const rows = loadModules();
  for (const a of [0x01, 0x0d, 0x29, 0x2a, 0x30, 0x40]) assert.equal(protectionOf(a, rows, SIM_MODULES).protected, true, `0x${a.toString(16)}`);
  assert.equal(protectionOf(0x7a, rows, SIM_MODULES).protected, true, "unknown module");
  // Owner exception: the body module may be coded for lighting only. Clearing and other features stay refused.
  assert.equal(protectionOf(0x40, rows, SIM_MODULES, { kind: "code", category: "lighting" }).protected, false, "FEM lighting");
  assert.equal(protectionOf(0x40, rows, SIM_MODULES, { kind: "code", category: "comfort" }).protected, true, "FEM non-lighting");
  assert.equal(protectionOf(0x40, rows, SIM_MODULES, { kind: "clear" }).protected, true, "FEM clear");
  assert.equal(protectionOf(0x01, rows, SIM_MODULES, { kind: "code", category: "lighting" }).protected, true, "airbag lighting");
  for (const a of [0x12, 0x18, 0x63, 0x6b]) assert.equal(protectionOf(a, rows, SIM_MODULES).protected, false, `0x${a.toString(16)}`);
});

test("vault: saves, reads back, chains, and shows a tampered file as bad", async () => {
  const store = new MemoryStorage();
  const v = new Vault(store, () => new Date("2026-12-17T10:00:00Z"));
  const a = await v.save("fault-snapshot", "one", "VIN", { x: 1 });
  const b = await v.save("coding-backup", "two", "VIN", { y: 2 });
  assert.equal((await v.load(b.id)).prev, (await v.load(a.id)).sha);
  assert.deepEqual((await v.list()).map((m) => m.ok), [true, true]);
  const name = store.names()[0]!;
  store.write(name, store.read(name)!.replace('"x": 1', '"x": 9'));
  assert.deepEqual((await v.list()).map((m) => m.ok), [false, true]);
  await assert.rejects(v.load(a.id), /cannot be trusted/);
});

test("vault: a disk that does not read back the same stops the save", async () => {
  const store = new MemoryStorage();
  store.write = (n, t) => void store.files.set(n, t.slice(0, -2));
  await assert.rejects(new Vault(store).save("fault-snapshot", "x", null, {}), /did not read back/);
});

test("a write step that already put its own change back ends as rolled-back, not changed", async () => {
  const { AlreadyRolledBack } = await import("../src/pro/index.ts");
  const rep = await new JobRunner().run({ id: "j", title: "t", steps: [{ id: "w", label: "w", kind: "write", run: async () => { throw new AlreadyRolledBack("put back"); } }] });
  assert.equal(rep.state, "rolled-back");
});

test("a damaged vault file is never overwritten, and no new save is trusted on top of it", async () => {
  const store = new MemoryStorage();
  const v = new Vault(store);
  await v.save("fault-snapshot", "a", null, { n: 1 });
  await v.save("fault-snapshot", "b", null, { n: 2 });
  const second = store.names()[1]!;
  store.files.set(second, "{ not json");
  await assert.rejects(v.save("fault-snapshot", "c", null, { n: 3 }), /damaged file/);
  assert.equal(store.names().length, 2);
  assert.equal(store.files.get(second), "{ not json");
});
