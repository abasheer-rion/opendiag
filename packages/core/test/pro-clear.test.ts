import { test } from "node:test";
import assert from "node:assert/strict";
import { ClearingClient } from "../src/client-clear.ts";
import { DiagClient } from "../src/client.ts";
import { SimTransport, readOnly } from "../src/index.ts";
import { loadModules } from "../src/vehicles.ts";
import { ADAPTATIONS, JobRunner, armClear, MemoryStorage, PRO_ADAPTERS, PRO_CAR_VIN, STAGE_MESSAGE, Vault, planClear, proCar, readChecks, runClear } from "../src/pro/index.ts";
import type { ClearDeps, ProAdapter } from "../src/pro/index.ts";

const ADDRS = [0x01, 0x0d, 0x10, 0x12, 0x18, 0x29, 0x2a, 0x30, 0x40, 0x56, 0x60, 0x63, 0x64, 0x67, 0x78, 0x6b];
const rows = loadModules();

/** A made-up car that notes every clear it is sent. A subclass, so it is a simulator by what it is. */
class Spy extends SimTransport {
  clears: number[] = [];
  onClear: ((target: number) => void) | undefined;
  override async request(target: number, data: Uint8Array): Promise<Uint8Array> {
    const r = await super.request(target, data);
    if (data[0] === 0x14) {
      this.clears.push(target);
      this.onClear?.(target);
    }
    return r;
  }
}

function setup(adapter: ProAdapter = PRO_ADAPTERS[0]!) {
  const pc = proCar();
  const t = new Spy(pc.car);
  const deps: ClearDeps = {
    adapter,
    reader: new DiagClient(readOnly(t)),
    armer: { clear: (spec) => armClear(t, spec, { gapMs: 0, keepAliveMs: false }) },
    vault: new Vault(new MemoryStorage()),
    vin: PRO_CAR_VIN,
    rows,
    addresses: ADDRS,
    engine: 0x12,
  };
  return { pc, deps, runner: new JobRunner(), spy: t };
}

test("single clear of the engine: what cleared, what came back, what is permanent", async () => {
  const { deps, runner } = setup();
  const plan = await planClear(deps, { kind: "module", address: 0x12 });
  assert.equal(plan.refused, undefined);
  const run = await runClear(deps, runner, plan, { reason: "repair done" });
  assert.equal(run.job.state, "done");
  const dme = run.report!.modules.find((m) => m.address === 0x12)!;
  const by = Object.fromEntries(dme.codes.map((c) => [c.code, c.outcome]));
  assert.equal(by.P0301, "not-clearable"); // permanent emissions
  assert.equal(by.P0011, "came-back"); // cause still there
  assert.equal(by.P0171, "cleared");
  assert.equal(run.report!.adaptationsUntouched, true);
  const kinds = (await deps.vault.list()).map((m) => m.kind);
  assert.ok(kinds.includes("fault-snapshot") && kinds.includes("adaptations") && kinds.includes("clear-report"));
});

test("[SR-046] hard clear: protected modules are left alone and their codes listed", async () => {
  const { pc, deps, runner } = setup();
  const plan = await planClear(deps, { kind: "car" });
  assert.equal(plan.mode, "hard-clear");
  const protectedWithFaults = plan.modules.filter((m) => !m.willClear && m.faults.length > 0).map((m) => m.address);
  assert.deepEqual(protectedWithFaults.sort(), [0x29, 0x30]);
  const run = await runClear(deps, runner, plan, { reason: "repair done" });
  assert.equal(run.job.state, "done");
  const r = run.report!;
  assert.equal(r.modules.find((m) => m.address === 0x63)!.codes[0]!.outcome, "cleared");
  assert.equal(r.modules.find((m) => m.address === 0x29)!.state, "skipped");
  // The airbag-class modules really were not sent a clear.
  assert.equal(pc.car.ecus.get(0x29)!.faults.offline, undefined);
  const dsc = await new DiagClient(readOnly(new SimTransport(pc.car))).readUdsDtcs(0x29);
  assert.equal(dsc.length, 1);
  assert.ok(r.counts.skipped >= 2 && r.counts.cleared >= 2 && r.counts["came-back"] === 1);
});

test("[SR-046] clearing a safety module on its own is refused in the plan", async () => {
  const { deps } = setup();
  for (const a of [0x01, 0x29, 0x30, 0x40]) {
    const p = await planClear(deps, { kind: "module", address: a });
    assert.ok(p.refused, `0x${a.toString(16)}`);
  }
});

test("precheck: low battery aborts before anything is cleared", async () => {
  const { pc, deps, runner } = setup();
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  pc.state.volts = 11.9;
  const run = await runClear(deps, runner, plan, { reason: "x" });
  assert.equal(run.job.state, "aborted");
  assert.match(run.job.reason ?? "", /too low/);
  assert.equal((await deps.vault.list()).length, 0);
  assert.equal((await new DiagClient(readOnly(new SimTransport(pc.car))).readUdsDtcs(0x63)).length, 1);
});

test("[SR-033] precheck: ignition off, engine running, car moving each abort", async () => {
  for (const [mut, re] of [
    [(p: ReturnType<typeof proCar>) => p.setIgnition(false), /did not answer/],
    [(p: ReturnType<typeof proCar>) => void (p.state.rpm = 800), /Running/],
    [(p: ReturnType<typeof proCar>) => void (p.state.speed = 30), /moving/],
  ] as const) {
    const { pc, deps, runner } = setup();
    const plan = await planClear(deps, { kind: "module", address: 0x63 });
    mut(pc);
    const run = await runClear(deps, runner, plan, { reason: "x" });
    assert.equal(run.job.state, "aborted");
    assert.match(run.job.reason ?? "", re);
  }
});

test("a real-car adapter is refused with the stage message and sends nothing", async () => {
  const { pc, deps, runner } = setup(PRO_ADAPTERS.find((a) => a.id === "enet")!);
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  const run = await runClear(deps, runner, plan, { reason: "x" });
  assert.equal(run.job.state, "aborted");
  assert.equal(run.job.reason, STAGE_MESSAGE);
  assert.equal((await new DiagClient(readOnly(new SimTransport(pc.car))).readUdsDtcs(0x63)).length, 1);
});

test("a changed car since the review stops the clear", async () => {
  const { pc, deps, runner } = setup();
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  pc.car.ecus.get(0x63)!.cfg.dtcs = [];
  const run = await runClear(deps, runner, plan, { reason: "x" });
  assert.equal(run.job.state, "aborted");
  assert.match(run.job.reason ?? "", /changed since/);
});

test("[SR-050] a silent module is never reported as cleared", async () => {
  const { pc, deps, runner } = setup();
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  // The module takes the clear, then goes quiet for the read-back: the 3 reads after it are silent.
  const e = pc.car.ecus.get(0x63)!;
  const orig = e.handle.bind(e);
  let cleared = false;
  e.handle = (req) => {
    if (req[0] === 0x14) cleared = true;
    return cleared && req[0] === 0x19 ? undefined : orig(req);
  };
  const run = await runClear(deps, runner, plan, { reason: "x" });
  assert.equal(run.report!.modules[0]!.codes[0]!.outcome, "did-not-answer");
  assert.equal(run.report!.counts.cleared, 0);
});

test("adaptations are saved and a clear does not touch them", async () => {
  const { deps, runner } = setup();
  const plan = await planClear(deps, { kind: "module", address: 0x18 });
  assert.ok(plan.refused, "nothing stored in the gearbox, so nothing to clear");
  const p2 = await planClear(deps, { kind: "car" });
  const run = await runClear(deps, runner, p2, { reason: "x" });
  const saved = (await deps.vault.list()).filter((m) => m.kind === "adaptations").length;
  assert.equal(saved, ADAPTATIONS.length);
  assert.equal(run.report!.adaptationsUntouched, true);
});

test("readChecks marks unreadable as red, never green", async () => {
  const pc = proCar();
  pc.setIgnition(false);
  const tiles = await readChecks(new DiagClient(readOnly(new SimTransport(pc.car))), 0x12);
  assert.ok(tiles.every((t) => !t.ok));
});

test("a clear refused by the reader transport cannot happen: the reader link blocks 0x14", async () => {
  const { deps } = setup();
  await assert.rejects(new ClearingClient(deps.reader.transport).clearUdsDtcs(0x63));
});

test("[SR-050] a module that refuses the clear is never summarised as 'All clear'", async () => {
  const { pc, deps, runner } = setup();
  const plan = await planClear(deps, { kind: "car" });
  const e = pc.car.ecus.get(0x63)!;
  const orig = e.handle.bind(e);
  e.handle = (req) => (req[0] === 0x14 ? Uint8Array.of(0x7f, 0x14, 0x22) : orig(req));
  const run = await runClear(deps, runner, plan, { reason: "x" });
  const m = run.report!.modules.find((x) => x.address === 0x63)!;
  assert.equal(m.state, "refused");
  assert.ok(m.codes.length > 0 && m.codes.every((c) => c.outcome === "refused"));
  assert.ok(run.report!.counts.refused > 0);
  assert.notEqual(run.report!.headline, "All clear");
});

test("a plan that names a read-only module is stopped before anything is sent", async () => {
  const { pc, deps, runner } = setup();
  const plan = await planClear(deps, { kind: "car" });
  const forged = { ...plan, modules: plan.modules.map((m) => (m.address === 0x29 ? { ...m, willClear: true } : m)) };
  const run = await runClear(deps, runner, forged, { reason: "x" });
  assert.equal(run.job.state, "aborted");
  assert.equal(pc.car.ecus.get(0x29)!.handle(Uint8Array.of(0x19, 0x02, 0xff))?.length! > 2, true);
});

test("[SR-052] Cancel during a clear stops the modules that are left, and says what stays cleared", async () => {
  const { deps, runner, spy } = setup();
  const plan = await planClear(deps, { kind: "car" });
  const ac = new AbortController();
  // Cancel is pressed right after the first module has been cleared.
  spy.onClear = () => ac.abort();
  const run = await runClear({ ...deps, signal: ac.signal } as ClearDeps, runner, plan, { reason: "x" });
  assert.equal(spy.clears.length, 1, "only the first module was sent a clear");
  assert.equal(run.job.state, "changed");
  assert.equal(run.job.cancelled, true);
  assert.match(run.job.reason ?? "", /^Stopped by you\. What was already sent \(clear, one module at a time\) stays on the car/);
  assert.ok(plan.modules.filter((m) => m.willClear).length > 1, "there were more modules to clear than were sent one");
  assert.equal(run.report, undefined);
});

test("[SR-052] Cancel pressed before the first module of a clear sends nothing and reports a stop with nothing changed", async () => {
  const { deps, runner, spy } = setup();
  const plan = await planClear(deps, { kind: "car" });
  const ac = new AbortController();
  let inClear = false;
  const log = { append: (_j: string, ev: string, d?: Record<string, unknown>) => { if (ev === "step_start" && d?.step === "clear") { inClear = true; ac.abort(); } } };
  const run = await runClear({ ...deps, signal: ac.signal, log } as ClearDeps, runner, plan, { reason: "x" });
  assert.equal(inClear, true);
  assert.equal(spy.clears.length, 0);
  assert.equal(run.job.state, "aborted");
  assert.equal(run.job.reason, "Stopped by you. Nothing was written to the car.");
});
