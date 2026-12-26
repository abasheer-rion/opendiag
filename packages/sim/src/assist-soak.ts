/**
 * Soak: many assisted jobs on the simulated car, each with random trouble. A link that drops, a storm of
 * refusals, a falling battery, a module that resets (even half way through its write), a slow or stale
 * reply, Stop pressed at a random request, and the whole app killed and started again.
 *
 * After every run it checks two things against the car itself, not against the report:
 *   1. the car is left holding exactly its original value or exactly the intended one, never in between,
 *      once the app has been started again and had its chance to finish what it left open; and
 *   2. the report is truthful: it never says "done" unless the car holds the change, never says "as it
 *      was" unless the car holds the original, never claims it read the car when it did not, and never says
 *      nothing was sent when a write frame went out.
 *
 * Everything is made up. No real car or adapter has been tried, and every limit under test is a guess.
 */
import { SimTransport } from "../../core/src/index.ts";
import type { SimEcu } from "../../core/src/index.ts";
import { PRO_ENGINE, SIM_LIGHT_MODULE } from "../../core/src/pro/index.ts";
import type { AssistReport } from "../../core/src/pro/index.ts";
import { assistFor } from "../../desktop/src/pro/assist-run.ts";
import type { AssistView } from "../../desktop/src/pro/assist-run.ts";
import { ProSession } from "../../desktop/src/pro/session.ts";
import { FlakyLink, block, describeMap, eq, level, light, original, result, rig, tally, vaultProblems } from "./car-faults.ts";
import type { Rig, ScenarioResult } from "./car-faults.ts";
import { Rng } from "./rng.ts";

const KINDS = ["link-drop", "kill", "nrc-storm", "voltage-sag", "module-reset", "torn-write", "slow-replies", "cancel", "pending", "corrupt"] as const;
type Kind = (typeof KINDS)[number];

export interface Plan {
  /** What the module held when this run started. The first run starts from the original block, a later one may not. */
  base?: Uint8Array;
  /** A canary-only run: the module is written its own value and the change is never sent. */
  canary?: boolean;
  value: number;
  kinds: Kind[];
  /** Request number at which Stop is pressed, if it is. */
  stopAt?: number;
  /** Request number at which the battery falls and stays down, if it does. */
  sagAt?: number;
  killAt?: number;
}

const holdsOf = (x: Rig, value: number, base: Uint8Array = original()): "original" | "intended" | "other" => (eq(block(x.s), base) ? "original" : eq(block(x.s), level(value)) ? "intended" : "other");

/** Installs the trouble for one run on the rig's link and cars. Returns what the checks need to know. */
function install(x: Rig, rng: Rng, total: number, value: number): Plan {
  const weights: [number, number][] = [[0, 12], [1, 40], [2, 33], [3, 15]];
  const count = rng.weighted(weights);
  const kinds = rng.shuffle(KINDS).slice(0, count);
  const plan: Plan = { value, kinds };
  const timeouts = new Set<number>();
  const hooks: ((n: number) => void)[] = [];
  const faults: ConstructorParameters<typeof FlakyLink>[1] = {};
  const lamp = light(x.s);
  const eng = x.s.pc.car.ecus.get(PRO_ENGINE) as SimEcu;
  const at = () => rng.int(0, total + 8);
  for (const k of kinds) {
    const n = at();
    if (k === "link-drop") {
      const m = rng.int(1, 12);
      for (let i = 0; i < m; i++) timeouts.add(n + i);
    } else if (k === "kill") {
      faults.dieAtRequest = Math.min(faults.dieAtRequest ?? Infinity, n);
      plan.killAt = faults.dieAtRequest;
    } else if (k === "nrc-storm") {
      const ecu = rng.pick([lamp, lamp, eng]);
      const sid = rng.pick([0x22, 0x2e, 0x10, 0x19, 0x22]);
      const nrc = rng.pick([0x21, 0x22, 0x31, 0x7f, 0x92, 0x93, 0x13]);
      const times = rng.int(1, 8);
      hooks.push((r) => r === n && (ecu.faults.nrcOnSid = { sid, nrc, times }));
    } else if (k === "voltage-sag") {
      const comesBack = rng.chance(0.5);
      const j = rng.int(2, 40);
      hooks.push((r) => {
        if (r === n) x.s.pc.state.volts = 10.6;
        if (comesBack && r === n + j) x.s.pc.state.volts = 12.8;
      });
      if (!comesBack) plan.sagAt = n;
    } else if (k === "module-reset") {
      const j = rng.int(1, 12);
      hooks.push((r) => {
        if (r === n) lamp.faults.offline = true;
        if (r === n + j) {
          lamp.faults.offline = false;
          // A reset drops the session and the unlock, like the real thing.
          const raw = lamp as unknown as { session: number; unlocked: boolean };
          raw.session = 1;
          raw.unlocked = false;
        }
      });
    } else if (k === "torn-write") {
      const j = rng.int(4, 40);
      hooks.push((r) => {
        if (r === n) lamp.faults.disconnectDuringWrite = true;
        if (r === n + j) lamp.faults.offline = false;
      });
    } else if (k === "slow-replies") {
      if (rng.chance(0.5)) faults.swapAt = n;
      else faults.staleAt = n;
    } else if (k === "cancel") {
      plan.stopAt = n;
      hooks.push((r) => r === n && void assistFor(x.s).stop());
    } else if (k === "pending") {
      const times = rng.int(1, 4);
      hooks.push((r) => r === n && (lamp.faults.pendingReplies = times));
    } else if (k === "corrupt") {
      const times = rng.int(1, 3);
      hooks.push((r) => r === n && (lamp.faults.corruptNextWrites = times));
    }
  }
  x.link.faults = { ...faults, ...(timeouts.size ? { timeoutAt: timeouts } : {}), hook: (r) => hooks.forEach((h) => h(r)) };
  return plan;
}

/** The app is closed and started again on the same folder and the same car. The cable and the module are fine again. */
export function restart(x: Rig): Rig {
  x.s.close();
  for (const e of new Set(x.s.pc.car.ecus.values())) {
    const f = e.faults;
    f.offline = false;
    for (const k of ["nrcOnSid", "nrcOnWrite", "nrcOnWriteTimes", "corruptNextWrites", "disconnectDuringWrite", "pendingReplies", "dropNextReplies"] as const) delete f[k];
  }
  x.s.pc.state.volts = 12.8;
  const s = new ProSession(x.dir);
  (s as unknown as { pc: unknown }).pc = x.s.pc;
  const link = new FlakyLink(new SimTransport(x.s.pc.car));
  (s as unknown as { link: unknown }).link = link;
  return { s, dir: x.dir, link, cleanup: x.cleanup };
}

/** The truth checks for one run. Returns the problems, if any. */
export function judge(x: Rig, plan: Plan, v: AssistView, frames: { n: number; target: number; sid: number; hex: string }[]): string[] {
  const out: string[] = [];
  const r = v.report as AssistReport | null;
  if (!r) return ["no report was made"];
  const truth = holdsOf(x, plan.value, plan.base);
  const said = `${r.headline} ${r.lines.join(" ")}`;
  const orig = Buffer.from(plan.base ?? original()).toString("hex");
  // After a restart the car may hold a torn or corrupted block (the base), and finishing the open write puts the
  // saved copy back. That saved copy is the true original, which is not the base. Both are right to write.
  const saved = Buffer.from(original()).toString("hex");
  const want = Buffer.from(level(plan.value)).toString("hex");
  if (v.active) out.push("the view still says a job is running");
  if (r.verified && r.carHolds !== truth) out.push(`report says the car holds "${r.carHolds}" but it holds "${truth}"`);
  if (r.verified && truth === "other") out.push("a verified report on a half written block");
  if (plan.canary && r.end === "done") out.push("a canary-only run said done");
  if (r.end === "canary-passed" && !(truth === "original" && r.verified && r.wroteToCar)) out.push(`said canary passed but the car holds "${truth}" (verified ${r.verified}, wrote ${r.wroteToCar})`);
  if (r.end === "done" && !(truth === "intended" && r.verified)) out.push(`said done but the car holds "${truth}" (verified ${r.verified})`);
  if (r.end === "needs-answer" && truth !== "intended") out.push(`asked a question but the car holds "${truth}"`);
  if (r.end === "left-as-found" && truth !== "original") out.push(`said left as found but the car holds "${truth}"`);
  if (r.end === "left-as-found" && !r.verified && r.wroteToCar) out.push("said left as found without a read after a write");
  if (r.end === "needs-attention" && r.verified) out.push("needs attention but claims it is verified");
  if (r.end === "refused" && frames.length > 0) out.push("refused but a write frame had been sent");
  if (!r.wroteToCar && frames.length > 0) out.push(`report says nothing was written but ${frames.length} write frames went out`);
  if (frames.length > 0 && /nothing was (sent|written)|no change was sent/i.test(said)) out.push("report says nothing was sent but write frames went out");
  if (r.changed !== (truth === "intended") && r.verified) out.push(`report.changed ${r.changed} but the car holds "${truth}"`);
  // A finished job may carry yellow notes (a lossy link, say). It may not carry a red or a skipped stage.
  if (r.end === "done" && v.stages.some((s) => s.state !== "ok" && s.state !== "warn")) out.push(`done with a stage that is red or not run: ${v.stages.filter((s) => s.state !== "ok" && s.state !== "warn").map((s) => s.n + s.state).join(",")}`);
  if (v.stages.some((s) => s.state === "running" || s.state === "waiting")) out.push(`a stage is still ${v.stages.find((s) => s.state === "running" || s.state === "waiting")!.state} after the run`);
  if (r.end !== "done" && r.end !== "needs-answer" && v.stages.slice(0, 8).every((s) => s.state === "ok")) out.push("not done, but every working stage is green");
  for (const w of frames) {
    if (w.sid !== 0x2e || w.target !== SIM_LIGHT_MODULE) out.push(`a frame other than a light block write went out: ${w.hex.slice(0, 8)} to 0x${w.target.toString(16)}`);
    else if (w.hex.slice(6) !== orig && w.hex.slice(6) !== saved && w.hex.slice(6) !== want) out.push(`a block that is neither the saved nor the intended value was written`);
    else if (plan.canary && w.hex.slice(6) === want) out.push("the change was sent in a canary-only run");
  }
  // Writing stays off after Stop and after a fall of the battery that does not recover.
  if (plan.stopAt !== undefined) for (const w of frames) if (w.hex.slice(6) === want && w.n > plan.stopAt) out.push(`the change was sent after Stop (request ${w.n}, Stop at ${plan.stopAt})`);
  if (plan.sagAt !== undefined) for (const w of frames) if (w.hex.slice(6) === want && w.n > plan.sagAt + 1) out.push(`the change was sent after the battery fell and stayed down (request ${w.n}, fall at ${plan.sagAt})`);
  if (x.s.status().safeMode.state === "armed") out.push("writing is still armed after the run");
  return out;
}

/**
 * `runs` assisted jobs, each with its own random trouble. The same seed gives the same runs. After each,
 * the app is started again when it left something open, and the car must then hold exactly the original
 * or exactly the intended value.
 */
export async function assistedSoak(runs = 200, seed = "assist-soak"): Promise<ScenarioResult> {
  const r = result(`assisted job: ${runs} runs with random trouble`);
  const rng = new Rng(seed);
  const ends = new Map<string, number>();
  const kinds = new Map<string, number>();
  // One clean run tells how long a run is, so the trouble can land anywhere in it.
  let total = 250;
  {
    const x = rig();
    try {
      await assistFor(x.s).start({ value: 1, name: "Soak", ack: false });
      total = x.link.requests;
    } finally {
      x.cleanup();
    }
  }
  let restarts = 0;
  for (let i = 0; i < runs; i++) {
    let x = rig();
    try {
      const value = rng.int(1, 3);
      const canary = rng.chance(0.12);
      const plan = install(x, rng, total, value);
      if (canary) plan.canary = true;
      for (const k of plan.kinds) tally(r, k, kinds);
      const v = await assistFor(x.s).start({ value, name: "Soak", ack: false, canaryOnly: canary });
      r.runs++;
      tally(r, v.report?.end ?? "none", ends);
      for (const p of judge(x, plan, v, x.link.writes)) r.problems.push(`run ${i} (${plan.kinds.join("+") || "clean"}): ${p}`);
      for (const p of await vaultProblems(x.s)) r.problems.push(`run ${i}: ${p}`);

      // Started again: the app finishes what was left open, then the car must be whole.
      let last = v;
      for (let round = 0; round < 3; round++) {
        const open = x.s.status();
        if (!(open.unfinishedWrites > 0 || last.report?.end === "needs-attention" || last.report?.end === "recovered")) break;
        x = restart(x);
        restarts++;
        const base = Uint8Array.from(block(x.s));
        const wasLevel = [1, 2, 3].find((n) => eq(base, level(n)));
        // A run that starts from a value already on the car has no change to make, so it asks for a different one.
        const next = wasLevel === value ? (value % 3) + 1 : value;
        const unfinished = x.s.status().unfinishedWrites > 0;
        last = await assistFor(x.s).start({ value: next, name: "Soak", ack: false, canaryOnly: canary });
        const tag = `run ${i} after restart ${round + 1} (${plan.kinds.join("+") || "clean"})`;
        // A run that first has to finish an open write only claims what it did; the next round judges the car.
        for (const p of judge(x, { value: next, kinds: [], base, ...(canary ? { canary } : {}) }, last, x.link.writes)) if (!unfinished || !/holds|said/.test(p)) r.problems.push(`${tag}: ${p}`);
        if (x.s.status().unfinishedWrites === 0 && x.s.status().stoppedWrites.length === 0 && last.report?.end !== "recovered" && last.report?.end !== "needs-attention") break;
      }
      const levels = [1, 2, 3].some((n) => eq(block(x.s), level(n)));
      const end = eq(block(x.s), original()) || levels ? "whole" : "other";
      if (end === "other") r.problems.push(`run ${i} (${plan.kinds.join("+") || "clean"}): the car was left holding a value that is neither the original nor the intended one`);
      const open = x.s.status();
      if (open.unfinishedWrites > 0 && open.stoppedWrites.length === 0) r.problems.push(`run ${i} (${plan.kinds.join("+") || "clean"}): a write is still open after the app was started again`);
    } finally {
      x.cleanup();
    }
  }
  const done = ends.get("done") ?? 0;
  if (runs >= 40) {
    if ((ends.get("canary-passed") ?? 0) === 0) r.problems.push("no canary-only run passed, so the soak proved nothing about that path");
    if (done === 0) r.problems.push("no run finished cleanly, so the soak proved nothing about a good run");
    if ([...ends.keys()].filter((k) => k !== "done").length === 0) r.problems.push("no run was ever stopped, so the trouble did nothing");
    for (const k of KINDS) if (!kinds.has(k)) r.problems.push(`the trouble "${k}" was never used`);
  }
  r.notes.push(`${describeMap(ends)}; restarts ${restarts}; trouble: ${describeMap(kinds)}`);
  return r;
}

/**
 * `runs` assisted jobs in a row with no trouble at all, twenty to a session (a long vault slows the simulator, not the
 * app). Every one must end "done" with every stage green and a report that matches the car, and every tenth is put
 * back by the one-click Restore.
 */
export async function assistedClean(runs = 100): Promise<ScenarioResult> {
  const r = result(`assisted job: ${runs} clean runs in a row`);
  const ends = new Map<string, number>();
  for (let first = 0; first < runs; first += 20) {
    const x = rig();
    try {
      const a = assistFor(x.s);
      for (let i = first; i < Math.min(runs, first + 20); i++) {
        // Always a different value from the one on the car, so every run has a real change to make.
        const now = [1, 2, 3].find((n) => eq(block(x.s), level(n))) ?? 0;
        const value = (now % 3) + 1;
        const before = x.link.writes.length;
        const startBlock = block(x.s);
        const v = await a.start({ value, name: "Soak", ack: false });
        r.runs++;
        tally(r, v.report?.end ?? "none", ends);
        const plan: Plan = { value, kinds: [], base: Uint8Array.from(startBlock) };
        for (const p of judge(x, plan, v, x.link.writes.slice(before))) r.problems.push(`run ${i}: ${p}`);
        if (v.report?.end !== "done") r.problems.push(`run ${i}: ended "${v.report?.end}" instead of done: ${v.report?.headline}`);
        if (v.stages.some((st) => st.state !== "ok")) r.problems.push(`run ${i}: a stage was not green`);
        if (x.s.status().unfinishedWrites > 0) r.problems.push(`run ${i}: a write was left open`);
        if (i % 10 === 9 && v.report?.canPutBack) {
          const back = await a.answer("put-back");
          tally(r, `restore:${back.report?.end}`, ends);
          if (back.report?.end !== "left-as-found" || !eq(block(x.s), startBlock)) r.problems.push(`run ${i}: the one-click Restore did not put the saved copy back`);
        }
      }
      for (const p of await vaultProblems(x.s)) r.problems.push(p);
    } finally {
      x.cleanup();
    }
  }
  r.notes.push(describeMap(ends));
  return r;
}
