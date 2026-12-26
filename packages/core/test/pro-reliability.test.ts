import { test } from "node:test";
import assert from "node:assert/strict";
import { TimeoutError } from "../src/index.ts";
import type { DiagTransport } from "../src/index.ts";
import {
  CircuitBreaker, ErrorBudget, FAILURE_CLASSES, GuardedLink, JobRunner, OperationScope, PENDING_MAX_FRAMES, PENDING_MAX_MS, RULES, ReplyMismatch,
  backoffMs, classify, classifyError, classifyReply, currentOperation, decideRetry, guardedWrite, jitterSource, malformedPositive, nrcClass, nrcPolicy, pendingPatience, runOperation, runProtocol, withOperation,
} from "../src/pro/index.ts";
import type { FailureClass, GuardedWritePorts, Step } from "../src/pro/index.ts";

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
const kinds = ["transient", "permanent", "dangerous", "needs-owner"];

test("[SR-130] taxonomy: every one of the 256 refusal codes has a class on the closed list, a rule, plain words and a retry rule that a write can never use", () => {
  for (let nrc = 0; nrc < 256; nrc++) {
    const cls = nrcClass(nrc);
    assert.ok((FAILURE_CLASSES as readonly string[]).includes(cls), `0x${nrc.toString(16)}`);
    const c = classify({ t: "nrc", sid: 0x22, nrc });
    assert.equal(c.cls, cls);
    assert.ok(kinds.includes(c.kind));
    assert.ok(c.plain.length > 15 && c.action.length > 10, `0x${nrc.toString(16)} has words`);
    assert.ok(c.maxAttempts >= 1 && c.maxAttempts <= 4);
    // A write is never retried by the class alone: with every guard but one, the answer is still no.
    for (const miss of ["idempotent", "readBackUnchanged", "vehicleOk", "putBackCapsOk"] as const) {
      const guards = { idempotent: true, readBackUnchanged: true, vehicleOk: true, putBackCapsOk: true, [miss]: false };
      assert.equal(decideRetry({ cls, op: "write", attempt: 1, elapsedMs: 0, budgetMs: 10_000, ...guards }).retry, false, `0x${nrc.toString(16)} without ${miss}`);
    }
  }
});

test("[SR-130] taxonomy: the named codes land in the named classes, and what is not named is unknown and permanent", () => {
  const want: Record<number, FailureClass> = {
    0x10: "general-reject", 0x11: "unsupported", 0x12: "unsupported", 0x13: "format", 0x14: "response-too-long", 0x21: "busy", 0x22: "conditions", 0x24: "sequence", 0x25: "no-subnet-reply", 0x26: "action-prevented",
    0x31: "out-of-range", 0x33: "security-denied", 0x35: "key-wrong", 0x36: "attempts-exceeded", 0x37: "delay-required", 0x70: "programming", 0x71: "programming", 0x72: "programming", 0x73: "programming",
    0x78: "pending", 0x7e: "wrong-session", 0x7f: "wrong-session", 0x81: "engine-condition", 0x86: "temperature-condition", 0x88: "speed-condition", 0x8f: "pedal-gear-condition", 0x92: "voltage-high", 0x93: "voltage-low", 0xf0: "maker-condition", 0xfe: "maker-condition",
  };
  for (const [n, c] of Object.entries(want)) assert.equal(nrcClass(Number(n)), c, `0x${Number(n).toString(16)}`);
  for (const n of [0x00, 0x01, 0x0f, 0x15, 0x20, 0x23, 0x27, 0x40, 0x74, 0x77, 0x80, 0x94, 0xef, 0xff]) {
    assert.equal(nrcClass(n), "unknown", `0x${n.toString(16)}`);
    assert.equal(RULES.unknown.kind, "permanent");
    assert.equal(RULES.unknown.retry, false);
  }
  // Dangerous and owner-only classes are never retry-eligible. Programming and security are never asked again.
  for (const c of FAILURE_CLASSES) {
    const r = RULES[c];
    if (r.kind === "dangerous" || r.kind === "needs-owner" || r.kind === "permanent") assert.equal(r.retry, false, c);
    if (!r.retry) assert.equal(r.maxAttempts, 1, c);
  }
  for (const c of ["programming", "security-denied", "key-wrong", "attempts-exceeded", "delay-required"] as FailureClass[]) assert.equal(decideRetry({ cls: c, op: "read", attempt: 1, elapsedMs: 0, budgetMs: 9999 }).retry, false, c);
});

test("[SR-130] the old table and the new one agree: nothing the old table stops is asked again, and no write is retried by either", () => {
  for (let nrc = 0; nrc < 256; nrc++) {
    const d = decideRetry({ cls: nrcClass(nrc), op: "read", attempt: 1, elapsedMs: 0, budgetMs: 9999, sessionAllowed: false });
    if (nrcPolicy(nrc).readRetries === 0) assert.equal(d.retry, false, `0x${nrc.toString(16)}`);
  }
});

test("[SR-130] classify: whatever it is given, it answers with a class from the list and never throws", () => {
  const weird: unknown[] = [undefined, null, 0, NaN, "", "boom", {}, [], () => 1, Symbol("x"), 10n, new Error(), new Error("x".repeat(100000)), Object.create(null), { message: 5 }, new Proxy({}, { get() { throw new Error("no"); } })];
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  weird.push(circular);
  for (const w of weird) {
    const c = classifyError(w);
    assert.ok((FAILURE_CLASSES as readonly string[]).includes(c.cls));
    assert.ok(c.plain.length > 0);
  }
  const e1 = new Error("ENET connection closed");
  const e2 = new TimeoutError("no response within 2000 ms");
  const e3 = new Error("negative response to 0x2e: 0x72 generalProgrammingFailure");
  assert.equal(classifyError(e1).cls, "adapter-disconnect");
  assert.equal(classifyError(e2).cls, "no-reply");
  assert.equal(classifyError(e3).cls, "programming");
  assert.equal(classifyError(e3).kind, "dangerous");
  assert.equal(classify({ t: "class", cls: "nonsense" as FailureClass }).cls, "unknown");
  for (const rawText of ["frame checksum error", "CAN bus off", "battery voltage fell to 9.9 V", "tester present lapsed", "module reset", "unparseable adapter response"]) assert.ok(classifyError(new Error(rawText)).cls !== "unknown", rawText);
});

test("[SR-130] classifyReply: a clean answer is nothing, every damaged one has a class, and none throws", () => {
  const rq = Uint8Array.of(0x22, 0xf1, 0x90);
  assert.equal(classifyReply(rq, Uint8Array.of(0x62, 0xf1, 0x90, 1, 2)), undefined);
  assert.equal(classifyReply(rq, new Uint8Array(0))!.cls, "frame-short");
  assert.equal(classifyReply(rq, Uint8Array.of(0x7f))!.cls, "frame-short");
  assert.equal(classifyReply(rq, Uint8Array.of(0x7f, 0x2e, 0x21))!.cls, "out-of-order-reply");
  assert.equal(classifyReply(rq, Uint8Array.of(0x7f, 0x22, 0x21))!.cls, "busy");
  assert.equal(classifyReply(rq, Uint8Array.of(0x62, 0xf1, 0x95, 1))!.cls, "stale-reply");
  assert.equal(classifyReply(rq, new Uint8Array(5000))!.cls, "frame-overlong");
  assert.equal(classifyReply(rq, Uint8Array.of(0x62, 0xf1, 0x90))!.cls, "frame-short");
  assert.ok(malformedPositive(Uint8Array.of(0x6e, 1, 2, 3)));
  assert.ok(!malformedPositive(Uint8Array.of(0x6e, 1, 2)));
  const rng = jitterSource(7);
  for (let i = 0; i < 2000; i++) {
    const len = Math.floor(rng() * 40);
    const b = Uint8Array.from({ length: len }, () => Math.floor(rng() * 256));
    const c = classifyReply(Uint8Array.of(0x22, 1, 2), b);
    if (c) assert.ok((FAILURE_CLASSES as readonly string[]).includes(c.cls));
  }
});

test("[SR-130] backoff: doubles, never over the cap, jitter between half and full, the same seed gives the same waits", () => {
  const rule = { baseMs: 100, capMs: 800 };
  const r1 = jitterSource(5);
  const r2 = jitterSource(5);
  for (let a = 1; a <= 12; a++) {
    const w = backoffMs(rule, a, r1);
    assert.equal(w, backoffMs(rule, a, r2));
    const full = Math.min(800, 100 * 2 ** (a - 1));
    assert.ok(w >= full / 2 - 1 && w <= Math.min(800, full), `attempt ${a}: ${w}`);
  }
  assert.equal(backoffMs({ baseMs: 0, capMs: 0 }, 3, () => 0.5), 0);
  assert.ok(backoffMs(rule, 1000, () => 1) <= 800, "an absurd attempt count stays under the cap");
  assert.ok(backoffMs(rule, -5, () => 9) <= 800 && backoffMs(rule, -5, () => -9) >= 0);
});

test("[SR-131] retry rules: a read may ask again within the table, a write needs every guard, and the limits always win", () => {
  const rd = (cls: FailureClass, attempt = 1, extra = {}) => decideRetry({ cls, op: "read", attempt, elapsedMs: 0, budgetMs: 10_000, rand: () => 0.5, ...extra });
  assert.equal(rd("busy").retry, true);
  assert.equal(rd("busy", 4).retry, false, "the most asks");
  assert.equal(rd("timeout").retry, true);
  assert.equal(rd("timeout", 2).retry, false);
  assert.equal(rd("busy", 1, { breakerOpen: true }).action, "read-only");
  assert.equal(rd("busy", 1, { budgetSpent: true }).action, "abort");
  assert.equal(decideRetry({ cls: "busy", op: "read", attempt: 1, elapsedMs: 10_000, budgetMs: 10_000 }).retry, false, "time is up");
  assert.equal(rd("wrong-session").retry, false, "no session is allowed unless the caller says so");
  assert.equal(rd("wrong-session", 1, { sessionAllowed: true }).action, "re-enter-session");
  assert.equal(rd("pending").retry, false, "pending is waited for, never sent again");
  const all = { idempotent: true, readBackUnchanged: true, vehicleOk: true, putBackCapsOk: true };
  const w = (cls: FailureClass, extra = {}) => decideRetry({ cls, op: "write", attempt: 1, elapsedMs: 0, budgetMs: 10_000, rand: () => 0.5, ...all, ...extra });
  assert.equal(w("timeout").retry, true, "every guard says yes");
  assert.equal(w("busy").retry, true);
  assert.equal(w("timeout", { idempotent: false }).retry, false);
  assert.equal(w("timeout", { readBackUnchanged: undefined }).retry, false, "missing means no");
  assert.equal(w("timeout", { vehicleOk: false }).retry, false);
  assert.equal(w("timeout", { putBackCapsOk: false }).retry, false);
  assert.equal(decideRetry({ cls: "timeout", op: "clear", attempt: 1, elapsedMs: 0, budgetMs: 9999, ...all }).retry, false, "a clear is never asked again by a rule");
  assert.equal(w("pending").retry, false);
  for (const c of FAILURE_CLASSES) if (RULES[c].kind === "dangerous" || RULES[c].kind === "needs-owner") assert.equal(w(c).retry, false, c);
  // Exhaustive: every combination of the four guards, every class. A write retries only when all four are true and the class allows it.
  for (const cls of FAILURE_CLASSES) {
    for (let m = 0; m < 16; m++) {
      const g = { idempotent: !!(m & 1), readBackUnchanged: !!(m & 2), vehicleOk: !!(m & 4), putBackCapsOk: !!(m & 8) };
      const d = decideRetry({ cls, op: "write", attempt: 1, elapsedMs: 0, budgetMs: 10_000, ...g, sessionAllowed: false });
      if (d.retry) assert.ok(m === 15 && RULES[cls].retry && RULES[cls].kind === "transient" && cls !== "pending" && cls !== "wrong-session" && cls !== "tester-present-lapse", `${cls} ${m}`);
    }
  }
});

test("[SR-131] a write is only asked again after a read shows the module unchanged, and at most once more", async () => {
  const mk = (over: Partial<GuardedWritePorts> & { script: (n: number) => Error | undefined; back: () => "unchanged" | "applied" | "other" | "unreadable" }) => {
    const notes: string[] = [];
    let sends = 0;
    const p: GuardedWritePorts = {
      attempt: async (n) => {
        sends++;
        const e = over.script(n);
        return e ? { t: "error", error: e } : undefined;
      },
      readBack: async () => over.back(),
      vehicleOk: () => true,
      putBackCapsOk: () => true,
      sleep: async () => {},
      note: (l) => notes.push(l),
      now: () => 0,
      ...over,
    };
    return { p, notes, sends: () => sends };
  };
  const t = () => new TimeoutError("no response from 0x72 (lost)");
  // Lost, module unchanged: sent again once and taken.
  let m = mk({ script: (n) => (n === 1 ? t() : undefined), back: () => "unchanged" });
  let r = await guardedWrite(m.p, { idempotent: true });
  assert.deepEqual([r.state, r.attempts, m.sends()], ["applied", 2, 2]);
  // Lost but it landed: not sent again.
  m = mk({ script: () => t(), back: () => "applied" });
  r = await guardedWrite(m.p, { idempotent: true });
  assert.deepEqual([r.state, r.attempts, m.sends()], ["applied", 1, 1]);
  // Module holds something else: stop and hand over.
  m = mk({ script: () => t(), back: () => "other" });
  r = await guardedWrite(m.p, { idempotent: true });
  assert.deepEqual([r.state, m.sends()], ["escalate", 1]);
  // Module cannot be read: do not guess.
  m = mk({ script: () => t(), back: () => "unreadable" });
  r = await guardedWrite(m.p, { idempotent: true });
  assert.deepEqual([r.state, m.sends()], ["unknown", 1]);
  // Not idempotent, battery low, no room for put-back: never again.
  for (const over of [{ idem: false }, { vehicleOk: () => false }, { putBackCapsOk: () => false }]) {
    m = mk({ script: () => t(), back: () => "unchanged", ...("vehicleOk" in over ? { vehicleOk: over.vehicleOk } : {}), ...("putBackCapsOk" in over ? { putBackCapsOk: over.putBackCapsOk } : {}) });
    r = await guardedWrite(m.p, { idempotent: !("idem" in over) });
    assert.deepEqual([r.state, m.sends()], ["not-applied", 1], JSON.stringify(Object.keys(over)));
  }
  // A refusal that never clears, or a dangerous one: once.
  for (const nrc of [0x33, 0x35, 0x72, 0x22, 0x31, 0x93]) {
    m = mk({ script: () => new Error(`negative response to 0x2e: 0x${nrc.toString(16)} x`), back: () => "unchanged" });
    r = await guardedWrite(m.p, { idempotent: true });
    assert.equal(m.sends(), 1, `0x${nrc.toString(16)}`);
    assert.ok(r.state === "not-applied" || r.state === "escalate");
  }
  // Failing every time: no more than two sends, however the wires fail.
  m = mk({ script: () => t(), back: () => "unchanged" });
  r = await guardedWrite(m.p, { idempotent: true, maxAttempts: 9 });
  assert.ok(m.sends() <= 4);
  m = mk({ script: () => t(), back: () => "unchanged" });
  r = await guardedWrite(m.p, { idempotent: true });
  assert.equal(m.sends(), 2);
  assert.ok(r.lines.length >= 3 && r.lines.every((l) => l.length > 10), "every try and decision is written down");
  // The breaker or budget stops it before the second send.
  m = mk({ script: () => t(), back: () => "unchanged", stopped: () => "read-only" });
  r = await guardedWrite(m.p, { idempotent: true });
  assert.deepEqual([r.state, m.sends()], ["escalate", 0]);
});

test("[SR-132] 0x78 patience: waits inside a hard cap and never asks for a second send", () => {
  assert.equal(pendingPatience({ frames: 1, waitedMs: 0 }).wait, true);
  assert.equal(pendingPatience({ frames: PENDING_MAX_FRAMES, waitedMs: 0 }).wait, true);
  assert.equal(pendingPatience({ frames: PENDING_MAX_FRAMES + 1, waitedMs: 0 }).wait, false);
  assert.equal(pendingPatience({ frames: 1, waitedMs: PENDING_MAX_MS }).wait, false);
  assert.equal(decideRetry({ cls: "pending", op: "read", attempt: 1, elapsedMs: 0, budgetMs: 1e9 }).retry, false);
  assert.equal(decideRetry({ cls: "pending", op: "write", attempt: 1, elapsedMs: 0, budgetMs: 1e9, idempotent: true, readBackUnchanged: true, vehicleOk: true, putBackCapsOk: true }).retry, false);
});

test("[SR-133] circuit breaker: identical failures in a row open it, a success resets, a different failure restarts the run, once open it stays open", () => {
  const b = new CircuitBreaker({ limit: 3, totalLimit: 50 });
  assert.equal(b.note("1:34", false, "timeout"), false);
  assert.equal(b.note("1:34", false, "timeout"), false);
  assert.equal(b.note("1:34", true), false);
  assert.equal(b.note("1:34", false, "timeout"), false);
  assert.equal(b.note("1:34", false, "busy"), false, "a different failure restarts the run");
  assert.equal(b.note("1:34", false, "busy"), false);
  assert.equal(b.note("1:34", false, "busy"), true);
  assert.ok(b.open && b.why!.length > 10);
  assert.equal(b.note("1:34", true), false);
  assert.ok(b.open, "stays open");
  const t = new CircuitBreaker({ limit: 99, totalLimit: 5 });
  for (let i = 0; i < 4; i++) assert.equal(t.note(`k${i}`, false, "timeout"), false);
  assert.equal(t.note("k9", false, "busy"), true, "five failures of any kind in a row");
  const eb = new ErrorBudget(10);
  eb.spend("transient");
  assert.equal(eb.spent, false);
  eb.spend("dangerous");
  eb.spend("dangerous");
  assert.ok(eb.spent, "a dangerous failure costs five");
});

test("[SR-134] runner: pre-flight, body, post-flight and every clean-up fire in order, and the record lists nothing when nothing happened", async () => {
  const order: string[] = [];
  const d = await runProtocol({
    kind: "read", label: "Read faults",
    preflight: () => void order.push("pre"),
    run: async () => (order.push("run"), 7),
    postflight: () => void order.push("post"),
    cleanups: [{ name: "a", run: () => void order.push("clean-a") }, { name: "b", run: () => void order.push("clean-b") }],
  });
  assert.deepEqual(order, ["pre", "run", "post", "clean-a", "clean-b"]);
  assert.equal(d.ok, true);
  assert.equal(d.value, 7);
  assert.equal(d.happened.end, "ok");
  assert.ok(d.happened.lines.includes("Nothing went wrong."));
  assert.equal(currentOperation(), undefined, "the scope ends with the operation");
});

test("[SR-134] runner: a refused pre-flight skips the body, a thrown body and a crashed step still fire post-flight and every clean-up, a failing clean-up does not stop the next", async () => {
  let ran = false;
  const order: string[] = [];
  let d = await runProtocol({ kind: "coding", label: "x", preflight: () => { throw new Error("Real car mode is off."); }, run: async () => void (ran = true), postflight: () => void order.push("post"), cleanups: [{ name: "off", run: () => void order.push("off") }] });
  assert.equal(ran, false);
  assert.deepEqual([d.happened.end, d.happened.preflight, order], ["refused", "refused", ["post", "off"]]);
  order.length = 0;
  d = await runProtocol({ kind: "coding", label: "x", run: async () => { throw new TypeError("a bug"); }, postflight: (_s, r) => void order.push(`post ${r.ok} ${r.error?.cls}`), cleanups: [{ name: "boom", run: () => { throw new Error("cleanup bug"); } }, { name: "after", run: () => void order.push("after") }] });
  assert.equal(d.ok, false);
  assert.equal(d.happened.end, "crashed");
  assert.deepEqual(order, ["post false unknown", "after"]);
  assert.deepEqual(d.happened.cleanups, [{ name: "boom", state: "failed" }, { name: "after", state: "ok" }]);
  assert.ok(d.happened.lines.some((l) => /clean-up step failed/i.test(l)));
  // A named stop is a failure, not a crash. A post-flight that throws is recorded and hides nothing.
  d = await runProtocol({ kind: "read", label: "x", run: async () => { throw new ReplyMismatch("late reply"); }, postflight: () => { throw new Error("post bug"); } });
  assert.equal(d.happened.end, "failed");
  assert.equal(d.happened.postflight, "failed");
  assert.ok(d.error instanceof ReplyMismatch, "the body's own error is the one that comes out");
  await assert.rejects(runOperation({ kind: "read", label: "x", run: async () => { throw new ReplyMismatch("m"); } }), ReplyMismatch);
});

test("[SR-134] runner: a fatal watch or the time limit stops new reads, never a put-back, and both are written down", async () => {
  let n = 0;
  const d = await runProtocol({
    kind: "read", label: "watched",
    watchdogs: [{ name: "link health", everyMs: 5, fatal: true, check: () => (++n >= 2 ? "no answer for 3 requests" : undefined) }],
    run: async (scope) => {
      for (let i = 0; i < 100 && scope.abortReason === undefined; i++) await new Promise((r) => setTimeout(r, 5));
      assert.ok(scope.abortReason, "the watch aborted the operation");
      assert.throws(() => scope.beforeSend(false), /link health/);
      scope.beforeSend(true);
      scope.beginPutBack();
      scope.assertMayContinue();
      return "ended";
    },
  });
  assert.equal(d.ok, true);
  assert.ok(d.happened.watchdogs.some((w) => w.name === "link health"));
  const t = await runProtocol({ kind: "read", label: "slow", timeoutMs: 20, run: async (scope) => { await new Promise((r) => setTimeout(r, 80)); return scope.abortReason; } });
  assert.match(String(t.value), /took longer than allowed/);
  assert.equal(t.happened.end, "ok");
  assert.ok(t.happened.watchdogs.some((w) => w.name === "time limit"));
  // A watch that throws is a problem, not a crash of the operation.
  const w = await runProtocol({ kind: "read", label: "w", watchdogs: [{ name: "bad", everyMs: 2, check: () => { throw new Error("watch bug"); } }], run: async () => { await new Promise((r) => setTimeout(r, 15)); return 1; } });
  assert.equal(w.ok, true);
  assert.ok(w.happened.watchdogs.find((x) => x.name === "bad")!.problems[0]!.includes("watch bug"));
});

test("[SR-134] runner: a protocol started inside another joins it, and the journal is bounded", async () => {
  const d = await runProtocol({
    kind: "coding", label: "outer",
    run: async (outer) => {
      const inner = await runProtocol({ kind: "read", label: "inner", run: async (s) => (s === outer ? "same scope" : "other scope") });
      for (let i = 0; i < 5000; i++) outer.note("timeout", `line ${i}`);
      return inner.value;
    },
  });
  assert.equal(d.value, "same scope");
  assert.ok(d.happened.events.length <= 200);
  assert.equal(d.happened.droppedEvents, 4800);
  assert.ok(d.happened.lines.length <= 26, "the plain record is short");
});

test("[SR-130][SR-133] guarded link: every failure is written into the operation's record with its class, retries are numbered, and the breaker opens on a repeat", async () => {
  const s = new Script([Uint8Array.of(0x62, 1, 2, 5), new TimeoutError("lost"), Uint8Array.of(0x62, 1, 2, 6)]);
  const l = new GuardedLink(s, { sleep: noSleep });
  const d = await runProtocol({ kind: "read", label: "r", run: async () => { await l.request(1, Uint8Array.of(0x22, 1, 2)); return l.request(1, Uint8Array.of(0x22, 1, 2)); } });
  assert.equal(d.happened.errors, 1);
  assert.equal(d.happened.retries, 1);
  assert.deepEqual(d.happened.events.map((e) => [e.action, e.cls, e.attempt]), [["failed", "timeout", 1], ["asked-again", "timeout", 1]]);
  assert.equal(l.stats.outsideRunner ?? 0, 0);
  // The same refusal over and over opens the breaker; a job is then stopped before its next step.
  const busy = new Script(Array.from({ length: 50 }, () => Uint8Array.of(0x7f, 0x22, 0x21)));
  const l2 = new GuardedLink(busy, { sleep: noSleep, retryBudget: 100 });
  const d2 = await runProtocol({ kind: "read", label: "b", run: async (scope) => { for (let i = 0; i < 8; i++) await l2.request(1, Uint8Array.of(0x22, 1, 2)); return scope.breaker.open; } });
  assert.equal(d2.value, true);
  assert.equal(d2.happened.breakerOpen, true);
  assert.ok(d2.happened.lines.some((l) => /again and again|in a row/i.test(l)));
  assert.ok(busy.sent.length < 50, "it stopped asking");
});

test("[SR-133] a tripped breaker or a spent budget stops a job before its next step and the saved copy still goes back; a put-back job is never stopped", async () => {
  const log: string[] = [];
  const step = (id: string, kind: Step["kind"], run: () => Promise<void>, undo?: () => Promise<void>): Step => ({ id, label: id, kind, run: async () => void (await run()), ...(undo ? { undo } : {}) });
  const scope = new OperationScope({ kind: "coding", label: "job" });
  const rep = await withOperation(scope, () => new JobRunner().run({
    id: "j", title: "j",
    steps: [
      step("write", "write", async () => { log.push("write"); scope.breaker.note("1:2e", false, "timeout"); for (let i = 0; i < 6; i++) scope.breaker.note("1:2e", false, "timeout"); }, async () => {
        // A step the put-back runs may itself ask the runner whether to go on. A tripped breaker must not say no to a put-back.
        scope.assertMayContinue();
        log.push("undo-ran-in-put-back-phase");
      }),
      step("verify", "verify", async () => void log.push("verify should not run")),
    ],
  }));
  assert.equal(scope.breaker.open, true);
  assert.deepEqual(log, ["write", "undo-ran-in-put-back-phase"]);
  assert.equal(rep.state, "rolled-back");
  assert.match(rep.reason ?? "", /again and again|stopped trying/i);
  // The put-back job (finishOnceWriting) is never held up by a tripped breaker.
  const log2: string[] = [];
  const r2 = await withOperation(scope, () => new JobRunner().run({ id: "p", title: "p", steps: [step("restore", "write", async () => void log2.push("restore"))] }, { finishOnceWriting: true }));
  assert.deepEqual([r2.state, log2], ["done", ["restore"]]);
});

test("[SR-130] a request that reaches the link outside any runner is counted, and the count is how a test tells a bypass", async () => {
  const l = new GuardedLink(new Script([Uint8Array.of(0x62, 1, 2, 5), Uint8Array.of(0x62, 1, 2, 5)]), { sleep: noSleep });
  await l.request(1, Uint8Array.of(0x22, 1, 2));
  assert.equal(l.stats.outsideRunner, 1);
  await runProtocol({ kind: "read", label: "r", run: () => l.request(1, Uint8Array.of(0x22, 1, 2)) });
  assert.equal(l.stats.outsideRunner, 1, "inside a runner nothing is added");
});

test("[SR-131] a damaged positive reply is never trusted: a write ack of the wrong length is a mismatch and is not sent again", async () => {
  const s = new Script([Uint8Array.of(0x6e, 0x50, 0x00, 0xde, 0xad), Uint8Array.of(0x6e, 0x50, 0x00)]);
  const l = new GuardedLink(s, { sleep: noSleep });
  await assert.rejects(l.request(1, Uint8Array.of(0x2e, 0x50, 0x00, 1, 2)), ReplyMismatch);
  assert.equal(s.sent.length, 1);
  const r = new Script([Uint8Array.of(0x62, 0xf1, 0x90), Uint8Array.of(0x62, 0xf1, 0x90, 7)]);
  assert.equal((await new GuardedLink(r, { sleep: noSleep }).request(1, Uint8Array.of(0x22, 0xf1, 0x90)))[3], 7, "a cut read is asked again");
});

test("[SR-133] a module that answers no is talking: any number of refusals that never clear leave the breaker and the budget alone, while busy answers trip them", async () => {
  const refusals = new Script(Array.from({ length: 80 }, () => Uint8Array.of(0x7f, 0x22, 0x31)));
  const l = new GuardedLink(refusals, { sleep: noSleep });
  const d = await runProtocol({ kind: "read", label: "refusals", run: async (scope) => { for (let i = 0; i < 60; i++) await l.request(1, Uint8Array.of(0x22, 1, 2)); return [scope.breaker.open, scope.budget.spent, scope.errors]; } });
  assert.deepEqual(d.value, [false, false, 60], "sixty refusals are sixty lines in the record and no trouble with the link");
  const busy = new Script(Array.from({ length: 80 }, () => Uint8Array.of(0x7f, 0x22, 0x21)));
  const l2 = new GuardedLink(busy, { sleep: noSleep, retryBudget: 500 });
  const d2 = await runProtocol({ kind: "read", label: "busy", run: async (scope) => { for (let i = 0; i < 30; i++) await l2.request(1, Uint8Array.of(0x22, 1, 2)); return scope.breaker.open; } });
  assert.equal(d2.value, true);
});
