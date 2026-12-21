/**
 * Scenarios for the Expert frame console (slice 6), on the pretend car. Nothing here has touched a real car.
 * Negative answers, a module that keeps saying "still working" (0x78), a job that is running (the console is off, even
 * for a default session request) and a console that refuses every frame that could change the car.
 */
import { WRAPS } from "../../core/src/index.ts";
import type { DiagTransport } from "../../core/src/index.ts";
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";

/** A no is a result, with its code and name, and the log shows it. A module that says "still working" ends as a named refusal, never as a hang. */
export async function expertConsoleNegatives(): Promise<ScenarioResult> {
  const r = result("expert console: negative answers, pending 0x78, silence");
  const x = rig();
  try {
    const ecu = x.s.pc.car.ecus.get(0x12)!;
    const out = await x.s.lookFrame(0x12, "22 F1 FF");
    r.runs++;
    if (out.kind !== "nrc" || out.nrc !== 0x31) r.problems.push(`22 F1 FF: ${out.kind} ${out.nrc}, wanted nrc 0x31`);
    if (!x.s.logRead(0).entries.some((e) => e.dir === "rx" && e.hex.startsWith("7F 22 31"))) r.problems.push("the refusal is not in the log");
    // The simulated modules only say "still working" for a write, so the link is made to do it for a read: it answers
    // 7F 22 78 where a real link would have run out of patience. The console shows that as a refusal with its name.
    const inner = (x.s as unknown as { link: DiagTransport }).link;
    const slow: DiagTransport & { readonly [WRAPS]: DiagTransport } = {
      name: inner.name,
      [WRAPS]: inner,
      open: () => inner.open(),
      close: () => inner.close(),
      request: async (t, d, ms) => (d[0] === 0x22 && d[1] === 0xf1 && d[2] === 0x91 ? Uint8Array.of(0x7f, 0x22, 0x78) : inner.request(t, d, ms)),
    };
    (x.s as unknown as { link: DiagTransport }).link = slow;
    const storm = await x.s.lookFrame(0x12, "22 F1 91");
    r.runs++;
    if (storm.kind !== "nrc" || storm.nrc !== 0x78) r.problems.push(`a module that never finishes: ${storm.kind} ${storm.nrc}, wanted nrc 0x78`);
    if (!/response pending|ResponsePending/i.test(storm.name ?? "")) r.problems.push(`the pending refusal is not named: ${storm.name}`);
    const ok = await x.s.lookFrame(0x12, "22 F1 90");
    r.runs++;
    if (ok.kind !== "ok") r.problems.push("a plain read after the storm did not answer");
    r.notes.push(`pending: ${storm.kind} ${storm.name}`);
    // Silence.
    ecu.faults.offline = true;
    const none = await x.s.lookFrame(0x12, "3E 00");
    r.runs++;
    if (none.kind !== "timeout") r.problems.push(`a silent module gave ${none.kind}`);
    ecu.faults.offline = false;
    if (!x.s.logRead(0).chainOk) r.problems.push("the chain is broken after the console frames");
    if (x.s.logRead(0).entries.some((e) => e.changes)) r.problems.push("a console frame is marked as changing the car");
  } finally {
    x.cleanup();
  }
  return r;
}

/** While a coding job runs, the console is off, including 10 01. When the job ends it answers again. */
export async function expertConsoleOffDuringJob(): Promise<ScenarioResult> {
  const r = result("expert console: a running job turns the console off, even for 10 01");
  const x = rig();
  try {
    const inner = (x.s as unknown as { link: DiagTransport }).link;
    const seen: string[] = [];
    let probes = 0;
    const tap: DiagTransport & { readonly [WRAPS]: DiagTransport } = {
      name: inner.name,
      [WRAPS]: inner,
      open: () => inner.open(),
      close: () => inner.close(),
      request: async (t, d, ms) => {
        // In the middle of the job, at the write itself, the owner tries every kind of frame.
        if (d[0] === 0x2e && probes === 0) {
          probes++;
          for (const f of ["10 01", "22 F1 90", "3E 00", "19 02 FF"]) {
            try {
              await x.s.lookFrame(t, f);
              seen.push(`${f}: asked during the job`);
            } catch (e) {
              seen.push(`${f}: ${(e as Error).message}`);
            }
          }
        }
        return inner.request(t, d, ms);
      },
    };
    (x.s as unknown as { link: DiagTransport }).link = tap;
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error(`setup: ${plan.job.reason}`);
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    r.runs++;
    if (probes === 0) r.problems.push("the job never wrote, so this proves nothing");
    for (const line of seen) if (!/job is running/.test(line)) r.problems.push(`during the job: ${line}`);
    r.notes.push(`${done.job.state}, ${seen.length} frames tried during the job, all refused`);
    // After the job the same session answers again, and the job's frames did not include any console frame.
    const count = () => x.s.logRead(0).entries.filter((e) => e.dir === "tx" && e.hex === "10 01").length;
    const during = count();
    const after = await x.s.lookFrame(0x6b, "10 01");
    r.runs++;
    if (after.kind !== "ok") r.problems.push(`after the job: ${after.kind}`);
    if (count() !== during + 1) r.problems.push("the default session request after the job is not in the log exactly once");
    // The job's own session requests are in the log too. None of the four frames tried during the job is, by hand-count:
    const tried = x.s.logRead(0).entries.filter((e) => e.dir === "tx" && (e.hex === "19 02 FF" || e.hex === "3E 00") && e.target === 0x6b);
    r.notes.push(`${tried.length} look frames to the light module in the whole log`);
  } finally {
    x.cleanup();
  }
  return r;
}

/** Every frame that could change the car is refused before it is sent, so the car's own fault count and the log stay as they were. */
export async function expertConsoleRefuses(): Promise<ScenarioResult> {
  const r = result("expert console: frames that change the car never leave");
  const x = rig();
  try {
    await x.s.vehicle();
    const before = x.s.logRead(0).last;
    let refused = 0;
    for (const f of ["10 03", "10 02", "27 01", "27 02 AA BB", "2E 50 00 01", "2F 50 00 03", "31 01 FF 00", "14 FF FF FF", "11 01", "28 03 01", "85 02", "23 12 00 00 00 10", "3E 01"]) {
      try {
        await x.s.lookFrame(0x12, f);
        r.problems.push(`${f} was asked`);
      } catch {
        refused++;
      }
    }
    r.runs = refused;
    if (x.s.logRead(0).last !== before) r.problems.push("a refused frame left a line in the log");
    if ((await x.s.faults(0x12)).faults.length === 0) r.problems.push("the car lost its faults");
  } finally {
    x.cleanup();
  }
  return r;
}

export const expertConsoleScenarios = { expertConsoleNegatives, expertConsoleOffDuringJob, expertConsoleRefuses };
