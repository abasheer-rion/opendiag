import { test } from "node:test";
import assert from "node:assert/strict";
import { TimeoutError } from "../src/index.ts";
import type { DiagTransport } from "../src/index.ts";
import {
  CircuitBreaker, ErrorBudget, GuardedLink, OperationScope, backoffMs, classify, classifyError, decideRetry, pendingPatience, runProtocol, RULES,
} from "../src/pro/index.ts";

// Red team of the reliability engine (independent-review-agent-14). Each test is an attack that got through the first version.

class Script implements DiagTransport {
  readonly name = "script";
  sent: number[][] = [];
  private readonly replies: (Uint8Array | Error)[];
  constructor(replies: (Uint8Array | Error)[]) {
    this.replies = replies;
  }
  async open() {}
  async close() {}
  async request(_t: number, d: Uint8Array): Promise<Uint8Array> {
    this.sent.push([...d]);
    const r = this.replies.shift();
    if (r === undefined) throw new TimeoutError("script ended");
    if (r instanceof Error) throw r;
    return r;
  }
}
const noSleep = async () => {};

test("[SR-131] a read refused for the wrong session never sends a session frame the ceiling has not seen, unless the owner of the link allows that frame", async () => {
  // An earlier job opened the extended session through the ceiling. Later a plain read is refused for the wrong session.
  const build = () => new Script([Uint8Array.of(0x50, 0x03), Uint8Array.of(0x7f, 0x22, 0x7f), Uint8Array.of(0x62, 1, 2, 9)]);
  const s = build();
  const l = new GuardedLink(s, { sleep: noSleep });
  await l.request(1, Uint8Array.of(0x10, 0x03));
  const r = await l.request(1, Uint8Array.of(0x22, 1, 2)).catch((e) => e);
  assert.equal(s.sent.filter((f) => f[0] === 0x10).length, 1, "the extended session was asked for exactly once, by the caller who passed the ceiling");
  assert.ok(r instanceof Uint8Array && r[0] === 0x7f, "the refusal is handed back, not hidden");
  // With an explicit gate, the one re-entry is allowed and only for the frame the gate approves.
  const s2 = new Script([Uint8Array.of(0x50, 0x03), Uint8Array.of(0x7f, 0x22, 0x7f), Uint8Array.of(0x50, 0x03), Uint8Array.of(0x62, 1, 2, 9)]);
  const asked: number[][] = [];
  const l2 = new GuardedLink(s2, { sleep: noSleep, reenter: (_t, f) => (asked.push([...f]), true) });
  await l2.request(1, Uint8Array.of(0x10, 0x03));
  await l2.request(1, Uint8Array.of(0x22, 1, 2));
  assert.deepEqual(asked, [[0x10, 0x03]]);
  assert.equal(s2.sent.filter((f) => f[0] === 0x10).length, 2);
  const s3 = build();
  const l3 = new GuardedLink(s3, { sleep: noSleep, reenter: () => false });
  await l3.request(1, Uint8Array.of(0x10, 0x03));
  await l3.request(1, Uint8Array.of(0x22, 1, 2));
  assert.equal(s3.sent.filter((f) => f[0] === 0x10).length, 1);
});

test("[SR-131] a number that is not a number never opens the door to another try", () => {
  const base = { cls: "timeout" as const, op: "read" as const, attempt: 1, elapsedMs: 0, budgetMs: 10_000 };
  assert.equal(decideRetry({ ...base, attempt: Number.NaN }).retry, false, "attempt NaN");
  assert.equal(decideRetry({ ...base, elapsedMs: Number.NaN }).retry, false, "elapsed NaN");
  assert.equal(decideRetry({ ...base, budgetMs: Number.NaN }).retry, false, "budget NaN");
  assert.equal(decideRetry({ ...base, attempt: Number.NaN, cls: "busy" }).retry, false);
  // Whatever a bad random source or bad numbers give, the wait is a whole number inside the cap.
  for (const rand of [() => Number.NaN, () => Infinity, () => -Infinity, () => -3, () => 7]) {
    for (const attempt of [Number.NaN, -5, 0, 1, 2, 31, 1e9, Infinity]) {
      const w = backoffMs({ baseMs: 50, capMs: 400 }, attempt, rand);
      assert.ok(Number.isInteger(w) && w >= 0 && w <= 400, `wait ${w} for attempt ${attempt}`);
    }
  }
  const d = decideRetry({ ...base, rand: () => Number.NaN });
  assert.ok(Number.isInteger(d.waitMs) && d.waitMs >= 0 && d.waitMs <= RULES.timeout.capMs);
});

test("[SR-132] a count that is not a number ends the 0x78 wait", () => {
  assert.equal(pendingPatience({ frames: Number.NaN, waitedMs: 0 }).wait, false);
  assert.equal(pendingPatience({ frames: 1, waitedMs: Number.NaN }).wait, false);
  assert.equal(pendingPatience({ frames: 1, waitedMs: 0 }).wait, true);
});

test("[SR-133] a limit that is not a number still gives a breaker that opens and a budget that runs out", () => {
  const b = new CircuitBreaker({ limit: Number.NaN, totalLimit: Number.NaN });
  let opened = false;
  for (let i = 0; i < 40 && !opened; i++) opened = b.note("a", false, "timeout");
  assert.ok(opened, "the breaker opened inside 40 failures");
  // The per-request limit alone, with the total limit left alone: six of the same failure in a row must open it.
  const b2 = new CircuitBreaker({ limit: Number.NaN });
  let opened2 = false;
  for (let i = 0; i < 6 && !opened2; i++) opened2 = b2.note("a", false, "timeout");
  assert.ok(opened2, "six identical failures opened a breaker whose limit was not a number");
  const e = new ErrorBudget(Number.NaN);
  for (let i = 0; i < 100 && !e.spent; i++) e.spend("transient");
  assert.ok(e.spent, "the budget ran out inside 100 failures");
  const z = new OperationScope({ kind: "read", label: "z", budget: Number.NaN });
  assert.ok(Number.isFinite(z.budget.max));
});

test("[SR-134] a refused step with a huge message cannot fill memory: the record keeps a short piece of it", async () => {
  const huge = "x".repeat(5_000_000);
  const lines: string[] = [];
  const d = await runProtocol({
    kind: "read", label: "huge", sink: (l) => lines.push(l),
    run: async (scope) => {
      for (let i = 0; i < 300; i++) scope.note("timeout", huge);
      throw new Error(huge);
    },
  });
  const bytes = d.happened.events.reduce((n, e) => n + e.plain.length, 0) + d.happened.lines.reduce((n, l) => n + l.length, 0) + lines.reduce((n, l) => n + l.length, 0);
  assert.ok(bytes < 500_000, `the record is ${bytes} characters`);
});

test("[SR-134] a watch that never answers is a problem, and a fatal one still stops the operation", async () => {
  let ticks = 0;
  const d = await runProtocol({
    kind: "read", label: "hung watch",
    watchdogs: [{ name: "link health", everyMs: 5, maxCheckMs: 30, fatal: true, check: () => (++ticks === 1 ? new Promise<string | undefined>(() => {}) : undefined) }],
    run: async (scope) => {
      for (let i = 0; i < 100 && scope.abortReason === undefined; i++) await new Promise((r) => setTimeout(r, 10));
      return scope.abortReason;
    },
  });
  assert.match(String(d.value), /link health/);
  assert.ok(d.happened.watchdogs.some((w) => w.name === "link health" && w.problems.some((p) => /did not answer/.test(p))));
});

test("[SR-134] a budget of zero is the smallest budget, not the default", async () => {
  let spent = false;
  await runProtocol({ kind: "read", label: "b0", errorBudget: 0, run: async (s) => { s.failure({ cls: "timeout", kind: "transient", retry: true, maxAttempts: 2, plain: "x", action: "y" }, { attempt: 1 }); spent = s.budget.spent; return 1; } });
  assert.equal(spent, true);
});

test("[SR-134] once an operation is stopped no read goes out, and a put-back still can", async () => {
  const s = new Script([Uint8Array.of(0x6e, 1, 2)]);
  const l = new GuardedLink(s, { sleep: noSleep });
  const d = await runProtocol({
    kind: "coding", label: "stopped",
    run: async (scope) => {
      scope.abort("stopped by a watch");
      const read = await l.request(1, Uint8Array.of(0x22, 1, 2)).then(() => "went out", (e) => (e as Error).message);
      const sentBefore = s.sent.length;
      const write = await l.request(1, Uint8Array.of(0x2e, 1, 2, 9)).then(() => "went out", (e) => (e as Error).message);
      return { read, sentBefore, write };
    },
  });
  const v = d.value as { read: string; sentBefore: number; write: string };
  assert.match(v.read, /stopped by a watch/);
  assert.equal(v.sentBefore, 0, "the read never reached the link");
  assert.equal(v.write, "went out", "a change (the put-back) is never held back by the stop");
});

test("[SR-131] after a request timed out, the next request to that module waits for a late answer to land first", async () => {
  const s = new Script([new TimeoutError("lost"), Uint8Array.of(0x62, 1, 2, 7)]);
  const waits: number[] = [];
  const l = new GuardedLink(s, { now: () => 1000, sleep: async (ms) => void waits.push(ms) });
  await l.request(1, Uint8Array.of(0x22, 1, 2)).catch(() => undefined);
  await l.request(1, Uint8Array.of(0x22, 1, 2));
  assert.equal(l.stats.quarantined, 1);
  assert.ok(waits.some((w) => w > 0), "it waited before asking again");
});

test("[SR-133] a job stops between steps once its error budget is spent, and every trouble spends from that budget", () => {
  const sc = new OperationScope({ kind: "coding", label: "budget", budget: 3 });
  const c = classify({ t: "class", cls: "timeout" });
  sc.failure(c, { attempt: 1 });
  sc.failure(c, { target: 1, sid: 0x22, attempt: 1 });
  sc.assertMayContinue();
  assert.equal(sc.budget.count, 2, "each trouble spent one");
  sc.failure(c, { target: 2, sid: 0x22, attempt: 1 });
  assert.equal(sc.budget.spent, true);
  assert.throws(() => sc.assertMayContinue(), (e: Error) => e.name === "ErrorBudgetSpent");
  sc.beginPutBack();
  sc.assertMayContinue();
  // A dangerous one costs five at once.
  const d = new OperationScope({ kind: "coding", label: "budget2", budget: 5 });
  d.failure(classify({ t: "class", cls: "programming" }), { attempt: 1 });
  assert.equal(d.budget.spent, true);
});

test("[SR-130] the plain words never claim more than happened: no promise of safety, no repair, no guarantee", () => {
  for (const [cls, r] of Object.entries(RULES)) {
    for (const text of [r.plain, r.action]) {
      assert.doesNotMatch(text, /\b(safe|safely|guarantee[sd]?|brick(ed)?|repaired|healed|all good|no harm)\b/i, `${cls}: ${text}`);
    }
  }
  // A request that reached the car outside the runner is never described as harmless.
  assert.doesNotMatch(RULES["runner-bypass"].action, /nothing about the car changed/i);
  // A read-back that differs is not described as "no change".
  const c = classify({ t: "error", error: new Error("read-back of 0x5000 differs from what was written") });
  assert.doesNotMatch(c.plain, /showed no change/i);
});

test("[SR-131][SR-132] words that name a dangerous or owner-only refusal win over the word timeout, and a pending storm that gave up is not asked again", async () => {
  for (const m of ["timeout while the module was locked: security access denied", "write rejected (invalid key) then timed out", "exceeded number of attempts, no response", "voltage too low, request timed out", "required time delay not expired: no answer"]) {
    const c = classifyError(new Error(m));
    assert.ok(c.kind === "dangerous" || c.kind === "needs-owner", `${m} -> ${c.cls} (${c.kind})`);
    assert.equal(c.retry, false);
  }
  // A module that said "still working" a hundred times and was given up on is not sent the same request again.
  const s = new Script([Uint8Array.of(0x62, 1, 2, 5), new TimeoutError("gave up after 100 response-pending answers"), Uint8Array.of(0x62, 1, 2, 6)]);
  const l = new GuardedLink(s, { sleep: noSleep });
  await l.request(1, Uint8Array.of(0x22, 1, 2));
  await assert.rejects(() => l.request(1, Uint8Array.of(0x22, 1, 2)));
  assert.equal(s.sent.length, 2, "the request was not sent a third time");
  assert.equal(classifyError(new TimeoutError("gave up after 100 response-pending answers")).cls, "pending");
});
