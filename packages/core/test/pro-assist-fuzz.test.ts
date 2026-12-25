import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAssistReport } from "../src/pro/index.ts";
import type { CarHolds, ReportFacts } from "../src/pro/index.ts";
import type { JobReport } from "../src/pro/jobs.ts";

/** A small seeded generator, so a failure can be replayed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const STATES = ["done", "aborted", "rolled-back", "rollback-failed", "changed", "cancelled"] as const;
const HOLDS: (CarHolds | "not-read")[] = ["original", "intended", "other", "unreadable", "not-read"];

test("[SR-063] fuzz: no combination of facts ever reports success the facts do not support", () => {
  const r = rng(20261220);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  for (let i = 0; i < 20000; i++) {
    const canaryOnly = r() < 0.3;
    const job = (): JobReport => ({ jobId: "j", title: "t", state: pick(STATES) as JobReport["state"], steps: [], ...(r() < 0.3 ? { cancelled: true } : {}), ...(r() < 0.5 ? { reason: "why" } : {}) }) as JobReport;
    const f: ReportFacts = {
      module: "Light module",
      from: "Full brightness",
      to: "Dimmed to 70%",
      holds: pick(HOLDS),
      wroteToCar: r() < 0.6,
      stoppedByOwner: r() < 0.2,
      canaryOnly,
      ...(r() < 0.8 ? { write: job() } : {}),
      ...(r() < 0.8 ? { review: job() } : {}),
      ...(r() < 0.5 ? { copies: { vaultId: "v", extraCopy: "folder", fingerprint: "abc" } } : {}),
      ...(r() < 0.3 ? { autoPutBack: { ok: r() < 0.5, message: "m" } } : {}),
      ...(r() < 0.3 ? { answered: pick(["keep", "put-back"] as const) } : {}),
      ...(r() < 0.3 ? { postWarn: "new code" } : {}),
      ...(r() < 0.3 ? { openWrites: Math.floor(r() * 3) } : {}),
      ...(r() < 0.05 ? { refusal: "no" } : {}),
      ...(r() < 0.05 ? { recovery: { ok: r() < 0.5, message: "m" } } : {}),
    };
    const rep = buildAssistReport(f);
    const why = JSON.stringify({ i, f, end: rep.end });
    const open = (f.openWrites ?? 0) > 0;
    // A claim about the car is only ever made from a read taken after the job.
    if (rep.verified) assert.ok(f.holds !== "not-read" && f.holds !== "unreadable" || !f.wroteToCar, `verified without a read ${why}`);
    if (rep.verified && !f.refusal && !f.recovery && f.holds !== "not-read") assert.equal(rep.carHolds, f.holds, `verified claim differs from the read ${why}`);
    if (rep.end === "done") {
      assert.equal(f.holds, "intended", `done needs the intended value ${why}`);
      assert.equal(f.write?.state, "done", `done needs a finished job ${why}`);
      assert.ok(!open && !canaryOnly && rep.verified, `done with an open write, a canary run, or no read ${why}`);
    }
    if (rep.end === "canary-passed") assert.ok(canaryOnly && f.holds === "original" && f.write?.state === "done" && !open && rep.changed === false, `canary-passed ${why}`);
    if (rep.end === "left-as-found") assert.ok(!open && f.holds !== "intended" && f.holds !== "other" && (f.holds === "original" || !f.wroteToCar), `left-as-found ${why}`);
    if (open && !f.refusal && !f.recovery) assert.ok(rep.end === "needs-attention" || rep.end === "needs-answer" && false || !["done", "canary-passed", "left-as-found", "needs-answer"].includes(rep.end), `open write reported as ${rep.end} ${why}`);
    if (rep.end === "recovered") assert.ok(f.recovery?.ok === true, `recovered without a successful recovery ${why}`);
    if (f.holds === "other") assert.ok(rep.end === "needs-attention" || rep.end === "refused" || rep.end === "recovered", `an unknown value was reported as ${rep.end} ${why}`);
    if (f.canaryOnly && f.holds === "intended") assert.notEqual(rep.end, "canary-passed", why);
    if (f.answered === "put-back" && f.holds === "intended" && !open && !f.refusal && !f.recovery) assert.equal(rep.end, "needs-answer", `a failed put-back must ask again, not say ${rep.end} ${why}`);
    if (rep.canPutBack) assert.equal(f.holds, "intended", `Restore offered when the car does not hold the change ${why}`);
  }
});
