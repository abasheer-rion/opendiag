/**
 * Scenarios for the airbag (SRS) investigator, on the pretend car. The airbag module is given each case in turn: a seat mat
 * fault, a belt switch fault, a crash flag, an intermittent connector fault, and a clean list. What must stay true however the
 * link behaves: only reads reach the car, the airbag module is never written or cleared, an airbag code is never left out,
 * and a silent link is never reported as a clean list.
 */
import { SRS_CASES, SRS_CASE_IDS, SRS_CLEAR_ROUTE } from "../../core/src/pro/index.ts";
import type { SrsCaseId } from "../../core/src/pro/index.ts";
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";
import { checkRule } from "../../desktop/pro-ui/src/expert/rules-rules.ts";

const READ_ONLY = /^(19(02|04|06)|22)/i;
const hexOf = (d: ArrayLike<number>) => Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");

const EXPECT: Record<SrsCaseId, { urgency: string; family?: string; crash: boolean; codes: number }> = {
  clean: { urgency: "green", crash: false, codes: 0 },
  "seat-mat": { urgency: "red", family: "seat-occupancy", crash: false, codes: 1 },
  "seat-mat-dry": { urgency: "yellow", family: "seat-occupancy", crash: false, codes: 1 },
  "belt-switch": { urgency: "red", family: "belt-switch", crash: false, codes: 1 },
  "crash-flag": { urgency: "red", family: "crash-record", crash: true, codes: 3 },
  "intermittent-connector": { urgency: "yellow", family: "seat-connector", crash: false, codes: 1 },
};

/** Every case: the read matches what was built, it is red or yellow or green as it should be, and only reads were sent. */
export async function srsEveryCase(): Promise<ScenarioResult> {
  const r = result("airbag: every case reads as built, and only reads reach the car");
  const sent: string[] = [];
  const x = rig({ hook: (_n, _t, d) => void sent.push(hexOf(d)) });
  try {
    for (const id of SRS_CASE_IDS) {
      await x.s.sim({ srs: id });
      const got = await x.s.srsRead({ label: "re-check", save: false, lamp: "unknown" });
      const i = got.investigation;
      const want = EXPECT[id];
      r.runs++;
      if (i.urgency !== want.urgency) r.problems.push(`${id}: urgency ${i.urgency}, wanted ${want.urgency}`);
      if (i.codes.length !== want.codes) r.problems.push(`${id}: ${i.codes.length} codes, wanted ${want.codes}`);
      if (want.family && !i.codes.some((c) => c.classification.family === want.family)) r.problems.push(`${id}: no ${want.family} code`);
      if (i.crashPlausible !== want.crash) r.problems.push(`${id}: crash flag ${i.crashPlausible}`);
      if (id === "crash-flag" && i.checks[0]?.id !== "crash-stop") r.problems.push("crash-flag: the plan does not start with stop");
      const built = SRS_CASES.find((c) => c.id === id)!.dtcs.map((d) => d.code);
      if (JSON.stringify(i.codes.map((c) => c.raw)) !== JSON.stringify(built)) r.problems.push(`${id}: the codes shown differ from the codes in the module`);
    }
    for (const f of sent) if (!READ_ONLY.test(f) && !/^(01|02|03|07|09|0a|3e|1001)/i.test(f)) r.problems.push(`a frame that is not a read reached the car: ${f}`);
    const air = sent.filter((f) => f.length > 0);
    r.notes.push(`${r.runs} cases, ${air.length} frames, all reads`);
  } finally {
    x.cleanup();
  }
  return r;
}

/** The link dies, or loses one frame, at every possible request of the read. The answer is never a clean list for a module that did not answer. */
export async function srsLinkSweep(max = 70): Promise<ScenarioResult> {
  const r = result("airbag: the link dies or drops a frame at every request of the read");
  let silent = 0;
  let partial = 0;
  for (const id of ["seat-mat", "crash-flag", "clean"] as const) {
    for (let k = 0; k <= max; k++) {
      for (const mode of ["die", "lose"] as const) {
        const x = rig(mode === "die" ? { dieAtRequest: k } : { timeoutAt: new Set([k]) });
        try {
          await x.s.sim({ srs: id });
          // The sim call itself sends nothing; the faults count requests of the read.
          const got = await x.s.srsRead({ label: "re-check", save: false, lamp: "unknown" });
          const i = got.investigation;
          r.runs++;
          if (!i.answered) silent++;
          else if (i.codes.some((c) => c.snapshot.unread || c.extended.unread)) partial++;
          const truth = SRS_CASES.find((c) => c.id === id)!.dtcs.length;
          if (!i.answered && i.urgency !== "red") r.problems.push(`${id} ${mode} ${k}: no answer shown as ${i.urgency}`);
          if (!i.answered && i.codes.length > 0) r.problems.push(`${id} ${mode} ${k}: codes shown without an answer`);
          if (i.answered && i.codes.length !== truth) r.problems.push(`${id} ${mode} ${k}: ${i.codes.length} codes shown, the module holds ${truth}`);
          if (i.answered && truth > 0 && i.urgency === "green") r.problems.push(`${id} ${mode} ${k}: codes shown as green`);
          for (const c of i.codes) if (!c.snapshot.present && c.snapshot.unread === undefined && !/did not store/.test(c.snapshot.note)) r.problems.push(`${id} ${mode} ${k}: a record note is wrong`);
          if (x.link.writes.length) r.problems.push(`${id} ${mode} ${k}: a write-class frame was sent`);
        } finally {
          x.cleanup();
        }
      }
    }
  }
  r.notes.push(`${silent} reads got no answer and were shown red, ${partial} lost a record and said so`);
  if (silent === 0 || partial === 0) r.problems.push("the sweep never reached a silent or a partial read: it proves nothing");
  return r;
}

/** Every road to a clear or a write of the airbag module, tried. The module ends as it began, and its codes are still shown. */
export async function srsNeverCleared(): Promise<ScenarioResult> {
  const r = result("airbag: nothing clears, writes or hides the airbag module");
  const x = rig();
  try {
    await x.s.sim({ srs: "seat-mat" });
    const ecu = x.s.pc.car.ecus.get(0x01) as unknown as { writeCount: number; cleared: boolean; session: number; unlocked: boolean };
    for (const f of ["14 FF FF FF", "2E F1 90 00", "31 01 FF 00", "2F 01 02 03", "11 01", "10 03", "27 01", "28 03 01", "85 02"]) {
      r.runs++;
      try {
        await x.s.lookFrame(0x01, f);
        r.problems.push(`the console accepted ${f} for the airbag module`);
      } catch {
        // refused, as it must be
      }
    }
    const plan = await x.s.clearPlan({ kind: "module", address: 0x01 });
    if (plan.modules[0]?.willClear) r.problems.push("the clear plan for the airbag module would clear");
    const run = await x.s.clearRun(plan.id, "repair done");
    if (run.job.state !== "aborted") r.problems.push(`the clear job ended ${run.job.state}`);
    const hard = await x.s.clearPlan({ kind: "car" });
    if (hard.modules.find((m) => m.address === 0x01)?.willClear) r.problems.push("a hard clear includes the airbag module");
    for (const rule of [{ kind: "hide", what: "module", module: 1 }, { kind: "skip", what: "module", module: 1 }, { kind: "hide", what: "fault", module: 1, code: "930A60" }]) {
      r.runs++;
      if (checkRule(rule).ok) r.problems.push(`a rule for the airbag module was accepted: ${JSON.stringify(rule)}`);
    }
    if (ecu.writeCount || ecu.cleared || ecu.session !== 1 || ecu.unlocked) r.problems.push("the airbag module saw a write, a clear, a session or an unlock");
    const after = await x.s.srsRead({ label: "re-check", save: false, lamp: "unknown" });
    if (after.investigation.codes.length !== 1) r.problems.push("the code is no longer shown");
    r.notes.push(`${r.runs} attempts refused`);
  } finally {
    x.cleanup();
  }
  return r;
}

/** The whole repair story: read, save, repair (dried, still stored), read again, then gone. The product never clears and says how the owner can. */
export async function srsRepairStory(): Promise<ScenarioResult> {
  const r = result("airbag: read, repair, read again, before and after");
  const x = rig();
  try {
    await x.s.sim({ srs: "seat-mat" });
    const before = await x.s.srsRead({ label: "before repair", save: true, lamp: "on" });
    if (!before.saved) r.problems.push("the first read was not saved");
    await x.s.sim({ srs: "seat-mat-dry" });
    const dried = await x.s.srsRead({ label: "after repair", save: true, lamp: "off", compareTo: before.saved!.id });
    r.runs++;
    if (dried.diff?.verdict !== "better") r.problems.push(`dried: verdict ${dried.diff?.verdict}`);
    if (dried.investigation.codes.length !== 1) r.problems.push("dried: the stored code is not shown");
    if (dried.diff?.clearRoute !== SRS_CLEAR_ROUTE) r.problems.push("dried: the way to have it cleared is not explained");
    if (!dried.diff?.honest.some((h) => /does not clear airbag codes/.test(h))) r.problems.push("dried: the product does not say it does not clear");
    await x.s.sim({ srs: "clean" });
    const gone = await x.s.srsRead({ label: "after repair", save: true, lamp: "off", compareTo: before.saved!.id });
    r.runs++;
    if (gone.diff?.verdict !== "gone") r.problems.push(`clean: verdict ${gone.diff?.verdict}`);
    const hist = await x.s.srsHistory();
    if (hist.length !== 3 || hist.some((h) => !h.ok)) r.problems.push(`history has ${hist.length} reads`);
    if ((await x.s.srsVault.list()).some((m) => !m.ok)) r.problems.push("a saved read does not verify");
    await x.s.sim({ srs: "seat-mat" });
    const back = await x.s.srsRead({ label: "re-check", save: false, lamp: "on", compareTo: gone.saved!.id });
    r.runs++;
    if (back.diff?.codes[0]?.change !== "came-back") r.problems.push(`back: change ${back.diff?.codes[0]?.change}`);
    if (x.link.writes.length) r.problems.push("a write-class frame was sent");
    r.notes.push("before, dried, gone, came back");
  } finally {
    x.cleanup();
  }
  return r;
}

export const srsScenarios = { srsEveryCase, srsLinkSweep, srsNeverCleared, srsRepairStory };
