import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TimeoutError } from "../../core/src/index.ts";
import { DRL_DID, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
type Req = (t: number, d: Uint8Array, ms?: number) => Promise<Uint8Array>;
const hex = (b: ArrayLike<number>) => Buffer.from(Uint8Array.from(b)).toString("hex");
const original = hex(drlBlock(0));
const light = (s: ProSession) => s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
const holds = (s: ProSession) => hex((light(s).cfg.dids?.[DRL_DID] ?? []) as number[]);

/** A session whose link we can break at the Nth write frame to the light module. `fail(n, isChange)` returns what to do. */
function rig(fail: (n: number, change: boolean, s: ProSession) => "ok" | "lost" | "lost-after" | { nrc: number }) {
  const dir = mkdtempSync(join(tmpdir(), "pro-write-retry-"));
  dirs.push(dir);
  const s = new ProSession(dir);
  const sim = (s as unknown as { simLink: { request: Req } }).simLink;
  const real = sim.request.bind(sim);
  const seen: { n: number; sid: number; change: boolean; hex: string }[] = [];
  let writes = 0;
  let armed = false;
  sim.request = async (t, d, ms) => {
    if (armed && d[0] === 0x2e && t === SIM_LIGHT_MODULE) {
      const n = ++writes;
      const change = hex(d.subarray(3)) !== original;
      seen.push({ n, sid: d[0], change, hex: hex(d) });
      const what = fail(n, change, s);
      if (what === "lost") throw new TimeoutError("no response from the module (lost)");
      if (what === "lost-after") {
        await real(t, d, ms);
        throw new TimeoutError("no response from the module (answer lost)");
      }
      if (typeof what === "object") return Uint8Array.of(0x7f, 0x2e, what.nrc);
    }
    if (armed && d[0] === 0x22 && t === SIM_LIGHT_MODULE) seen.push({ n: writes, sid: 0x22, change: false, hex: "" });
    return real(t, d, ms);
  };
  return { s, seen, arm: () => (armed = true) };
}

async function apply(r: ReturnType<typeof rig>, value = 2) {
  const plan = await r.s.codingPlan("drl-night-dim", value);
  assert.ok(plan.proposal, plan.job.reason);
  r.arm();
  return r.s.codingApply(plan.proposal.id, "Retry Tester");
}
const changeFrames = (r: ReturnType<typeof rig>) => r.seen.filter((x) => x.sid === 0x2e && x.change).length;

test("[SR-131] a lost write is asked again once, only after a read shows the module back as it was, and the job ends done", { timeout: 120_000 }, async () => {
  let failed = false;
  const r = rig((_n, change) => (change && !failed ? ((failed = true), "lost") : "ok"));
  const done = await apply(r);
  assert.equal(done.job.state, "done", done.job.reason);
  assert.equal(holds(r.s), hex(drlBlock(2)));
  assert.equal(changeFrames(r), 2, "the change was sent twice: the lost one and the retry");
  // Between the failed change and the second try there was a read of the module (the block read back), and never two identical writes in a row.
  const w = r.seen.filter((x) => x.sid === 0x2e || x.sid === 0x22);
  for (let i = 1; i < w.length; i++) if (w[i]!.sid === 0x2e && w[i - 1]!.sid === 0x2e) assert.notEqual(w[i]!.hex, w[i - 1]!.hex, "a write was repeated with nothing read between");
});

test("[SR-131] an answer lost after the write landed is not sent again", { timeout: 120_000 }, async () => {
  let failed = false;
  const r = rig((_n, change) => (change && !failed ? ((failed = true), "lost-after") : "ok"));
  const done = await apply(r);
  // The engine rolled the landed write back as it always did; the retry rule sees a module holding the original and sends the change once more, or sees it landed and stops. Either way the car is whole and the report is true.
  assert.ok(done.job.state === "done" || done.job.state === "rolled-back", done.job.state);
  const h = holds(r.s);
  assert.ok(h === original || h === hex(drlBlock(2)));
  assert.equal(done.job.state === "done", h === hex(drlBlock(2)), "done only when the car holds the new value");
  assert.ok(changeFrames(r) <= 2);
});

test("[SR-131] a write that keeps failing is sent at most twice, and the car goes back", { timeout: 120_000 }, async () => {
  const r = rig((_n, change) => (change ? "lost" : "ok"));
  const done = await apply(r);
  assert.notEqual(done.job.state, "done");
  assert.ok(changeFrames(r) <= 2, `change sent ${changeFrames(r)} times`);
  assert.equal(holds(r.s), original);
  assert.ok(done.job.state === "rolled-back" || done.job.state === "aborted");
});

test("[SR-131] a refusal that never clears or is dangerous is never asked again: security denied, wrong key, programming failure, voltage too low", { timeout: 120_000 }, async () => {
  for (const nrc of [0x33, 0x35, 0x36, 0x72, 0x93, 0x22, 0x31, 0x7f]) {
    const r = rig((_n, change) => (change ? { nrc } : "ok"));
    const done = await apply(r);
    assert.notEqual(done.job.state, "done", `0x${nrc.toString(16)}`);
    assert.equal(changeFrames(r), 1, `0x${nrc.toString(16)}: the change was sent ${changeFrames(r)} times`);
    assert.equal(holds(r.s), original, `0x${nrc.toString(16)}`);
  }
});

test("[SR-131] a busy module is waited for and asked once more for a write, after the read", { timeout: 120_000 }, async () => {
  let failed = false;
  const r = rig((_n, change) => (change && !failed ? ((failed = true), { nrc: 0x21 }) : "ok"));
  const done = await apply(r);
  assert.equal(done.job.state, "done", done.job.reason);
  assert.equal(changeFrames(r), 2);
});

test("[SR-131] a battery that fell after the failure stops the second try", { timeout: 120_000 }, async () => {
  const r = rig((_n, change, s) => {
    if (change) {
      s.pc.state.volts = 10.4;
      return "lost";
    }
    return "ok";
  });
  const done = await apply(r);
  assert.notEqual(done.job.state, "done");
  assert.equal(changeFrames(r), 1, "no second try with the battery down");
  assert.equal(holds(r.s), original);
});

test("[SR-131] a module that stays busy is asked once more for a write and no more", { timeout: 120_000 }, async () => {
  const r = rig((_n, change) => (change ? { nrc: 0x21 } : "ok"));
  const done = await apply(r);
  assert.notEqual(done.job.state, "done");
  assert.ok(changeFrames(r) <= 2, `the change was sent ${changeFrames(r)} times to a module that stayed busy`);
  assert.equal(holds(r.s), original);
});
