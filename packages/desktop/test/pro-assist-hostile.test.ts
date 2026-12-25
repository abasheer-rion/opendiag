import { test } from "node:test";
import assert from "node:assert/strict";
import { SimTransport } from "../../core/src/index.ts";
import { PRO_ENGINE, STAGES } from "../../core/src/pro/index.ts";
import type { AssistTracker, StageId } from "../../core/src/pro/index.ts";
import { FlakyLink, block, eq, level, light, original, rig } from "../../sim/src/car-faults.ts";
import type { Rig } from "../../sim/src/car-faults.ts";
import { ProSession } from "../src/pro/session.ts";
import { assistFor } from "../src/pro/assist-run.ts";
import type { AssistView } from "../src/pro/assist-run.ts";

const START = { value: 1, name: "Sim Tester", ack: false };
const writes2e = (x: Rig) => x.link.writes.filter((w) => w.sid === 0x2e);
const holds = (x: Rig) => (eq(block(x.s), original()) ? "original" : eq(block(x.s), level(1)) ? "intended" : "other");
const withRig = async (fn: (x: Rig) => Promise<void>, o?: Parameters<typeof rig>[1]) => {
  const x = rig({}, o);
  try {
    await fn(x);
  } finally {
    x.cleanup();
  }
};
const stage = (x: Rig): StageId | undefined => (assistFor(x.s) as unknown as { live?: { tracker: AssistTracker } }).live?.tracker.current;

/** Runs `fn` once, at the first request made while the job works on `at`. */
function atStage(x: Rig, at: StageId, fn: () => void): { fired: () => boolean } {
  let fired = false;
  x.link.faults = {
    hook: () => {
      if (!fired && stage(x) === at) {
        fired = true;
        fn();
      }
    },
  };
  return { fired: () => fired };
}

/** What every ending must satisfy, whatever went wrong on the way. */
function truthful(x: Rig, v: AssistView, why: string): void {
  const r = v.report;
  assert.ok(r, `${why}: a report was made`);
  const h = holds(x);
  assert.notEqual(h, "other", `${why}: the block is whole`);
  if (r.verified) assert.equal(r.carHolds, h, `${why}: a verified report matches the car`);
  if (r.end === "done") assert.equal(h, "intended", `${why}: done means the car holds the change`);
  if (r.end === "left-as-found") assert.equal(h, "original", `${why}: left as found means the original`);
  if (r.end === "left-as-found") assert.equal(x.s.status().unfinishedWrites, 0, `${why}: left as found with a write still open`);
  assert.equal(x.s.status().safeMode.state === "armed", false, `${why}: writing is off`);
  assert.equal(v.active, false, `${why}: not running`);
}

test("hostile: the connection is swapped for a new one at every stage, and the ending is still true", async () => {
  let reached = 0;
  for (const at of STAGES.map((s) => s.id).filter((id) => id !== "identify")) {
    await withRig(async (x) => {
      const hit = atStage(x, at, () => {
        // A reconnect, or another adapter on the same car: a new link object under the session.
        (x.s as unknown as { link: unknown }).link = new FlakyLink(new SimTransport(x.s.pc.car));
      });
      const v = await assistFor(x.s).start(START);
      if (!hit.fired()) return;
      reached++;
      truthful(x, v, `swap at ${at}`);
    });
  }
  assert.ok(reached >= 5, `the swap landed in ${reached} stages`);
});

test("[SR-034] hostile: the ignition goes off at every stage, and the ending is still true", async () => {
  let reached = 0;
  for (const at of STAGES.map((s) => s.id).filter((id) => id !== "identify")) {
    await withRig(async (x) => {
      const hit = atStage(x, at, () => x.s.sim({ ignition: false }));
      const v = await assistFor(x.s).start(START);
      if (!hit.fired()) return;
      x.s.sim({ ignition: true });
      reached++;
      truthful(x, v, `ignition off at ${at}`);
    });
  }
  assert.ok(reached >= 5, `the ignition went off in ${reached} stages`);
});

test("hostile: two clicks on Restore at once send one put-back, and the second is turned away", async () => {
  await withRig(async (x) => {
    await assistFor(x.s).start(START);
    const before = writes2e(x).length;
    const a = assistFor(x.s).answer("put-back");
    await assert.rejects(assistFor(x.s).answer("put-back"), /already being carried out/);
    await assert.rejects(assistFor(x.s).start(START), /running/);
    const v = await a;
    assert.equal(v.report?.end, "left-as-found");
    assert.equal(writes2e(x).length - before, 1, "one put-back write");
    await assert.rejects(assistFor(x.s).answer("put-back"), /nothing to answer/);
    assert.equal(holds(x), "original");
  });
});

test("hostile: a Restore the module refuses is not shown as a success", async () => {
  await withRig(async (x) => {
    const done = await assistFor(x.s).start(START);
    assert.equal(done.report?.end, "done");
    light(x.s).faults.nrcOnWrite = 0x22;
    light(x.s).faults.nrcOnWriteTimes = 99;
    const v = await assistFor(x.s).answer("put-back");
    delete light(x.s).faults.nrcOnWrite;
    assert.equal(holds(x), "intended", "the change is still on");
    assert.equal(v.report?.carHolds, "intended");
    assert.notEqual(v.report?.end, "left-as-found");
    const rep = v.stages.find((s) => s.id === "report")!;
    assert.notEqual(rep.state, "ok", "the last stage is not green after a failed put-back");
    assert.equal(v.report?.verified, false, "an open write means the car is not called checked");
    assert.match(v.report!.lines.join(" "), /still open|did not work/i);
  });
});

test("[SR-092] hostile: Stop pressed twice, and again after the end, always answers", async () => {
  await withRig(async (x) => {
    const hit = atStage(x, "dryrun", () => {
      assistFor(x.s).stop();
      assistFor(x.s).stop();
    });
    const v = await assistFor(x.s).start(START);
    assert.ok(hit.fired());
    truthful(x, v, "double stop");
    assert.equal(assistFor(x.s).stop().stopping, false);
    assert.equal(assistFor(x.s).stop().message, "Nothing is running.");
  });
});

test("[SR-019] hostile: a stale arm cannot write after the job: the link made for the write is dead afterwards", async () => {
  await withRig(async (x) => {
    let kept: { request(t: number, d: Uint8Array): Promise<Uint8Array> } | undefined;
    x.link.faults = {
      hook: () => {
        const a = (x.s as unknown as { armedLink?: typeof kept }).armedLink;
        if (a && !kept) kept = a;
      },
    };
    const v = await assistFor(x.s).start(START);
    assert.equal(v.report?.end, "done");
    assert.ok(kept, "an armed link was seen");
    const before = writes2e(x).length;
    await assert.rejects(kept.request(0x6b, Uint8Array.from([0x2e, 0x50, 0x00, 1, 2, 3])));
    assert.equal(writes2e(x).length, before, "nothing went out on the old arm");
  });
});

test("hostile: another window of the app on the same folder cannot write while a job runs, and the job ends true", async () => {
  await withRig(async (x) => {
    let other: ProSession | undefined;
    let refused = "";
    const hit = atStage(x, "dryrun", () => {
      other = new ProSession(x.dir);
      (other as unknown as { pc: unknown }).pc = x.s.pc;
      (other as unknown as { link: unknown }).link = new FlakyLink(new SimTransport(x.s.pc.car));
      void other.codingPlan("drl-night-dim", 2).then(async (p) => {
        if (!p.proposal) return;
        await other!.codingApply(p.proposal.id, "Other").catch((e: Error) => void (refused = e.message));
      });
    });
    const v = await assistFor(x.s).start(START);
    assert.ok(hit.fired());
    await new Promise((r) => setTimeout(r, 50));
    other?.close();
    assert.equal(v.report?.end, "done", `the job ran: ${v.report?.headline} ${refused}`);
    assert.equal(holds(x), "intended");
  });
});

test("hostile: the engine computer going quiet after the first stage ends with nothing sent and a true report", async () => {
  await withRig(async (x) => {
    const hit = atStage(x, "preflight", () => {
      x.s.pc.car.ecus.get(PRO_ENGINE)!.faults.offline = true;
    });
    const v = await assistFor(x.s).start(START);
    assert.ok(hit.fired());
    truthful(x, v, "engine quiet");
    assert.equal(writes2e(x).length, 0);
  });
});

test("hostile: while a job runs, a reconnect, a second review, a write, a recovery and Real car mode are all turned away", async () => {
  await withRig(async (x) => {
    const tried: string[] = [];
    const hit = atStage(x, "dryrun", () => {
      const s = x.s;
      const attempts: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
        ["connect", () => s.connect("sim")],
        ["plan", () => s.codingPlan("drl-night-dim", 2)],
        ["apply", () => s.codingApply("nope", "Other")],
        ["undo", () => s.codingUndo("nope", "drl-night-dim")],
        ["recover", () => s.recover()],
        ["realcar", async () => s.setRealCar(true, true)],
        ["clear", () => s.clearRun("nope", "other")],
      ];
      for (const [name, fn] of attempts) {
        void Promise.resolve()
          .then(fn)
          .then(() => tried.push(`${name}: allowed`), (e: Error) => tried.push(`${name}: ${/assisted job is running/.test(e.message) ? "held" : e.message}`));
      }
    });
    const v = await assistFor(x.s).start(START);
    assert.ok(hit.fired());
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(tried.sort(), ["apply: held", "clear: held", "connect: held", "plan: held", "realcar: held", "recover: held", "undo: held"]);
    assert.equal(v.report?.end, "done");
    // The hold is gone afterwards: the owner can use the app again.
    await x.s.connect("sim");
  });
});

test("hostile: a refused start and a job that ends badly both let go of the hold", async () => {
  await withRig(async (x) => {
    await assert.rejects(assistFor(x.s).start({ ...START, value: 99 }));
    await x.s.connect("sim");
    x.s.pc.state.volts = 11.0;
    await assistFor(x.s).start(START);
    await x.s.connect("sim");
  });
});

test("hostile: a put-back left open by a stopped answer is not shown as left as found", async () => {
  await withRig(async (x) => {
    await assistFor(x.s).start(START);
    // The module refuses the put-back every time: it ends up stopped on purpose and open.
    light(x.s).faults.corruptNextWrites = 99;
    const v = await assistFor(x.s).answer("put-back");
    delete light(x.s).faults.corruptNextWrites;
    assert.notEqual(v.report?.end, "left-as-found");
    assert.notEqual(v.report?.end, "done");
    assert.notEqual(v.stages.find((s) => s.id === "report")!.state, "ok");
    if (v.report?.verified) assert.equal(v.report.carHolds, holds(x), "a verified claim matches the car");
    assert.equal(v.report?.end, "needs-attention");
  });
});
