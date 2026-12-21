import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Journal } from "../../lab/src/index.ts";
import { PRO_ENGINE, SIM_LIGHT_MODULE } from "../../core/src/pro/index.ts";
import { block, eq, level, original, rig } from "../../sim/src/car-faults.ts";
import { assistFor } from "../src/pro/assist-run.ts";

const START = { value: 1, name: "Sim Tester", ack: false };

test("review: an earlier write whose saved copy is gone is never reported as finished", async () => {
  const x = rig();
  try {
    // An open write in the journal whose saved copy is not in the vault.
    new Journal(join(x.dir, "write-journal.ndjson")).append("ghost-txn", "txn_open", { module: SIM_LIGHT_MODULE, backup_sha256: "0".repeat(64), original: [], intended: [] });
    assert.equal(x.s.status().unfinishedWrites, 1);
    const before = x.link.writes.length;
    const v = await assistFor(x.s).start(START);
    assert.equal(x.s.status().unfinishedWrites, 1, "the write is still open");
    assert.equal(v.report?.end, "needs-attention", v.report?.headline);
    assert.equal(x.link.writes.length, before, "nothing was sent");
  } finally {
    x.cleanup();
  }
});

test("review: a new job is refused while the last one's question is still open, and the change stays on", async () => {
  const x = rig();
  try {
    let fired = false;
    x.link.faults = { hook: () => { if (!fired && (assistFor(x.s) as unknown as { live?: { tracker: { current?: string } } }).live?.tracker.current === "postflight") { fired = true; (x.s.pc.car.ecus.get(PRO_ENGINE)!.cfg.dtcs ??= []).push({ bytes: [0x01, 0x23, 0x45], status: 0x09 }); } } };
    const v = await assistFor(x.s).start(START);
    assert.equal(v.report?.end, "needs-answer");
    const writes = x.link.writes.length;
    await assert.rejects(assistFor(x.s).start({ ...START, value: 2 }), /question that is still open/);
    assert.equal(x.link.writes.length, writes);
    assert.ok(eq(block(x.s), level(1)));
    const done = await assistFor(x.s).answer("put-back");
    assert.equal(done.report?.end, "left-as-found");
    assert.ok(eq(block(x.s), original()));
  } finally {
    x.cleanup();
  }
});

test("review: the idle screen does not read the module while an answer is going back", async () => {
  const x = rig();
  try {
    await assistFor(x.s).start(START);
    const p = assistFor(x.s).answer("put-back");
    const mid = await assistFor(x.s).view();
    assert.equal(mid.ready.why, "A job is running.");
    await p;
    assert.equal((await assistFor(x.s).view()).ready.why, "");
  } finally {
    x.cleanup();
  }
});
