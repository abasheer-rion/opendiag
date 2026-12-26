import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TimeoutError } from "../../core/src/index.ts";
import { DRL_DID, SIM_LIGHT_MODULE, drlBlock, runProtocol } from "../../core/src/pro/index.ts";
import type { OperationScope } from "../../core/src/pro/index.ts";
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
  const dir = mkdtempSync(join(tmpdir(), "pro-write-retry-rt-"));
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
  return r.s.codingApply(plan.proposal.id, "Retry Red Team");
}
const changeFrames = (r: ReturnType<typeof rig>) => r.seen.filter((x) => x.sid === 0x2e && x.change).length;

// Red team (independent-review-agent-14). The first version let the second try go out after the circuit breaker or the error budget had tripped.
// The call goes through the protocol runner, as it does from the window.
async function viaRunner(r: ReturnType<typeof rig>, get: (scope: OperationScope) => void) {
  const d = await runProtocol({ kind: "coding", label: "red team write", run: async (scope) => { get(scope); return apply(r); } });
  assert.equal(d.ok, true);
  return d.value as Awaited<ReturnType<typeof apply>>;
}

test("[SR-133] a tripped circuit breaker stops the second try of a write, and the saved copy still goes back", { timeout: 120_000 }, async () => {
  let scope: OperationScope | undefined;
  let opened = false;
  const r = rig((_n, change) => {
    if (!change) return "ok";
    // More of the same failure on this module: the breaker opens (the limit is four in a row).
    for (let i = 0; i < 4; i++) scope?.breaker.note("light:2e", false, "timeout");
    opened = scope?.breaker.open === true;
    return "lost";
  });
  const done = await viaRunner(r, (sc) => (scope = sc));
  assert.equal(opened, true, "the test did open the breaker");
  assert.notEqual(done.job.state, "done");
  assert.equal(changeFrames(r), 1, "no second try once the breaker is open");
  assert.equal(holds(r.s), original);
});

test("[SR-133] a spent error budget stops the second try of a write", { timeout: 120_000 }, async () => {
  let scope: OperationScope | undefined;
  let spent = false;
  const r = rig((_n, change) => {
    if (!change) return "ok";
    while (scope && !scope.budget.spent) scope.budget.spend("dangerous");
    spent = scope?.budget.spent === true;
    return "lost";
  });
  const done = await viaRunner(r, (sc) => (scope = sc));
  assert.equal(spent, true, "the test did spend the budget");
  assert.notEqual(done.job.state, "done");
  assert.equal(changeFrames(r), 1, "no second try with the budget spent");
  assert.equal(holds(r.s), original);
});
