import { test } from "node:test";
import assert from "node:assert/strict";
import { PRO_ENGINE, SIM_LIGHT_MODULE, STAGES } from "../../core/src/pro/index.ts";
import type { AssistTracker, StageId } from "../../core/src/pro/index.ts";
import { block, eq, level, light, original, rig } from "../../sim/src/car-faults.ts";
import type { Rig } from "../../sim/src/car-faults.ts";
import { assistFor } from "../src/pro/assist-run.ts";
import type { AssistView } from "../src/pro/assist-run.ts";
import { PRO_CHANNELS, parseAssistAnswer, parseAssistStart, IpcRejected } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";

const START = { value: 1, name: "Sim Tester", ack: false };
const writes2e = (x: Rig) => x.link.writes.filter((w) => w.sid === 0x2e);
const tracker = (x: Rig): AssistTracker => (assistFor(x.s) as unknown as { live: { tracker: AssistTracker } }).live.tracker;

/** Runs `fn` once, at the first request made while the assisted job is working on `stage`. */
function atStage(x: Rig, stage: StageId, fn: () => void): { fired: () => boolean } {
  let fired = false;
  x.link.faults = {
    hook: () => {
      if (fired) return;
      if ((assistFor(x.s) as unknown as { live?: { tracker: AssistTracker } }).live?.tracker.current === stage) {
        fired = true;
        fn();
      }
    },
  };
  return { fired: () => fired };
}

const stateOf = (v: AssistView, id: StageId) => v.stages.find((s) => s.id === id)!.state;
const holds = (x: Rig) => (eq(block(x.s), original()) ? "original" : eq(block(x.s), level(1)) ? "intended" : "other");
const withRig = async (fn: (x: Rig) => Promise<void>, o?: Parameters<typeof rig>[1]) => {
  const x = rig({}, o);
  try {
    await fn(x);
  } finally {
    x.cleanup();
  }
};

test("a clean run goes through all nine stages in order, every one green, and the report is true", async () => {
  await withRig(async (x) => {
    const v = await assistFor(x.s).start(START);
    assert.deepEqual(v.stages.map((s) => s.id), STAGES.map((s) => s.id));
    assert.deepEqual(v.stages.map((s) => s.state), Array(9).fill("ok"));
    assert.equal(v.report?.end, "done");
    assert.equal(v.report?.verified, true);
    assert.equal(v.report?.carHolds, "intended");
    assert.equal(holds(x), "intended");
    // The canary goes first and writes the value the module already holds, then the real change.
    const w = writes2e(x).filter((q) => q.target === SIM_LIGHT_MODULE).map((q) => q.hex.slice(6));
    assert.equal(w[0], Buffer.from(original()).toString("hex"));
    assert.equal(w[1], Buffer.from(level(1)).toString("hex"));
    assert.match(v.report!.copies!.extraCopy, /backup-copies$/);
    assert.equal(x.s.status().safeMode.state, "safe", "writing is off again");
  });
});

test("the order cannot be changed and no stage can be skipped: the only call is start, and it takes a value and a name", () => {
  assert.throws(() => parseAssistStart({ value: 1, name: "A", confirm: true, skip: ["dryrun"] }), IpcRejected);
  assert.throws(() => parseAssistStart({ value: 1, name: "A", confirm: true, stages: [] }), /unknown field/);
  assert.throws(() => parseAssistStart({ value: 9, name: "A", confirm: true }), IpcRejected);
  assert.throws(() => parseAssistStart({ value: 1, name: "A" }), /explicit yes/);
  assert.throws(() => parseAssistAnswer({ choice: "keep" }), /explicit yes/);
  assert.throws(() => parseAssistAnswer({ choice: "later", confirm: true }), IpcRejected);
  assert.deepEqual(parseAssistStart({ value: 2, name: " Ayan ", confirm: true }), { value: 2, name: "Ayan", ack: false, canaryOnly: false });
});

test("through the channel list: start, view, stop and answer exist and nothing else was added", async () => {
  await withRig(async (x) => {
    const d = createProDispatcher(x.s);
    const view = (await handleProIpc(d, PRO_CHANNELS.assistView, undefined)) as { ok: true; data: AssistView };
    assert.equal(view.ok, true);
    assert.equal(view.data.active, false);
    assert.equal(view.data.ready.why, "");
    assert.equal((await handleProIpc(d, PRO_CHANNELS.assistView, { x: 1 })).ok, false);
    const stop = (await handleProIpc(d, PRO_CHANNELS.assistStop, undefined)) as { ok: true; data: { stopping: boolean } };
    assert.equal(stop.data.stopping, false, "nothing to stop");
    const r = (await handleProIpc(d, PRO_CHANNELS.assistStart, { value: 1, name: "Sim Tester", confirm: true })) as { ok: true; data: AssistView };
    assert.equal(r.data.report?.end, "done");
  });
});

/* ------------------------------------------------------------ the failure branch of every stage */

test("stage 1: an engine computer that does not answer refuses the job, and nothing is sent", async () => {
  await withRig(async (x) => {
    x.s.pc.car.ecus.get(PRO_ENGINE)!.faults.offline = true;
    const v = await assistFor(x.s).start(START);
    assert.equal(v.report?.end, "refused");
    assert.equal(stateOf(v, "identify"), "failed");
    assert.equal(v.stages.slice(1, 8).every((s) => s.state === "skipped"), true);
    assert.equal(x.link.writes.length, 0);
    assert.equal(holds(x), "original");
  });
});

test("stage 1: a stopped put-back that is still open refuses the job before anything is read or sent", async () => {
  await withRig(async (x) => {
    // A put-back that keeps failing is stopped on purpose and stays open.
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    light(x.s).faults.corruptNextWrites = 99;
    await x.s.codingApply(plan.proposal!.id, "Sim Tester");
    for (let i = 0; i < 4; i++) await x.s.recover().catch(() => undefined);
    assert.equal(x.s.status().stoppedWrites.length, 1);
    delete light(x.s).faults.corruptNextWrites;
    const before = x.link.writes.length;
    const v = await assistFor(x.s).start(START);
    assert.equal(v.report?.end, "refused");
    assert.match(v.report!.lines[0]!, /stopped on purpose/);
    assert.equal(x.link.writes.length, before);
  });
});

test("stage 1: an earlier write that did not finish is finished first, then the job stops and asks to be started again", async () => {
  await withRig(async (x) => {
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    x.link.faults = { dieAtRequest: x.link.requests + 70 };
    const dead = await x.s.codingApply(plan.proposal!.id, "Sim Tester");
    assert.notEqual(dead.job.state, "done");
    x.link.faults = {};
    if (x.s.status().unfinishedWrites === 0) return; // the cut landed where the job put everything back by itself
    const v = await assistFor(x.s).start(START);
    assert.equal(v.report?.end, "recovered");
    assert.equal(x.s.status().unfinishedWrites, 0);
    assert.ok(holds(x) === "original" || holds(x) === "other" || eq(block(x.s), level(2)));
  });
});

test("stage 2: a low battery stops it at the pre-flight checks, in red, with nothing sent", async () => {
  await withRig(async (x) => {
    x.s.pc.state.volts = 11.2;
    const v = await assistFor(x.s).start(START);
    assert.equal(stateOf(v, "identify"), "ok");
    assert.equal(stateOf(v, "preflight"), "failed");
    assert.match(v.stages[1]!.detail, /12\.5 V|charger/i);
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(v.report?.wroteToCar, false);
    assert.equal(writes2e(x).length, 0);
  });
});

test("stage 3: the module changing under the backup stops it before anything is written", async () => {
  await withRig(async (x) => {
    // After the copy was saved and the dry run is done, someone else changes the module. The copy no longer matches it.
    let fired = false;
    x.link.faults = {
      hook: () => {
        const t = (assistFor(x.s) as unknown as { live?: { tracker: AssistTracker } }).live?.tracker;
        if (!fired && t?.current === "backup" && t.views()[3]!.state === "running") {
          fired = true;
          (light(x.s).cfg.dids as Record<number, number[]>)[0x5000] = [...level(3)];
        }
      },
    };
    const v = await assistFor(x.s).start(START);
    assert.ok(fired);
    assert.equal(stateOf(v, "backup"), "failed");
    assert.match(v.stages[2]!.detail, /no longer holds/);
    assert.equal(v.report?.wroteToCar, false);
    assert.equal(writes2e(x).length, 0);
    assert.notEqual(v.report?.end, "done");
  });
});

test("stage 3: a missing second copy stops it, because one copy in one folder is not enough", async () => {
  await withRig(async (x) => {
    (x.s.mirror as unknown as { holds: () => Promise<boolean> }).holds = async () => false;
    const v = await assistFor(x.s).start(START);
    assert.equal(stateOf(v, "backup"), "failed");
    assert.match(v.stages[2]!.detail, /second copy/);
    assert.equal(writes2e(x).length, 0);
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(holds(x), "original");
  });
});

test("stage 4: a rehearsal that does not match stops it with nothing sent to the car", async () => {
  await withRig(async (x) => {
    x.cleanup();
    const y = rig({}, { session: { twinTweak: (ecu) => { ecu.faults.corruptNextWrites = 99; } } });
    try {
      const v = await assistFor(y.s).start(START);
      assert.equal(stateOf(v, "dryrun"), "failed");
      assert.equal(writes2e(y).length, 0);
      assert.equal(holds(y), "original");
      assert.equal(v.report?.wroteToCar, false);
    } finally {
      y.cleanup();
    }
  });
});

test("stage 5: the battery falling just before arming stops it in the in-flight checks, with nothing written", async () => {
  await withRig(async (x) => {
    atStage(x, "arm", () => { x.s.pc.state.volts = 10.9; });
    const v = await assistFor(x.s).start(START);
    assert.equal(stateOf(v, "arm"), "failed");
    assert.equal(writes2e(x).length, 0);
    assert.equal(v.report?.wroteToCar, false);
    assert.equal(holds(x), "original");
  });
});

test("stage 6: a module that refuses the canary write ends it there, the car is as found, and the real change is never sent", async () => {
  await withRig(async (x) => {
    const at = atStage(x, "canary", () => { Object.assign(light(x.s).faults, { nrcOnWrite: 0x22, nrcOnWriteTimes: 1 }); });
    const v = await assistFor(x.s).start(START);
    assert.ok(at.fired());
    assert.equal(stateOf(v, "canary"), "failed");
    assert.equal(stateOf(v, "write"), "skipped");
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(holds(x), "original");
    assert.equal(writes2e(x).some((w) => w.hex.slice(6) === Buffer.from(level(1)).toString("hex")), false, "the change itself was never sent");
    assert.equal(v.report?.carHolds, "original");
    assert.equal(v.report?.wroteToCar, true);
  });
});

test("stage 7: a real write the module refuses is put back and checked, and the report says the car holds the original", async () => {
  await withRig(async (x) => {
    const at = atStage(x, "write", () => { Object.assign(light(x.s).faults, { nrcOnWrite: 0x22, nrcOnWriteTimes: 1 }); });
    const v = await assistFor(x.s).start(START);
    assert.ok(at.fired());
    assert.equal(stateOf(v, "canary"), "ok");
    assert.equal(stateOf(v, "write"), "failed");
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(holds(x), "original");
  });
});

test("stage 7: a write that lands wrong is caught by the read-back and put back", async () => {
  await withRig(async (x) => {
    atStage(x, "write", () => { light(x.s).faults.corruptNextWrites = 1; });
    const v = await assistFor(x.s).start(START);
    assert.equal(stateOf(v, "write"), "failed");
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(holds(x), "original");
  });
});

test("stage 8: a new fault code in the module that was changed fails the post-flight and puts the saved copy back", async () => {
  await withRig(async (x) => {
    atStage(x, "postflight", () => { (light(x.s).cfg.dtcs ??= []).push({ bytes: [0x01, 0x23, 0x45], status: 0x09 }); });
    const v = await assistFor(x.s).start(START);
    assert.equal(stateOf(v, "postflight"), "failed");
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(holds(x), "original");
    assert.match(v.report!.lines.join(" "), /put back/i);
  });
});

test("stage 8, the one yellow that asks: a new fault code in another module leaves the change on and asks keep or put back", async () => {
  for (const choice of ["keep", "put-back"] as const) {
    await withRig(async (x) => {
      atStage(x, "postflight", () => { (x.s.pc.car.ecus.get(PRO_ENGINE)!.cfg.dtcs ??= []).push({ bytes: [0x01, 0x23, 0x45], status: 0x09 }); });
      const v = await assistFor(x.s).start(START);
      assert.equal(v.report?.end, "needs-answer", v.report?.headline);
      assert.equal(stateOf(v, "postflight"), "warn");
      assert.ok(v.report?.question);
      assert.equal(holds(x), "intended", "nothing is undone by itself");
      const done = await assistFor(x.s).answer(choice);
      if (choice === "keep") {
        assert.equal(done.report?.end, "done");
        assert.equal(holds(x), "intended");
      } else {
        assert.equal(done.report?.end, "left-as-found");
        assert.equal(holds(x), "original");
        assert.equal(done.report?.carHolds, "original");
      }
    });
  }
});

test("stage 9: a record that cannot be saved at the end puts the change back instead of leaving it unrecorded", async () => {
  await withRig(async (x) => {
    const real = x.s.vault.save.bind(x.s.vault);
    x.s.vault.save = (async (kind: Parameters<typeof real>[0], ...rest: unknown[]) => {
      if (kind === "coding-change") throw new Error("disk full");
      return (real as (...a: unknown[]) => unknown)(kind, ...rest);
    }) as typeof x.s.vault.save;
    const v = await assistFor(x.s).start(START);
    assert.notEqual(v.report?.end, "done");
    assert.equal(holds(x), "original");
    assert.equal(v.report?.verified, true);
  });
});

test("the one-click Restore puts the saved copy back after a good job and says so truthfully", async () => {
  await withRig(async (x) => {
    const v = await assistFor(x.s).start(START);
    assert.equal(v.report?.canPutBack, true);
    const back = await assistFor(x.s).answer("put-back");
    assert.equal(back.report?.end, "left-as-found");
    assert.equal(holds(x), "original");
  });
});

test("Restore does not go ahead when something else changed the module since: nothing is sent and the report says the change is still on", async () => {
  await withRig(async (x) => {
    await assistFor(x.s).start(START);
    (light(x.s).cfg.dids as Record<number, number[]>)[0x5000] = [...level(3)];
    const before = writes2e(x).length;
    const back = await assistFor(x.s).answer("put-back");
    assert.equal(writes2e(x).length, before, "no write was sent over someone else's value");
    assert.notEqual(back.report?.end, "left-as-found");
    assert.equal(back.report?.verified === true && back.report.carHolds === "original", false);
  });
});

test("Stop, pressed in every stage, always answers, writing goes off, and the car ends as it was or as intended and the report agrees", async () => {
  for (const stage of STAGES.map((s) => s.id).filter((id) => id !== "identify")) {
    await withRig(async (x) => {
      const at = atStage(x, stage, () => { void assistFor(x.s).stop(); });
      const v = await assistFor(x.s).start(START);
      assert.ok(at.fired(), `stage ${stage} was reached`);
      const h = holds(x);
      assert.notEqual(h, "other", `Stop at ${stage}`);
      assert.equal(v.report?.carHolds === "intended" ? "intended" : v.report?.carHolds === "original" ? "original" : h, h, `report agrees at ${stage}`);
      assert.equal(x.s.status().safeMode.state === "armed", false, "writing is off");
      assert.equal(x.s.status().unfinishedWrites, 0, `nothing left open after Stop at ${stage}`);
    });
  }
});

test("the safe mode strip and the stopped state: a refused job never arms writing", async () => {
  await withRig(async (x) => {
    x.s.pc.state.volts = 11.0;
    await assistFor(x.s).start(START);
    assert.equal(x.s.status().safeMode.state, "safe");
  });
});

test("a second start while one is running is refused", async () => {
  await withRig(async (x) => {
    const a = assistFor(x.s).start(START);
    await assert.rejects(assistFor(x.s).start(START), /running/);
    await a;
  });
});

test("a canary-only run writes the module's own value, never the change, and ends with the original verified", async () => {
  await withRig(async (x) => {
    const v = await assistFor(x.s).start({ ...START, canaryOnly: true });
    assert.equal(v.report?.end, "canary-passed", v.report?.headline);
    assert.equal(v.report?.verified, true);
    assert.equal(v.report?.carHolds, "original");
    assert.equal(v.report?.canPutBack, false);
    assert.equal(stateOf(v, "canary"), "ok");
    assert.equal(stateOf(v, "write"), "skipped");
    assert.equal(v.stages[6]!.detail, "Not sent. This run only tests that the module takes a write and keeps its value.");
    const w = writes2e(x).map((q) => q.hex.slice(6));
    assert.deepEqual(w, [Buffer.from(original()).toString("hex")], "one write, of the value the module already held");
    assert.equal(holds(x), "original");
    await assert.rejects(assistFor(x.s).answer("put-back"), /nothing to answer/);
  });
});

test("a canary-only run whose module refuses the write ends there, red at the canary, and changes nothing", async () => {
  await withRig(async (x) => {
    atStage(x, "canary", () => { Object.assign(light(x.s).faults, { nrcOnWrite: 0x22, nrcOnWriteTimes: 1 }); });
    const v = await assistFor(x.s).start({ ...START, canaryOnly: true });
    assert.equal(stateOf(v, "canary"), "failed");
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(holds(x), "original");
  });
});
