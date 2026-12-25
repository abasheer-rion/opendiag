import { test } from "node:test";
import assert from "node:assert/strict";
import { SimTransport, TimeoutError, demoVehicle } from "../src/index.ts";
import type { DiagTransport } from "../src/index.ts";
import {
  CheckFailed, ChecklistSink, GuardedLink, MemoryStorage, ReplyMismatch, VerifyMismatch, Vault, answers, changesCar, checklistStep, fail, nrcPolicy, pass, runChecks, unknown, warn,
} from "../src/pro/index.ts";
import type { Check } from "../src/pro/index.ts";

type Ctx = { n: number };
const mk = (id: string, blocking: boolean, out: () => ReturnType<typeof pass> | Promise<ReturnType<typeof pass>>, extra: Partial<Check<Ctx>> = {}): Check<Ctx> => ({ id, phase: "pre", title: id, protects: `protects ${id}`, blocking, run: out, ...extra });

test("every negative response code has a policy and none lets a write be retried", () => {
  for (let nrc = 0; nrc < 256; nrc++) {
    const p = nrcPolicy(nrc);
    assert.equal(p.writeRetry, false, `0x${nrc.toString(16)}`);
    assert.ok(p.plain.length > 10);
    assert.ok(p.readRetries >= 0 && p.readRetries <= 3);
  }
  assert.equal(nrcPolicy(0x21).class, "busy");
  assert.equal(nrcPolicy(0x21).readRetries, 3);
  for (const n of [0x22, 0x31, 0x33, 0x35, 0x36, 0x37, 0x7f, 0x93, 0x13]) assert.equal(nrcPolicy(n).readRetries, 0, `0x${n.toString(16)}`);
});

test("what counts as changing the car", () => {
  for (const d of [[0x2e, 0x50, 0], [0x14, 0xff, 0xff, 0xff], [0x27, 1], [0x31, 1, 2, 3], [0x11, 1], [0x10, 0x03]]) assert.equal(changesCar(Uint8Array.from(d)), true, String(d));
  for (const d of [[0x22, 0xf1, 0x90], [0x19, 2, 0xff], [0x3e, 0], [0x01, 0x42], [0x10, 0x01]]) assert.equal(changesCar(Uint8Array.from(d)), false, String(d));
});

test("a reply must answer its own request", () => {
  assert.ok(answers(Uint8Array.of(0x22, 0xf1, 0x90), Uint8Array.of(0x62, 0xf1, 0x90, 1)));
  assert.ok(!answers(Uint8Array.of(0x22, 0xf1, 0x90), Uint8Array.of(0x62, 0xf1, 0x95, 1)), "another DID");
  assert.ok(!answers(Uint8Array.of(0x22, 0xf1, 0x90), Uint8Array.of(0x7e, 0)), "another service");
  assert.ok(answers(Uint8Array.of(0x22, 0xf1, 0x90), Uint8Array.of(0x7f, 0x22, 0x21)));
  assert.ok(!answers(Uint8Array.of(0x22, 0xf1, 0x90), Uint8Array.of(0x7f, 0x2e, 0x21)), "a refusal of another request");
  assert.ok(!answers(Uint8Array.of(0x01, 0x42), Uint8Array.of(0x41, 0x0c, 0, 0)));
});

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

test("a busy module is asked again for a read, up to the limit, and never for a write", async () => {
  const busy = (sid: number) => Uint8Array.of(0x7f, sid, 0x21);
  const s1 = new Script([busy(0x22), busy(0x22), Uint8Array.of(0x62, 1, 2, 9)]);
  const l1 = new GuardedLink(s1, { sleep: noSleep });
  assert.deepEqual([...(await l1.request(1, Uint8Array.of(0x22, 1, 2)))], [0x62, 1, 2, 9]);
  assert.equal(s1.sent.length, 3);
  const s2 = new Script(Array.from({ length: 10 }, () => busy(0x22)));
  const l2 = new GuardedLink(s2, { sleep: noSleep });
  const r = await l2.request(1, Uint8Array.of(0x22, 1, 2));
  assert.equal(r[0], 0x7f, "the refusal is handed back, not hidden");
  assert.equal(s2.sent.length, 4, "one ask and three more, then stop");
  const s3 = new Script([busy(0x2e), Uint8Array.of(0x6e, 1, 2)]);
  const l3 = new GuardedLink(s3, { sleep: noSleep });
  const w = await l3.request(1, Uint8Array.of(0x2e, 1, 2, 3));
  assert.equal(w[0], 0x7f);
  assert.equal(s3.sent.length, 1, "a write is sent once");
});

test("a lost frame is asked again once for a module that has answered, never for a write", async () => {
  const s = new Script([Uint8Array.of(0x62, 1, 2, 5), new TimeoutError("lost"), Uint8Array.of(0x62, 1, 2, 6)]);
  const l = new GuardedLink(s, { sleep: noSleep });
  await l.request(1, Uint8Array.of(0x22, 1, 2));
  const r = await l.request(1, Uint8Array.of(0x22, 1, 2));
  assert.equal(r[3], 6);
  assert.equal(l.stats.timeouts, 1);
  assert.equal(l.stats.retries, 1);
  // A module never heard from is not asked twice.
  const s2 = new Script([new TimeoutError("lost"), Uint8Array.of(0x62, 1, 2, 6)]);
  await assert.rejects(new GuardedLink(s2, { sleep: noSleep }).request(7, Uint8Array.of(0x22, 1, 2)), TimeoutError);
  assert.equal(s2.sent.length, 1);
  // A write that times out is not sent again.
  const s3 = new Script([Uint8Array.of(0x62, 1, 2, 5), new TimeoutError("lost"), Uint8Array.of(0x6e, 1, 2)]);
  const l3 = new GuardedLink(s3, { sleep: noSleep });
  await l3.request(1, Uint8Array.of(0x22, 1, 2));
  await assert.rejects(l3.request(1, Uint8Array.of(0x2e, 1, 2, 3)), TimeoutError);
  assert.equal(s3.sent.length, 2);
});

test("a stray reply is never taken as the answer: reads ask again, writes stop", async () => {
  const stray = Uint8Array.of(0x62, 0xf1, 0x95, 1);
  const s = new Script([stray, Uint8Array.of(0x62, 0xf1, 0x90, 7)]);
  const l = new GuardedLink(s, { sleep: noSleep });
  assert.equal((await l.request(1, Uint8Array.of(0x22, 0xf1, 0x90)))[3], 7);
  assert.equal(l.stats.mismatches, 1);
  const w = new GuardedLink(new Script([Uint8Array.of(0x7e, 0)]), { sleep: noSleep });
  await assert.rejects(w.request(1, Uint8Array.of(0x2e, 0x50, 0, 1)), ReplyMismatch);
});

test("the retry budget runs out: a link that keeps failing stops being asked again", async () => {
  const replies = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? Uint8Array.of(0x62, 1, 2, 1) : new TimeoutError("lost")));
  const s = new Script(replies);
  const l = new GuardedLink(s, { sleep: noSleep, retryBudget: 3 });
  let failures = 0;
  for (let i = 0; i < 40; i++) await l.request(1, Uint8Array.of(0x22, 1, 2)).catch(() => failures++);
  assert.ok(l.stats.retries <= 3);
});

test("a blocking fail or unknown blocks, a warn never does, and nothing is skipped", async () => {
  const rep = await runChecks<Ctx>("pre", [mk("a", true, () => pass("ok")), mk("b", false, () => fail("bad")), mk("c", true, () => warn("meh")), mk("d", true, () => unknown("cannot tell"))], { n: 0 });
  assert.deepEqual(rep.results.map((r) => [r.id, r.verdict, r.blocks]), [["a", "pass", false], ["b", "fail", false], ["c", "warn", false], ["d", "unknown", true]]);
  assert.equal(rep.blocked, true);
  assert.equal(rep.headline, "cannot tell");
  for (const r of rep.results) assert.ok(r.title && r.protects && r.reason);
});

test("an error inside a check is an honest unknown in plain words", async () => {
  const rep = await runChecks<Ctx>("pre", [
    mk("boom", true, () => { throw new Error("x"); }),
    mk("silent", true, async () => { throw new TimeoutError("quiet"); }),
  ], { n: 0 });
  assert.equal(rep.results[0]?.verdict, "unknown");
  assert.match(rep.results[1]!.reason, /rather than guess/);
  assert.equal(rep.blocked, true);
});

test("a check that hangs is stopped and reported as unknown", async () => {
  const rep = await runChecks<Ctx>("pre", [mk("slow", true, () => new Promise(() => {}), { timeoutMs: 20 })], { n: 0 });
  assert.equal(rep.results[0]?.verdict, "unknown");
  assert.equal(rep.results[0]?.blocks, true);
});

test("a check whose requirement failed is not run and says why", async () => {
  let ran = false;
  const rep = await runChecks<Ctx>("pre", [mk("first", true, () => fail("no")), mk("second", true, () => { ran = true; return pass("ok"); }, { requires: ["first"] })], { n: 0 });
  assert.equal(ran, false);
  assert.match(rep.results[1]!.reason, /first.*did not pass/);
});

test("memo shares one answer between checks", async () => {
  let n = 0;
  const checks: Check<Ctx>[] = [
    { ...mk("a", false, () => pass("")), run: async (_c, env) => pass(String(await env.memo("x", async () => ++n))) },
    { ...mk("b", false, () => pass("")), run: async (_c, env) => pass(String(await env.memo("x", async () => ++n))) },
  ];
  const rep = await runChecks<Ctx>("pre", checks, { n: 0 });
  assert.equal(rep.results[0]?.reason, rep.results[1]?.reason);
});

test("the step stops the job before a write when the pre list blocks, and rolls back when the post list blocks", async () => {
  const vault = new Vault(new MemoryStorage());
  const sink = new ChecklistSink({ vault, vin: "V", label: "t", job: "j" });
  const pre = checklistStep<Ctx>({ id: "pre", label: "pre", phase: "pre", checks: [mk("x", true, () => fail("Battery too low"))], ctx: () => ({ n: 0 }), sink });
  await assert.rejects(pre.run(), (e) => e instanceof CheckFailed && /Battery too low/.test(e.message));
  const post = checklistStep<Ctx>({ id: "post", label: "post", phase: "post", checks: [{ ...mk("y", true, () => fail("New code")), phase: "post" }], ctx: () => ({ n: 0 }), sink });
  await assert.rejects(post.run(), (e) => e instanceof VerifyMismatch);
  assert.equal(sink.reports.length, 2);
  assert.equal((await vault.list()).length, 2, "both saved, even though both stopped the job");
  assert.ok((await vault.list()).every((m) => m.ok && m.kind === "checklist"));
});

test("results that cannot be saved stop a job before the write and only warn after it", async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  store.write = () => { throw new Error("disk full"); };
  const sink = new ChecklistSink({ vault, vin: null, label: "t", job: "j" });
  const pre = checklistStep<Ctx>({ id: "pre", label: "pre", phase: "pre", checks: [mk("x", true, () => pass("fine"))], ctx: () => ({ n: 0 }), sink });
  await assert.rejects(pre.run(), /could not be saved/);
  const post = checklistStep<Ctx>({ id: "post", label: "post", phase: "post", checks: [{ ...mk("y", true, () => pass("fine")), phase: "post" }], ctx: () => ({ n: 0 }), sink });
  await post.run();
  assert.equal(sink.reports.at(-1)?.results.at(-1)?.verdict, "warn");
});

test("[SR-062] vault health sees damage, a full disk and a read-only disk", async () => {
  const store = new MemoryStorage();
  const v = new Vault(store, () => new Date("2026-01-01T00:00:00Z"));
  assert.deepEqual(await v.health(), { damaged: 0, writable: true });
  await v.save("checklist", "a", null, { x: 1 });
  store.free = 5;
  store.writable = false;
  const h = await v.health();
  assert.equal(h.freeBytes, 5);
  assert.equal(h.writable, false);
  assert.equal(h.newest, "2026-01-01T00:00:00.000Z");
  const name = store.names()[0]!;
  store.files.set(name, store.files.get(name)!.replace('"a"', '"b"'));
  assert.equal((await v.health()).damaged, 1);
});

test("the simulator transport still works under the guard", async () => {
  const l = new GuardedLink(new SimTransport(demoVehicle()), { sleep: noSleep });
  const r = await l.request(0x7e0, Uint8Array.of(0x01, 0x0c));
  assert.equal(r[0], 0x41);
  assert.equal(l.stats.sent, 1);
});

test("an unlisted service counts as a change, so it is never asked again by a rule", async () => {
  // Memory write, clear emissions codes, access timing, dynamic identifiers, response on event.
  for (const d of [[0x3d, 0, 0, 0], [0x04], [0x83, 1], [0x2c, 1], [0x86, 0], [0x08, 1], [0x99]]) assert.equal(changesCar(Uint8Array.from(d)), true, String(d));
  for (const d of [[0x23, 0x12, 0, 0], [0x03], [0x0a], [0x07]]) assert.equal(changesCar(Uint8Array.from(d)), false, String(d));
  const s = new Script([Uint8Array.of(0x7f, 0x3d, 0x21), Uint8Array.of(0x7d, 0)]);
  const r = await new GuardedLink(s, { sleep: noSleep }).request(1, Uint8Array.of(0x3d, 0, 0, 0));
  assert.equal(r[0], 0x7f);
  assert.equal(s.sent.length, 1, "sent once");
});
