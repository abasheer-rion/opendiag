import { test } from "node:test";
import assert from "node:assert/strict";
import { DiagClient } from "../src/client.ts";
import { SimTransport, readOnly } from "../src/index.ts";
import { loadModules } from "../src/vehicles.ts";
import {
  CLEAR_ALL_CODES, CLEAR_CANNOT_UNDO, CLEAR_EMISSIONS_GROUP, BackupMirror, Disarmed, JobRunner, MemoryStorage, PRO_ADAPTERS, PRO_CAR_VIN, Vault,
  arm, armClear, changeSpec, checkFrame, clearBlockedReason, clearSpec, planClear, proCar, runClear,
} from "../src/pro/index.ts";
import type { ClearDeps, Grant } from "../src/pro/index.ts";

const ADDRS = [0x01, 0x0d, 0x10, 0x12, 0x18, 0x29, 0x2a, 0x30, 0x40, 0x56, 0x60, 0x63, 0x64, 0x67, 0x78, 0x6b];
const rows = loadModules();
const clearFrame = (group = CLEAR_ALL_CODES) => Uint8Array.of(0x14, (group >> 16) & 0xff, (group >> 8) & 0xff, group & 0xff);
const grantFor = (targets: number[], expiresAt = 1000): Grant => ({ ...clearSpec(targets, () => undefined), expiresAt });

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

function setup(o: { mirror?: BackupMirror; volts?: boolean } = {}) {
  const pc = proCar();
  const t = new Spy(pc.car);
  const armed: ReturnType<typeof armClear>[] = [];
  const deps: ClearDeps = {
    adapter: PRO_ADAPTERS[0]!,
    reader: new DiagClient(readOnly(t)),
    armer: {
      clear: (spec) => {
        const a = armClear(t, spec, { gapMs: 0, keepAliveMs: false, kind: "simulator", ...(o.volts ? { volts: { target: 0x12, minVolts: 12, sagVolts: 0.5 } } : {}) });
        armed.push(a);
        return a;
      },
    },
    ...(o.mirror ? { mirror: o.mirror } : {}),
    vault: new Vault(new MemoryStorage()),
    vin: PRO_CAR_VIN,
    rows,
    addresses: ADDRS,
    engine: 0x12,
  };
  return { pc, t, deps, runner: new JobRunner(), armed };
}

/* ------------------------------------------------------------------ the ceiling's own list for clearing */

test("[SR-049] clear: refused with no clear permission, for every module, and a write permission does not carry one", () => {
  const writeGrant: Grant = { ...changeSpec(0x40, new Map([[0x3000, Uint8Array.of(1, 2, 3, 4)]]), new Map([[0x3000, Uint8Array.of(1, 3, 3, 4)]]), "sim-key"), expiresAt: 1000 };
  for (let a = 0; a < 0x100; a++) {
    assert.equal(checkFrame(a, clearFrame(), undefined, 0).ok, false, `no grant 0x${a.toString(16)}`);
    assert.equal(checkFrame(a, clearFrame(), writeGrant, 0).ok, false, `write grant 0x${a.toString(16)}`);
  }
});

test("[SR-049] clear: only the listed modules, only the all-codes group, never the emissions group, never narrower, never after the time", () => {
  const g = grantFor([0x63, 0x64]);
  assert.equal(checkFrame(0x63, clearFrame(), g, 0).ok, true);
  assert.equal(checkFrame(0x64, clearFrame(), g, 999).ok, true);
  const no = (t: number, f: Uint8Array, now = 0) => checkFrame(t, f, g, now);
  assert.equal(no(0x12, clearFrame()).ok, false, "a module that is not listed");
  assert.equal(no(0x29, clearFrame()).ok, false);
  const emissions = no(0x63, clearFrame(CLEAR_EMISSIONS_GROUP));
  assert.equal(emissions.ok, false);
  if (!emissions.ok) assert.equal(emissions.reason, "emissions-hidden");
  assert.equal(no(0x63, clearFrame(0x000000)).ok, false, "a narrower group");
  assert.equal(no(0x63, clearFrame(0x123456)).ok, false);
  assert.equal(no(0x63, Uint8Array.of(0x14, 0xff, 0xff)).ok, false, "too short");
  assert.equal(no(0x63, Uint8Array.of(0x14, 0xff, 0xff, 0xff, 0x00)).ok, false, "too long");
  assert.equal(no(0x63, clearFrame(), 1000).ok, false, "time ran out");
  assert.equal(no(0x63, clearFrame(), Number.NaN).ok, false, "a clock that is not a number counts as run out");
  // A clear permission lets nothing else through: not a write, not an unlock, not a routine, not a reset.
  for (const f of [Uint8Array.of(0x2e, 0x30, 0x00, 1, 2, 3, 4), Uint8Array.of(0x27, 0x02, 1, 2), Uint8Array.of(0x31, 1, 2, 3), Uint8Array.of(0x11, 0x01), Uint8Array.of(0x10, 0x03)]) {
    assert.equal(no(0x63, f).ok, false, `0x${f[0]!.toString(16)}`);
  }
});

test("clear: the permission is built from its own list and refuses safety modules, unknown modules and nothing", () => {
  const blocked = (a: number) => clearBlockedReason(a, rows, new Set());
  for (const a of [0x01, 0x29, 0x30, 0x40]) assert.ok(blocked(a), `0x${a.toString(16)} is blocked`);
  assert.equal(blocked(0x63), undefined);
  assert.throws(() => clearSpec([0x63, 0x29], blocked), /may never be cleared/);
  assert.throws(() => clearSpec([], blocked), /Nothing to clear/);
  assert.throws(() => clearSpec([0x1_0000], blocked), /does not exist/);
  const ok = clearSpec([0x63, 0x63, 0x64], blocked);
  assert.deepEqual([...ok.clear!.targets].sort((a, b) => a - b), [0x63, 0x64]);
  assert.equal(ok.dids.size, 0);
  assert.equal(ok.security, "none", "no unlock is ever part of a clear");
});

/* ------------------------------------------------------------------ the armed link for clearing */

test("armed clear: each module once, never a write, and nothing at all after it is switched off", async () => {
  const t = new Spy(proCar().car);
  const a = armClear(t, clearSpec([0x63, 0x64], () => undefined), { gapMs: 0, keepAliveMs: false });
  await a.request(0x63, clearFrame());
  assert.equal(a.status().writes, 1);
  await assert.rejects(a.request(0x63, clearFrame()), Disarmed, "a second clear to the same module is never sent");
  assert.deepEqual(t.clears, [0x63]);
  assert.equal(a.armed, false, "a refused frame switches writing off");
  await assert.rejects(a.request(0x64, clearFrame()), Disarmed, "after the switch-off nothing can clear, and there is no put-back for a clear");
  assert.deepEqual(t.clears, [0x63]);
  a.end();
});

test("[SR-049] armed clear: a write permission cannot clear, a clear permission cannot write, and Stop ends it at once", async () => {
  const t = new Spy(proCar().car);
  const writeSpec = changeSpec(0x6b, new Map([[0x5000, Uint8Array.of(1, 2)]]), new Map([[0x5000, Uint8Array.of(1, 3)]]), "none");
  assert.throws(() => armClear(t, writeSpec), /Nothing to clear/);
  assert.throws(() => arm(t, clearSpec([0x63], () => undefined)), /cannot also clear/);
  assert.throws(() => armClear(t, { ...clearSpec([0x63], () => undefined), dids: writeSpec.dids }), /cannot also write/);
  const a = armClear(t, clearSpec([0x63, 0x64], () => undefined), { gapMs: 0, keepAliveMs: false });
  a.disarm("owner");
  await assert.rejects(a.request(0x63, clearFrame()), Disarmed);
  assert.equal(t.clears.length, 0);
  assert.equal(a.status().scope, "clear");
});

test("armed clear: a battery that is low or cannot be read stops the clear before it is sent", async () => {
  const pc = proCar();
  const t = new Spy(pc.car);
  const o = { gapMs: 0, keepAliveMs: false as const, volts: { target: 0x12, minVolts: 12, sagVolts: 0.5 } };
  pc.state.volts = 11.0;
  const low = armClear(t, clearSpec([0x63], () => undefined), o);
  await assert.rejects(low.request(0x63, clearFrame()), (e: unknown) => e instanceof Disarmed && /battery fell to 11\.0 V/.test(e.plain));
  assert.equal(low.status().cause, "battery");
  const dead = armClear(t, clearSpec([0x64], () => undefined), { ...o, volts: { ...o.volts, target: 0x77 } });
  await assert.rejects(dead.request(0x64, clearFrame()), (e: unknown) => e instanceof Disarmed && /could not be read/.test(e.plain));
  assert.equal(t.clears.length, 0);
});

/* ------------------------------------------------------------------ the clear job */

test("[SR-050] clear job: the 'cannot be undone' wording is in the plan and shown at arm time, and a good run clears through the armed link", async () => {
  const { deps, runner, armed, t } = setup();
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  assert.equal(plan.cannotUndo, CLEAR_CANNOT_UNDO);
  assert.ok(plan.lines.includes(CLEAR_CANNOT_UNDO));
  assert.match(CLEAR_CANNOT_UNDO, /cannot be undone/);
  const details: string[] = [];
  const run = await runClear(deps, runner, plan, { reason: "x", onStep: (s) => void (s.id === "arm" && s.detail && details.push(s.detail)) });
  assert.equal(run.job.state, "done");
  assert.deepEqual(t.clears, [0x63]);
  assert.equal(armed.length, 1);
  assert.equal(armed[0]!.status().state, "ended", "the armed link stops existing when the job is over");
  assert.ok(details.some((d) => d.startsWith(CLEAR_CANNOT_UNDO)), "the arm step says it in full");
  const arm = run.job.steps.find((s) => s.id === "arm")!;
  assert.match(arm.label, /cannot be undone/);
  assert.ok(run.job.steps.findIndex((s) => s.id === "arm") < run.job.steps.findIndex((s) => s.id === "clear"));
});

test("[SR-046] clear job: a plan that was altered to include a safety module is never armed, and nothing reaches the car", async () => {
  const { deps, runner, t, armed } = setup();
  const plan = await planClear(deps, { kind: "car" });
  const forged = { ...plan, modules: plan.modules.map((m) => (m.address === 0x29 || m.address === 0x30 ? { ...m, willClear: true } : m)) };
  const run = await runClear(deps, runner, forged, { reason: "x" });
  assert.equal(run.job.state, "aborted");
  assert.deepEqual(t.clears, []);
  assert.equal(armed.length, 0, "no armed link was even made");
});

test("[SR-051] clear job: the snapshot is read twice, saved, read back and copied outside the vault before anything is cleared", async () => {
  const mirrorStore = new MemoryStorage();
  const { deps, runner, t } = setup({ mirror: new BackupMirror(mirrorStore) });
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  const run = await runClear(deps, runner, plan, { reason: "x" });
  assert.equal(run.job.state, "done");
  assert.match(run.job.steps.find((s) => s.id === "backup")!.detail ?? "", /Read twice.*outside the vault/);
  assert.equal(t.clears.length, 1);
  const copies = await new BackupMirror(mirrorStore).list();
  assert.equal(copies.length, 1);
  assert.equal(copies[0]!.ok, true);
  assert.ok((await deps.vault.list()).some((m) => m.kind === "fault-snapshot"));
});

test("[SR-051] clear job: codes that change between the two reads mean no trusted snapshot, so nothing is cleared", async () => {
  const { pc, deps, runner, t } = setup();
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  const log = { append: (_j: string, ev: string, d?: Record<string, unknown>) => { if (ev === "step_start" && d?.step === "backup") pc.car.ecus.get(0x63)!.cfg.dtcs = []; } };
  const run = await runClear({ ...deps, log }, runner, plan, { reason: "x" });
  assert.equal(run.job.state, "aborted");
  assert.match(run.job.reason ?? "", /changed between two reads/);
  assert.deepEqual(t.clears, []);
});

test("[SR-051] clear job: a second copy that cannot be saved stops the job before anything is cleared", async () => {
  const store = new MemoryStorage();
  store.write = () => {
    throw new Error("disk full");
  };
  const { deps, runner, t } = setup({ mirror: new BackupMirror(store) });
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  const run = await runClear(deps, runner, plan, { reason: "x" });
  assert.equal(run.job.state, "aborted");
  assert.match(run.job.reason ?? "", /extra copy could not be saved/);
  assert.deepEqual(t.clears, []);
});

test("clear job: the battery falling while it clears stops the rest, and the report says which modules were not cleared", async () => {
  const { pc, deps, runner, t } = setup({ volts: true });
  const plan = await planClear(deps, { kind: "car" });
  t.onClear = () => void (pc.state.volts = 11.0);
  const run = await runClear(deps, runner, plan, { reason: "x" });
  assert.equal(t.clears.length, 1, "only the first module was sent a clear");
  assert.ok(run.report, "a report is still written");
  const notCleared = run.report!.modules.filter((m) => m.state === "refused");
  assert.ok(notCleared.length >= 1);
  assert.match(run.report!.lines.join(" "), /battery fell to 11\.0 V/);
  assert.equal(run.report!.modules.find((m) => m.address === 0x29)!.state, "skipped");
});

test("clear job: before the first clear a low battery sends nothing and says so", async () => {
  const { pc, deps, runner, t } = setup({ volts: true });
  const plan = await planClear(deps, { kind: "module", address: 0x63 });
  const log = { append: (_j: string, ev: string, d?: Record<string, unknown>) => { if (ev === "step_start" && d?.step === "clear") pc.state.volts = 11.0; } };
  const run = await runClear({ ...deps, log }, runner, plan, { reason: "x" });
  assert.deepEqual(t.clears, []);
  assert.equal(run.job.state, "aborted");
  assert.match(run.job.reason ?? "", /Nothing was sent/);
});
