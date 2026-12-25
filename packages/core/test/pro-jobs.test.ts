import { test } from "node:test";
import assert from "node:assert/strict";
import { Busy, CheckFailed, JobRunner, NothingSent, cancelReason, VerifyMismatch, MemoryStorage, Vault, assertWritesEnabled, WritesNotEnabled, STAGE_MESSAGE, PRO_ADAPTERS, protectionOf, SIM_MODULES } from "../src/pro/index.ts";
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

test("[SR-005][SR-022] a verify mismatch after a write puts the change back", async () => {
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

test("[SR-022] an undo that fails is reported, never hidden", async () => {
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

test("[SR-023] the journal line is written before the step runs, and a broken journal stops the step", async () => {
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

test("[SR-054] a silent car ends the step by deadline", async () => {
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

test("[SR-010] refusal list: real cars, safety modules and unknown modules are refused", () => {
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

test("[SR-056] vault: saves, reads back, chains, and shows a tampered file as bad", async () => {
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

test("[SR-060][SR-062] vault: a disk that does not read back the same stops the save", async () => {
  const store = new MemoryStorage();
  store.write = (n, t) => void store.files.set(n, t.slice(0, -2));
  await assert.rejects(new Vault(store).save("fault-snapshot", "x", null, {}), /did not read back/);
});

test("a write step that already put its own change back ends as rolled-back, not changed", async () => {
  const { AlreadyRolledBack } = await import("../src/pro/index.ts");
  const rep = await new JobRunner().run({ id: "j", title: "t", steps: [{ id: "w", label: "w", kind: "write", run: async () => { throw new AlreadyRolledBack("put back"); } }] });
  assert.equal(rep.state, "rolled-back");
});

test("[SR-060] a damaged vault file is never overwritten, and no new save is trusted on top of it", async () => {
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

test("[SR-021] Cancel before the first write: stopped, says nothing was written, the step that was next is not left saying Waiting", async () => {
  const ac = new AbortController();
  const r = recorder();
  const rep = await new JobRunner().run({ id: "j", title: "t", steps: [r.step("a", "check", async () => { ac.abort(); }), r.step("w", "write")] }, { signal: ac.signal, log: r.log });
  assert.equal(rep.state, "aborted");
  assert.equal(rep.cancelled, true);
  assert.equal(rep.reason, "Stopped by you. Nothing was written to the car.");
  assert.deepEqual(rep.steps.map((s) => s.state), ["ok", "skipped"]);
  assert.ok(r.events.includes("cancel_honoured"), "the journal says Cancel was honoured");
});

test("[SR-021] Cancel after a write puts the saved copy back, and the result says so", async () => {
  const ac = new AbortController();
  const r = recorder();
  let value = "old";
  const rep = await new JobRunner().run(
    {
      id: "j",
      title: "t",
      steps: [
        r.step("w", "write", async () => { value = "new"; ac.abort(); }, async () => { value = "old"; }),
        r.step("v", "verify"),
      ],
    },
    { signal: ac.signal },
  );
  assert.equal(rep.state, "rolled-back");
  assert.equal(rep.cancelled, true);
  assert.equal(rep.reason, "Stopped by you after the change was written. The saved copy was put back and checked.");
  assert.equal(value, "old");
});

test("Cancel after a write that could not be put back says the car may hold the new value", async () => {
  const ac = new AbortController();
  const r = recorder();
  const rep = await new JobRunner().run(
    { id: "j", title: "t", steps: [r.step("w", "write", async () => { ac.abort(); }, async () => { throw new Error("no"); }), r.step("v", "verify")] },
    { signal: ac.signal },
  );
  assert.equal(rep.state, "rollback-failed");
  assert.equal(rep.cancelled, true);
  assert.match(rep.reason ?? "", /did not go back.*may hold the new value/);
});

test("Cancel after a write with no way back names what stays on the car", async () => {
  const ac = new AbortController();
  const r = recorder();
  const rep = await new JobRunner().run(
    { id: "j", title: "t", steps: [{ id: "c", label: "Clear codes", kind: "write", run: async () => { ac.abort(); } }, r.step("v", "verify")] },
    { signal: ac.signal },
  );
  assert.equal(rep.state, "changed");
  assert.equal(rep.cancelled, true);
  assert.match(rep.reason ?? "", /clear codes\) stays on the car and cannot be put back/);
});

test("a write step that sent nothing before Cancel leaves the job stopped with nothing changed, not 'changed'", async () => {
  const ac = new AbortController();
  const rep = await new JobRunner().run(
    { id: "j", title: "t", steps: [{ id: "c", label: "Clear", kind: "write", run: async () => { ac.abort(); throw new NothingSent("Stopped before the first module."); } }] },
    { signal: ac.signal },
  );
  assert.equal(rep.state, "aborted");
  assert.equal(rep.cancelled, true);
  assert.equal(rep.reason, "Stopped by you. Nothing was written to the car.");
});

test("[SR-091] a put-back job ignores Cancel once its write has started, finishes, and says Cancel came too late", async () => {
  const ac = new AbortController();
  const r = recorder();
  const rep = await new JobRunner().run(
    { id: "j", title: "t", steps: [r.step("w", "write", async () => { ac.abort(); r.sent.push("w"); }), r.step("v", "verify")] },
    { signal: ac.signal, finishOnceWriting: true },
  );
  assert.equal(rep.state, "done");
  assert.equal(rep.cancelIgnored, true);
  assert.equal(rep.cancelled, undefined);
  assert.deepEqual(rep.steps.map((s) => s.state), ["ok", "ok"]);
});

test("a put-back job still stops on Cancel before its write", async () => {
  const ac = new AbortController();
  const r = recorder();
  const rep = await new JobRunner().run(
    { id: "j", title: "t", steps: [r.step("a", "check", async () => { ac.abort(); }), r.step("w", "write")] },
    { signal: ac.signal, finishOnceWriting: true },
  );
  assert.equal(rep.state, "aborted");
  assert.deepEqual(r.sent, []);
});

test("Cancel pressed during the last step of a job that then finishes is reported as too late", async () => {
  const ac = new AbortController();
  const r = recorder();
  const rep = await new JobRunner().run({ id: "j", title: "t", steps: [r.step("a", "check", async () => { ac.abort(); })] }, { signal: ac.signal });
  assert.equal(rep.state, "done");
  assert.equal(rep.cancelIgnored, true);
});

test("every end state has a plain stopped message that never claims more than happened", () => {
  const steps = [{ id: "w", label: "Write", kind: "write" as const, state: "ok" as const, ms: 0 }];
  for (const st of ["aborted", "rolled-back", "rollback-failed", "changed"] as const) {
    const m = cancelReason(st, steps);
    assert.match(m, /^Stopped by you/);
    if (st === "aborted") assert.doesNotMatch(m, /put back|stays/);
  }
});
