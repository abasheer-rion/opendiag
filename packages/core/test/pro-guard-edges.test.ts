import { test } from "node:test";
import assert from "node:assert/strict";
import { Disarmed, JobRunner, MemoryStorage, Vault, arm, changeSpec } from "../src/pro/index.ts";
import type { Job, Step } from "../src/pro/index.ts";
import { SimTransport } from "../src/sim.ts";
import type { DiagTransport } from "../src/transport.ts";

// Edge cases of guards that other tests only reach by a second route. Each was added because deleting the guard left every
// test green (docs/safety/mutants.json lists the deletion that found it). They are small on purpose.

const T = 0x40;
const DID = 0x3000;
const saved = Uint8Array.of(0x10, 0x20, 0x30, 0x40);
const intended = Uint8Array.of(0x10, 0x21, 0x30, 0x40);
const spec = () => changeSpec(T, new Map([[DID, saved]]), new Map([[DID, intended]]), "none");
const write = (v: Uint8Array) => Uint8Array.of(0x2e, DID >> 8, DID & 0xff, ...v);
const read = Uint8Array.of(0x22, DID >> 8, DID & 0xff);

function car(): DiagTransport & { sent: number[][] } {
  const sent: number[][] = [];
  return Object.assign(new SimTransport(), {
    sent,
    request: async (_t: number, d: Uint8Array) => {
      sent.push([...d]);
      return d[0] === 0x22 ? Uint8Array.of(0x62, d[1]!, d[2]!, ...saved) : d[0] === 0x2e ? Uint8Array.of(0x6e, d[1]!, d[2]!) : Uint8Array.of(d[0]! + 0x40, d[1] ?? 0);
    },
  });
}
const clock = () => {
  const c = { t: 0, now: () => c.t };
  return c;
};

test("[SR-017] armed: when the time runs out between frames, the next tick switches writing off by itself", () => {
  const c = clock();
  let tick!: () => void;
  const a = arm(car(), spec(), { now: c.now, ttlMs: 1000, keepAliveMs: 2000, schedule: (fn) => ((tick = fn), () => undefined) });
  assert.equal(a.armed, true);
  c.t = 5000;
  tick();
  assert.equal(a.status().state, "disarmed", "no frame was sent, and it is off anyway");
  assert.equal(a.status().cause, "expired");
  a.end();
});

test("[SR-018] armed: after the job ends, nothing gets through even when no write was ever sent, a put-back write included", async () => {
  const raw = car();
  const a = arm(raw, spec(), { now: clock().now, ttlMs: 1000, keepAliveMs: false, gapMs: 0 });
  a.end();
  await assert.rejects(a.request(T, read), Disarmed);
  await assert.rejects(a.request(T, write(saved)), Disarmed);
  await assert.rejects(a.request(T, write(intended)), Disarmed);
  assert.equal(raw.sent.length, 0, "nothing reached the car");
});

test("[SR-014] a job's guard is asked before every step: when it says stop, the next step does not run and what was written is put back", async () => {
  let value = "old";
  const ran: string[] = [];
  const step = (id: string, kind: Step["kind"], run: () => void, undo?: () => void): Step => ({ id, label: id, kind, run: async () => void run(), ...(undo ? { undo: async () => void undo() } : {}) });
  const job: Job = {
    id: "j",
    title: "t",
    steps: [step("w", "write", () => { value = "new"; ran.push("w"); }, () => { value = "old"; }), step("v", "verify", () => void ran.push("v"))],
  };
  let asked = 0;
  const rep = await new JobRunner().run(job, { guard: () => { if (++asked === 2) throw new Error("Real car mode was switched off."); } });
  assert.deepEqual(ran, ["w"], "the verify step never ran");
  assert.equal(rep.state, "rolled-back");
  assert.equal(value, "old");
  assert.match(rep.reason ?? "", /Real car mode was switched off/);
});

test("[SR-056] vault: a file whose label was changed is shown as bad although its contents are intact", async () => {
  const store = new MemoryStorage();
  const v = new Vault(store, () => new Date("2026-12-17T10:00:00Z"));
  await v.save("fault-snapshot", "one", "VIN", { x: 1 });
  await v.save("coding-backup", "two", "VIN", { y: 2 });
  const name = store.names()[0]!;
  const text = store.read(name)!;
  assert.match(text, /"label":\s*"one"/);
  store.write(name, text.replace(/"label":(\s*)"one"/, '"label":$1"ONE"'));
  assert.deepEqual((await v.list()).map((m) => m.ok), [false, true]);
});

test("[SR-056] vault: a removed first file breaks the chain after it, and only that file is shown as bad", async () => {
  const store = new MemoryStorage();
  const v = new Vault(store, () => new Date("2026-12-17T10:00:00Z"));
  for (const label of ["a", "b", "c"]) await v.save("fault-snapshot", label, "VIN", { label });
  store.files.delete(store.names()[0]!);
  const list = await v.list();
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((m) => m.ok), [false, true]);
  assert.match(list[0]!.problem ?? "", /does not follow/);
});
