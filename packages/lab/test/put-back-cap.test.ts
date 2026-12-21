import { test } from "node:test";
import assert from "node:assert/strict";
import { LAB_MODULE, RestoreStopped, RollbackFailed, consentFor } from "../src/index.ts";
import { PUT_BACK_RUNS_MAX } from "../src/plan.ts";
import { isChange, makeRig } from "./helpers.ts";

const T = LAB_MODULE;
const AMBIENT = { id: "ambient-colour-count", raw: 2 };
const LAMP = { id: "sim-lamp-delay", raw: 2 };

test("put-back cap: a put-back that keeps failing is tried three times in all, then stopped and left open", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const req = { target: T, backup, changes: [AMBIENT, LAMP] };
  const plan = await r.engine.plan(req);
  // From the real change on, the module is browned out and refuses everything that writes.
  r.hooks.after = (d) => {
    if (isChange(backup)(d)) r.ecu.faults.voltage = 9.0;
  };
  await assert.rejects(() => r.engine.apply(req, consentFor(plan.preview, "t")), RollbackFailed);
  r.hooks.after = undefined;
  const starts = () => r.journal.records().filter((x) => x.ev === "rollback_start").length;
  assert.equal(starts(), 1, "the first put-back was the write's own");
  await assert.rejects(() => r.restart().recover([backup]), RollbackFailed);
  await assert.rejects(() => r.restart().recover([backup]), RollbackFailed);
  assert.equal(starts(), PUT_BACK_RUNS_MAX, "three runs in all");
  // The fourth is refused before it sends anything, even though the module is fine again.
  r.ecu.faults.voltage = 13.8;
  const writesBefore = r.writes();
  await assert.rejects(() => r.restart().recover([backup]), (e: unknown) => e instanceof RestoreStopped && /tried 3 times/.test(e.message));
  assert.equal(r.writes(), writesBefore, "nothing was sent after the cap");
  assert.equal(starts(), PUT_BACK_RUNS_MAX, "no fourth run was started");
  assert.equal(r.journal.openTxns().length, 1, "the write stays open for the owner");
  assert.ok(r.journal.records().some((x) => x.ev === "rollback_stopped" && x.cap === PUT_BACK_RUNS_MAX));
});

test("put-back cap: a config cannot raise it", async () => {
  const r = makeRig({ cfg: { putBackRuns: 50 } });
  const backup = await r.backup();
  const req = { target: T, backup, changes: [AMBIENT, LAMP] };
  const plan = await r.engine.plan(req);
  r.hooks.after = (d) => {
    if (isChange(backup)(d)) r.ecu.faults.voltage = 9.0;
  };
  await assert.rejects(() => r.engine.apply(req, consentFor(plan.preview, "t")), RollbackFailed);
  r.hooks.after = undefined;
  for (let i = 0; i < PUT_BACK_RUNS_MAX - 1; i++) await assert.rejects(() => r.restart().recover([backup]), RollbackFailed);
  await assert.rejects(() => r.restart().recover([backup]), RestoreStopped);
});
