import { test } from "node:test";
import assert from "node:assert/strict";
import { CarLock, LockBusy, LockLost, MemoryLeaseStorage } from "../src/pro/index.ts";

const VIN = "WBA00000000000001";
const TTL = 30_000;

/** Two windows on one computer: a shared folder, one clock, a table of which process ids are alive. */
function world() {
  const t = { ms: 1_800_000_000_000 };
  const alive = new Set<number>([100, 200]);
  const storage = new MemoryLeaseStorage(() => t.ms);
  const make = (pid: number, adapter = "ENET cable", car = VIN) =>
    new CarLock({ storage, car, adapter, pid, pidAlive: (p) => alive.has(p), now: () => t.ms, ttlMs: TTL });
  return { t, alive, storage, make };
}

test("[SR-040] the first window gets the car, the second is turned away in plain words and nothing changes", () => {
  const w = world();
  const a = w.make(100);
  const b = w.make(200);
  a.acquire();
  assert.throws(() => b.acquire(), (e: unknown) => e instanceof LockBusy && /Another Pro window is changing this car/.test(e.message) && /Nothing was changed/.test(e.message));
  assert.equal(b.view().state, "other");
  assert.equal(a.view().state, "mine");
  assert.equal(b.held, false);
});

test("[SR-040] racing: of many windows, exactly one gets the car", () => {
  const w = world();
  const locks = [100, 200, 100, 200, 100].map((p) => w.make(p));
  const won = locks.filter((l) => {
    try {
      l.acquire();
      return true;
    } catch (e) {
      assert.ok(e instanceof LockBusy);
      return false;
    }
  });
  assert.equal(won.length, 1);
});

test("the lock file is named by the car, so the same car through a second adapter finds it", () => {
  const w = world();
  const a = w.make(100, "ENET cable");
  const b = w.make(200, "Simulated BMW F30");
  a.acquire();
  assert.throws(() => b.acquire(), (e: unknown) => e instanceof LockBusy && /different adapter \(ENET cable\)/.test(e.message));
  // A different car is a different lock.
  w.make(200, "ENET cable", "WBA00000000000002").acquire();
});

test("release gives the car back, twice is fine, and it never removes someone else's lease", () => {
  const w = world();
  const a = w.make(100);
  const b = w.make(200);
  a.acquire();
  a.release();
  a.release();
  assert.equal(w.storage.files.size, 0);
  b.acquire();
  a.release(); // a no longer holds anything
  assert.equal(w.storage.files.size, 1);
  assert.equal(b.view().state, "mine");
});

test("taking it twice in one session counts, and only the last release lets go", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  a.acquire();
  a.release();
  assert.equal(w.storage.files.size, 1);
  a.release();
  assert.equal(w.storage.files.size, 0);
});

test("holder crash: not taken while the lease still runs, taken once the process is gone and the lease has expired", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  w.alive.delete(100); // crash, no release
  const b = w.make(200);
  assert.throws(() => b.acquire(), (e: unknown) => e instanceof LockBusy && /stopped suddenly/.test(e.message) && /clears in/.test(e.message));
  assert.equal(b.view().state, "waiting");
  w.t.ms += TTL + 1;
  const r = b.acquire();
  assert.match(r.tookOverFrom ?? "", /ENET cable/);
  assert.equal(b.view().state, "mine");
  // The old window, if it somehow wakes up, has lost the car.
  assert.throws(() => a.assertHeld(), LockLost);
});

test("[SR-042] an expired lease with a live process is never taken, however late it is", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  w.t.ms += 10 * TTL;
  const b = w.make(200);
  assert.throws(() => b.acquire(), LockBusy);
  assert.equal(b.view().state, "other");
  a.assertHeld(); // still ours
});

test("heartbeat pushes the end time out", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  const before = JSON.parse(w.storage.read(`lock-${VIN}.lease`) ?? "").expires as number;
  w.t.ms += TTL / 2;
  a.beat();
  const after = JSON.parse(w.storage.read(`lock-${VIN}.lease`) ?? "").expires as number;
  assert.equal(after - before, TTL / 2);
});

test("[SR-042] clock skew: a lease dated in the future is not believed expired and not taken, even from a dead process", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  w.alive.delete(100);
  w.t.ms -= 3 * 3_600_000; // this computer's clock jumped back three hours
  const b = w.make(200);
  assert.throws(() => b.acquire(), (e: unknown) => e instanceof LockBusy && /clock/.test(e.message));
  assert.equal(w.storage.files.size, 1);
});

test("clock skew: a clock that jumps forward does not push out a live holder", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  w.t.ms += 24 * 3_600_000;
  assert.throws(() => w.make(200).acquire(), LockBusy);
});

for (const [name, text] of [["truncated", '{"schema":1,"car":"WBA000000000'], ["empty", ""], ["not json", "hello"], ["wrong shape", '{"schema":1}'], ["array", "[]"]] as const) {
  test(`[SR-040] damaged lock file (${name}): waited out when fresh, never read as free`, () => {
    const w = world();
    w.storage.replace(`lock-${VIN}.lease`, text);
    const b = w.make(200);
    assert.throws(() => b.acquire(), (e: unknown) => e instanceof LockBusy && /cannot be read/.test(e.message));
    assert.equal(b.view().state, "waiting");
    assert.equal(w.storage.read(`lock-${VIN}.lease`), text, "left as it was");
  });
  test(`[SR-040] damaged lock file (${name}): moved aside and taken once it has sat for a full lease`, () => {
    const w = world();
    w.storage.replace(`lock-${VIN}.lease`, text);
    w.t.ms += TTL + 1;
    const b = w.make(200);
    b.acquire();
    assert.equal(b.view().state, "mine");
    const aside = [...w.storage.files.keys()].filter((k) => k.includes(".damaged-"));
    assert.equal(aside.length, 1);
    assert.equal(w.storage.read(aside[0] as string), text, "the damaged copy is kept");
  });
}

test("two windows both see a stale lock: a guard file lets only one take it", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  w.alive.delete(100);
  w.t.ms += TTL + 1;
  // Another window is mid-takeover.
  w.storage.create(`lock-${VIN}.lease.takeover`, JSON.stringify({ session: "someone-else-1", at: w.t.ms }));
  const b = w.make(200);
  assert.throws(() => b.acquire(), (e: unknown) => e instanceof LockBusy && /taking over/.test(e.message));
  // A guard left by a window that died is cleared, then the next try works.
  w.t.ms += 11_000;
  assert.throws(() => b.acquire(), LockBusy);
  b.acquire();
  assert.equal(b.view().state, "mine");
  assert.ok(![...w.storage.files.keys()].some((k) => k.endsWith(".takeover")), "guard is gone");
});

test("losing the lease is noticed: file removed, replaced, or damaged", () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  w.storage.remove(`lock-${VIN}.lease`);
  assert.throws(() => a.assertHeld(), LockLost);
  assert.equal(a.held, false);
  const c = w.make(100);
  c.acquire();
  w.storage.replace(`lock-${VIN}.lease`, "{");
  assert.throws(() => c.assertHeld(), LockLost);
  assert.throws(() => c.beat(), LockLost);
});

test("[SR-041] a job that does not hold the lock is stopped by the check", () => {
  const w = world();
  assert.throws(() => w.make(100).assertHeld(), LockLost);
});

test("heartbeat timer keeps a long job's lease alive and stops on release", async () => {
  const w = world();
  const a = w.make(100);
  a.acquire();
  a.startHeartbeat(5);
  const first = JSON.parse(w.storage.read(`lock-${VIN}.lease`) ?? "").n as number;
  w.t.ms += 1000;
  await new Promise((r) => setTimeout(r, 40));
  assert.ok((JSON.parse(w.storage.read(`lock-${VIN}.lease`) ?? "").n as number) > first);
  a.release();
  assert.equal(w.storage.files.size, 0);
});

test("[SR-042] after a restart a reused process number does not hold the car for good", () => {
  const t = { ms: 1_800_000_000_000 };
  const alive = new Set<number>([100, 200]);
  const storage = new MemoryLeaseStorage(() => t.ms);
  const mk = (pid: number, boot: number) => new CarLock({ storage, car: VIN, adapter: "ENET cable", pid, pidAlive: (p) => alive.has(p), now: () => t.ms, ttlMs: TTL, boot });
  const day = 86_400_000;
  const boot0 = t.ms - 3 * day;
  mk(100, boot0).acquire();
  t.ms += 2 * day;
  // Same start, process still alive, lease long expired: a live holder is never pushed out.
  assert.throws(() => mk(200, boot0 + 1000).acquire(), LockBusy);
  // The computer restarted since. Process 100 is some other program now, so the lease is dead.
  const b = mk(200, t.ms - 60_000);
  const got = b.acquire();
  assert.ok(got.tookOverFrom, "taken over");
  assert.equal(b.view().state, "mine");
});
