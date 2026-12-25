import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRL_DID, PRO_CAR_VIN, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import { DiskLeaseStorage, pidAlive } from "../src/pro/disk.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const lease = (dir: string) => join(dir, "vault", `lock-${PRO_CAR_VIN}.lease`);

/** Two Pro windows on one computer: one folder, one clock, a table of live process ids. */
function windows() {
  const dir = mkdtempSync(join(tmpdir(), "pro-lock-"));
  dirs.push(dir);
  const t = { ms: Date.now() };
  const alive = new Set<number>([111, 222]);
  const open = (pid: number) => new ProSession(dir, { pid, pidAlive: (p) => alive.has(p), lockNow: () => t.ms, lockTtlMs: 30_000 });
  return { dir, t, alive, a: open(111), b: open(222) };
}
const level = (s: ProSession) => (s.pc.car.ecus.get(SIM_LIGHT_MODULE)!.cfg.dids?.[DRL_DID] ?? []) as number[];
const plan = async (s: ProSession, v = 2) => (await s.codingPlan("drl-night-dim", v)).proposal!;

test("a second window is turned away from writing, the car is untouched, and it can still read", async () => {
  const w = windows();
  const pa = await plan(w.a);
  const pb = await plan(w.b, 3);
  // A is mid-job: it holds the car.
  (w.a as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  assert.equal(w.b.status().carLock.state, "other");
  assert.match(w.b.status().carLock.message, /Another Pro window is changing this car/);
  assert.equal(w.a.status().carLock.state, "mine");
  await assert.rejects(w.b.codingApply(pb.id, "B"), /Another Pro window is changing this car/);
  assert.deepEqual(level(w.b), drlBlock(0), "nothing written");
  // Reading is still fine for the window that was turned away.
  assert.ok((await w.b.vehicle()).modules.length > 0);
  assert.ok((await w.b.codingPlan("drl-night-dim", 3)).proposal);
  void pa;
  // The reviewed change is kept, so it works once the car is free.
  (w.a as unknown as { close(): void }).close();
  assert.equal(w.b.status().carLock.state, "free");
  assert.equal((await w.b.codingApply(pb.id, "B")).job.state, "done");
});

test("the lock is let go after success, after a failed check, after a rollback, and on close", async () => {
  const w = windows();
  const p = await plan(w.a);
  assert.equal((await w.a.codingApply(p.id, "A")).job.state, "done");
  assert.equal(existsSync(lease(w.dir)), false, "after success");

  // A failed check (battery too low): nothing written, lock still released.
  w.a.sim({ battery: 9 });
  const p2 = await plan(w.a, 3).catch(() => undefined);
  w.a.sim({ battery: 12.6 });
  const p3 = await plan(w.a, 3);
  w.a.sim({ battery: 9 });
  const r = await w.a.codingApply(p3.id, "A");
  assert.notEqual(r.job.state, "done");
  assert.equal(existsSync(lease(w.dir)), false, "after a failed check");
  w.a.sim({ battery: 12.6 });
  void p2;

  // A write the module corrupts: rolled back, lock released.
  const p4 = await plan(w.a, 1);
  w.a.sim({ fault: "corrupt-next-write" });
  const r4 = await w.a.codingApply(p4.id, "A");
  assert.ok(["rolled-back", "rollback-failed"].includes(r4.job.state), r4.job.state);
  assert.equal(existsSync(lease(w.dir)), false, "after a rollback");
  w.a.sim({ fault: "none" });

  // Close lets go even if a job never finished.
  (w.a as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  assert.equal(existsSync(lease(w.dir)), true);
  w.a.close();
  assert.equal(existsSync(lease(w.dir)), false, "after app quit");
});

test("the lease file is private, whole, and names the window, the process, the start time and the adapter", async () => {
  const w = windows();
  (w.a as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  const f = lease(w.dir);
  assert.equal(statSync(f).mode & 0o777, 0o600);
  const l = JSON.parse(readFileSync(f, "utf8"));
  assert.equal(l.session, w.a.sessionId);
  assert.equal(l.pid, 111);
  assert.equal(typeof l.started, "number");
  assert.equal(l.adapter, w.a.adapter.label);
  assert.ok(!readdirSync(join(w.dir, "vault")).some((n) => n.includes(".new-")), "no half-made files left behind");
  assert.deepEqual((await w.a.vaultList()).filter((m) => !m.ok), [], "the vault does not mistake it for a saved copy");
});

test("holder crash then takeover, and the crashed window's late write is refused", async () => {
  const w = windows();
  const pa = await plan(w.a);
  (w.a as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  w.alive.delete(111); // crash
  const pb = await plan(w.b, 3);
  await assert.rejects(w.b.codingApply(pb.id, "B"), /stopped suddenly/);
  w.t.ms += 31_000;
  assert.equal((await w.b.codingApply(pb.id, "B")).job.state, "done");
  assert.equal(existsSync(lease(w.dir)), false);
  // The window that "crashed" wakes up: it does not hold the car and may not write.
  w.alive.add(111);
  await assert.rejects(w.a.codingApply(pa.id, "A").then((r) => { if (r.job.state === "done") return; throw new Error(`stopped:${r.job.state}`); }), (e: unknown) => /stopped|Another Pro window|lock/.test((e as Error).message));
});

test("[SR-043] rollback stops, and says so, when another window changed the module after this one wrote", async () => {
  const w = windows();
  const p = await plan(w.a, 2);
  // After A's write, another tool writes a different value, so A's own read-back no longer matches.
  (w.a as unknown as { jobLog: unknown }).jobLog = {
    append(_job: string, ev: string, data?: Record<string, unknown>) {
      if (ev === "step_start" && data?.step === "verify-value") w.a.pc.car.ecus.get(SIM_LIGHT_MODULE)!.cfg.dids![DRL_DID] = drlBlock(3);
    },
  };
  const r = await w.a.codingApply(p.id, "A");
  assert.equal(r.job.state, "rollback-failed");
  const undo = r.job.steps.find((s) => s.state === "undo-failed");
  assert.match(undo?.detail ?? "", /something else changed it/);
  assert.deepEqual(level(w.a), drlBlock(3), "the other tool's value was left alone");
  assert.equal(existsSync(lease(w.dir)), false, "still released");
});

test("[SR-041] a window that loses its lock mid-job stops before the next step and puts nothing back", async () => {
  const w = windows();
  const p = await plan(w.a, 2);
  const writes = w.a.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
  (w.a as unknown as { jobLog: unknown }).jobLog = {
    append(_job: string, ev: string, data?: Record<string, unknown>) {
      // Someone removes the lease right before the read-back.
      if (ev === "step_start" && data?.step === "verify-value") rmSync(lease(w.dir), { force: true });
    },
  };
  const before = writes.writeCount;
  const r = await w.a.codingApply(p.id, "A");
  assert.notEqual(r.job.state, "done");
  assert.equal(r.job.state, "rollback-failed");
  assert.match(r.job.steps.map((s) => s.detail ?? "").join(" "), /no longer holds the lock/);
  assert.equal(writes.writeCount, before + 2, "the no-change write and the change went in, and no put-back was sent");
});

test("[SR-043] clears need the lock too", async () => {
  const w = windows();
  const c = await w.a.clearPlan({ kind: "module", address: 0x63 });
  (w.b as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  await assert.rejects(w.a.clearRun(c.id, "other"), /Another Pro window is changing this car/);
  w.b.close();
  const r = await w.a.clearRun(c.id, "other");
  assert.equal(r.job.state, "done");
  assert.equal(existsSync(lease(w.dir)), false);
});

test("[SR-024] recovery needs the lock, and with nothing unfinished it does not take it", async () => {
  const w = windows();
  (w.b as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  assert.deepEqual(await w.a.recover(), [], "nothing to recover, no lock needed");
});

test("disk lease: exclusive create, atomic replace, and the system's word on live processes", () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-lease-"));
  dirs.push(dir);
  const d = new DiskLeaseStorage(dir);
  assert.equal(d.create("lock-X.lease", "one"), true);
  assert.equal(d.create("lock-X.lease", "two"), false);
  assert.equal(d.read("lock-X.lease"), "one");
  writeFileSync(join(dir, "other"), "x");
  d.replace("lock-X.lease", "three");
  assert.equal(d.read("lock-X.lease"), "three");
  assert.ok((d.ageMs("lock-X.lease") ?? -1) >= 0);
  d.remove("lock-X.lease");
  d.remove("lock-X.lease");
  assert.equal(d.read("lock-X.lease"), undefined);
  assert.throws(() => d.create("../escape", "x"), /bad lock file name/);
  assert.equal(pidAlive(process.pid), true);
  assert.equal(pidAlive(2 ** 22 + 12345), false);
  assert.equal(pidAlive(-1), false);
});

test("Cancel stops a coding job: before the write nothing is sent, after it the saved copy goes back", async () => {
  const w = windows();
  const writes = w.a.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
  const states = new Set<string>();
  // Press Cancel when each step starts, one run per step.
  for (const stepId of ["preflight", "inflight", "write", "verify-value"]) {
    (w.a as unknown as { jobLog: unknown }).jobLog = { append() {} };
    const pr = await w.a.codingPlan("drl-night-dim", 2);
    assert.ok(pr.proposal, `plan before ${stepId}: ${JSON.stringify(pr.job.steps.filter((x) => x.state === "failed").map((x) => x.detail))}`);
    const p = pr.proposal;
    (w.a as unknown as { jobLog: unknown }).jobLog = {
      append(_job: string, ev: string, data?: Record<string, unknown>) {
        if (ev === "step_ok" && data?.step === stepId) w.a.cancel();
      },
    };
    const before = writes.writeCount;
    const r = await w.a.codingApply(p.id, "A");
    states.add(r.job.state);
    assert.notEqual(r.job.state, "done", `cancel after ${stepId}`);
    assert.deepEqual(level(w.a), drlBlock(0), `back as it was after ${stepId}`);
    if (stepId === "preflight" || stepId === "inflight") assert.equal(writes.writeCount, before, "nothing sent");
  }
  assert.deepEqual([...states].sort(), ["aborted", "rolled-back"]);
});

test("a clear stops before the next module when the lock goes", async () => {
  const w = windows();
  const c = await w.a.clearPlan({ kind: "car" });
  const link = (w.a as unknown as { simLink: { request(t: number, d: Uint8Array, ms?: number): Promise<Uint8Array> } }).simLink;
  const req = link.request.bind(link);
  let clears = 0;
  link.request = (t, d, ms) => {
    if (d[0] === 0x14) clears++;
    return req(t, d, ms);
  };
  let inClear = false;
  let looks = 0;
  (w.a as unknown as { jobLog: unknown }).jobLog = {
    append(_job: string, ev: string, data?: Record<string, unknown>) {
      if (ev === "step_start" && data?.step === "clear") inClear = true;
    },
  };
  const g = (w.a as unknown as { guard: () => void }).guard;
  (w.a as unknown as { guard: () => void }).guard = () => {
    // Inside the clear step the guard runs before each module. The lease goes away before the second one.
    if (inClear && ++looks === 2) rmSync(lease(w.dir), { force: true });
    g();
  };
  const r = await w.a.clearRun(c.id, "other");
  assert.ok(looks >= 2, "the guard ran for each module");
  assert.equal(clears, 1, "only the first module was cleared");
  assert.notEqual(r.job.state, "done");
});

test("leaving a stopped put-back as found closes it, sends nothing, and leaves other open writes alone", async () => {
  const w = windows();
  const j = join(w.dir, "write-journal.ndjson");
  const { Journal } = await import("../../lab/src/index.ts");
  const jr = new Journal(j);
  jr.append("t-stopped", "txn_open", { module: 0x63 });
  jr.append("t-stopped", "rollback_stopped", { reason: "x" });
  jr.append("t-other", "txn_open", { module: 0x63 });
  assert.equal(w.a.status().unfinishedWrites, 2);
  const writes = w.a.pc.car.ecus.get(SIM_LIGHT_MODULE)!.writeCount;
  // No saved copy for it is in the vault, so a second, separate answer is needed.
  await assert.rejects(w.a.leaveStopped({ confirm: true, understood: true }), /saved copy .* is not in the vault/);
  assert.equal(w.a.status().unfinishedWrites, 2, "nothing was closed");
  assert.equal((await w.a.leaveStopped({ confirm: true, understood: true, copyMissingUnderstood: true })).left, 1);
  assert.equal(w.a.status().unfinishedWrites, 1, "the other one is still open");
  assert.equal(w.a.pc.car.ecus.get(SIM_LIGHT_MODULE)!.writeCount, writes);
  assert.equal(existsSync(lease(w.dir)), false, "lock released");
  (w.b as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  await assert.rejects(w.a.leaveStopped({ confirm: true, understood: true, copyMissingUnderstood: true }), /Another Pro window is changing this car/);
});
