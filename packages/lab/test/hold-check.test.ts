import { test } from "node:test";
import assert from "node:assert/strict";
import { LAB_MODULE, consentFor } from "../src/index.ts";
import { isChange, makeRig } from "./helpers.ts";

const T = LAB_MODULE;
const AMBIENT = { id: "ambient-colour-count", raw: 2 };
const LAMP = { id: "sim-lamp-delay", raw: 2 };

// Each of these makes one guard in the write engine the only thing standing between a bad event and the car.
// They were added because deleting the guard left every test green (see docs/safety/mutants.json).

test("[SR-041] the car's lock is checked before the first frame: a lost lock means nothing at all is written", async () => {
  const r = makeRig({ holdCheck: () => { throw new Error("this window no longer holds the lock"); } });
  const backup = await r.backup();
  const req = { target: T, backup, changes: [AMBIENT] };
  const out = await r.engine.apply(req, consentFor((await r.engine.plan(req)).preview, "t"));
  assert.equal(out.state, "ABORTED");
  assert.equal(r.writes(), 0, "no frame of any kind was written");
  assert.equal(await r.stateHash(), backup.sha256);
});

test("[SR-041] the lock is checked again between the canary and the change: the change is never sent", async () => {
  let calls = 0;
  const r = makeRig({ holdCheck: () => void (++calls === 2 && (() => { throw new Error("lock lost"); })()) });
  const backup = await r.backup();
  const req = { target: T, backup, changes: [AMBIENT] };
  const out = await r.engine.apply(req, consentFor((await r.engine.plan(req)).preview, "t"));
  assert.notEqual(out.state, "COMMITTED");
  assert.equal(r.sent.filter(isChange(backup)).length, 0, "the change itself never went out");
  assert.equal(await r.stateHash(), backup.sha256);
});

test("[SR-005] a change the module stores wrongly is caught by the block's own read-back, and the reason says so", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const req = { target: T, backup, changes: [AMBIENT] };
  const plan = await r.engine.plan(req);
  const changed = isChange(backup);
  r.hooks.before = (d) => void (changed(d) && (r.ecu.faults.corruptNextWrites = 1));
  const out = await r.engine.apply(req, consentFor(plan.preview, "t"));
  assert.equal(out.state, "ROLLED_BACK");
  assert.match(out.reason ?? "", /read-back of 0x3000 differs/);
  assert.equal(await r.stateHash(), backup.sha256);
});

test("[SR-005] a side effect on another block is caught by the final comparison of the whole module, and is never reported as committed", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const req = { target: T, backup, changes: [LAMP, AMBIENT] };
  const plan = await r.engine.plan(req);
  const changed = isChange(backup);
  // Writing the second block disturbs the first one after the first one was already read back and found good.
  r.hooks.after = (d) => {
    if (changed(d) && ((d[1] as number) << 8 | (d[2] as number)) === 0x3001) {
      const first = r.ecu.cfg.dids?.[0x3000] as number[];
      first[3] = (first[3] as number) ^ 0x01;
    }
  };
  // Never "committed": the final comparison sees the disturbed block, and the put-back refuses to overwrite a value this write did not leave.
  await assert.rejects(r.engine.apply(req, consentFor(plan.preview, "t")), /no longer holds a value this window wrote/);
  assert.ok(r.journal.records().some((x) => x.ev === "fault" && /final read-back does not match the agreed state/.test(String(x.reason))), "the fault is the final comparison");
  assert.ok(!r.journal.records().some((x) => x.ev === "terminal" && x.state === "COMMITTED"));
});
