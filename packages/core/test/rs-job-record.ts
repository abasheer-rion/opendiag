/**
 * Scenario recorder for the Rust job engine and assisted job (packages/core-rs/job). Test tooling only: it changes no production file,
 * touches no car and writes nothing but its output. It drives the TypeScript `JobRunner`, `AssistTracker`, `buildAssistReport`,
 * `runAssist` and `answerAssist` with seeded random hosts and writes every call they made and every answer they got, one scenario per
 * line. The Rust test `job/tests/differential.rs` replays them: its machines must make the same calls in the same order and end the same.
 *
 *   node packages/core/test/rs-job-record.ts [--seed N] [--job N] [--run N] [--report N] [--tracker N] [--out FILE]
 */
import { writeFileSync } from "node:fs";
import { AlreadyRolledBack, JobRunner, NothingSent } from "../src/pro/jobs.ts";
import type { Job, JobReport, RunOptions, Step, StepKind, StepRecord, StepState } from "../src/pro/jobs.ts";
import { AssistRefusal, AssistTracker, STAGES, answerAssist, buildAssistReport, runAssist, stageOfStep } from "../src/pro/assist.ts";
import type { AssistPorts, AssistRun, CarHolds, JobPhase, ReportFacts, ReviewResult, StageId } from "../src/pro/assist.ts";
import type { ChecklistReport } from "../src/pro/checklist.ts";
import { OperationScope, withOperation } from "../src/pro/runner.ts";

/** Sizes of the committed corpus (job/testdata/scenarios.jsonl). The TypeScript test regenerates it with these. */
export const COMMITTED = { seed: 1, job: 150, run: 100, report: 40, tracker: 10 };

/**
 * Scenarios added to every recording because chance alone does not reach their path in a corpus this small. `rust-job.test.ts` names the
 * paths and fails when one is no longer reached: after changing a generator, find new seeds for them.
 */
const PINNED = { job: [1000171, 1000179], run: [1000104, 1000119, 1000123, 1000263, 1000399, 1000404, 1000702] };

type Rng = { (): number; int(n: number): number; pick<T>(a: readonly T[]): T; chance(p: number): boolean };
function rng(seed: number): Rng {
  let s = seed >>> 0;
  const f = (() => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  f.int = (n) => Math.floor(f() * n);
  f.pick = (a) => a[f.int(a.length)] as never;
  f.chance = (p) => f() < p;
  return f;
}

const WORDS = ["", "", "The module would not answer.", "Done, with notes: one new code.", "Battery 11.4 V is too low.", " \t\u00a0\ufeff ", "  padded reason  ", "Zündung aus \u{1f697}", "\u0085kept\u0085"];
const LABELS = ["Check the car", "Write the block", "Clear ΟΔΟΣ Faults", "İGNITION Read-Back", "Save A Copy", ""];
const KINDS: StepKind[] = ["check", "read", "backup", "write", "write", "write", "verify", "report"];
const STEP_STATES: StepState[] = ["waiting", "running", "ok", "failed", "skipped", "undone", "undo-failed"];

/* ------------------------------------------------------------------ the job engine */

export async function jobScenario(seed: number): Promise<unknown> {
  const r = rng(seed);
  // Most hosts behave; some throw everywhere, so that the deep branches and the early ones are both reached.
  const trouble = r.pick([0, 0.03, 0.1, 0.35]);
  const cancel = r.pick([0, 0, 0.04, 0.15]);
  const env = { now: r.pick([0, 1000, 1.7e12]), aborted: r.chance(0.03) };
  const ops: unknown[] = [];
  /** Records one call with the answer the host gave, and throws if the answer is a throw. */
  /** The last step run, waiting for the limit the engine gives it. */
  let running: unknown[] | undefined;
  const host = (call: unknown[], canThrow = true, run = false): { detail: string | null; threw?: Error; hang?: boolean } => {
    if (run) running = call;
    env.now += r.int(50);
    if (r.chance(cancel)) env.aborted = true;
    let detail: string | null = null;
    let threw: Error | undefined;
    let kind = "";
    const hang = run && r.chance(trouble / 3);
    if (!hang && canThrow && r.chance(run ? trouble * 2 : trouble / 3)) {
      kind = run ? r.pick(["Error", "Error", "Error", "NothingSent", "AlreadyRolledBack"]) : "Error";
      const m = r.pick(WORDS);
      threw = kind === "NothingSent" ? new NothingSent(m) : kind === "AlreadyRolledBack" ? new AlreadyRolledBack(m) : new Error(m);
    } else if (run && r.chance(0.6)) {
      detail = r.pick(WORDS);
    }
    ops.push({ call, now: env.now, aborted: env.aborted, ...(hang ? { timeout: true } : threw ? { threw: [kind, threw.message] } : { ok: detail }) });
    return { detail, ...(threw ? { threw } : {}), ...(hang ? { hang } : {}) };
  };
  const sync = (call: unknown[], canThrow = true): void => {
    const a = host(call, canThrow);
    if (a.threw) throw a.threw;
  };

  const steps = Array.from({ length: r.int(7) }, (_, i) => ({ id: `s${i}`, label: r.pick(LABELS), kind: r.pick(KINDS), undo: r.chance(0.45) }));
  const job: Job = {
    id: "job-1",
    title: r.pick(["Change a setting", "Clear faults", ""]),
    steps: steps.map((s, i): Step => ({
      id: s.id,
      label: s.label,
      kind: s.kind,
      run: () => {
        const a = host(["run", i], true, true);
        if (a.hang) return new Promise(() => {});
        return a.threw ? Promise.reject(a.threw) : Promise.resolve(a.detail === null ? undefined : a.detail);
      },
      ...(s.undo ? { undo: async () => sync(["undo", i]) } : {}),
    })),
  };
  const timeout = r.pick([undefined, undefined, 1, 499, 500, 1499, 2500, 90_000]);
  const finishOnce = r.chance(0.2);
  const scope = new OperationScope({ kind: "coding", label: "job" });
  Object.assign(scope, {
    assertMayContinue: () => sync(["mayContinue"]),
    beginPutBack: () => sync(["beginPutBack"], r.chance(0.2)),
    endPutBack: () => sync(["endPutBack"], r.chance(0.2)),
  });
  const signal = { get aborted() { return env.aborted; } } as AbortSignal;
  const opts: RunOptions = {
    log: {
      append: (id, event, data) => {
        const d = data ?? {};
        sync(["log", event, ...(event === "job_start" ? [d["title"]] : event === "cancel_honoured" ? [d["before_step"], d["wrote"]] : event === "step_start" ? [d["step"], d["kind"]] : event === "step_failed" || event === "undo_failed" ? [d["step"], d["reason"]] : event === "job_end" ? [d["state"], d["cancelled"] === true, d["cancel_ignored"] === true] : [d["step"]])]);
        if (id !== "job-1") throw new Error("wrong job id");
      },
    },
    ...(timeout === undefined ? {} : { stepTimeoutMs: timeout }),
    signal,
    finishOnceWriting: finishOnce,
    guard: () => sync(["guard"]),
    onStep: (rec, all) => sync(["emit", all.indexOf(rec), all.map(recordJson)]),
    now: () => env.now,
  };
  // A step that never answers ends by the engine's own timer: fire it at once, whatever its length. The length is recorded.
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    running?.push(ms);
    running = undefined;
    return real(fn, 0);
  }) as typeof setTimeout;
  let end: unknown;
  try {
    end = { report: reportJson(await withOperation(scope, () => new JobRunner().run(job, opts))) };
  } catch (e) {
    end = { threw: (e as Error).message };
  } finally {
    globalThis.setTimeout = real;
  }
  return { t: "job", seed, job: { id: job.id, title: job.title, steps }, opts: { timeout: timeout ?? null, finishOnce }, ops, end };
}

const recordJson = (s: StepRecord): unknown => ({ id: s.id, label: s.label, kind: s.kind, state: s.state, detail: s.detail ?? null, ms: s.ms });
const reportJson = (j: JobReport): unknown => ({ jobId: j.jobId, title: j.title, state: j.state, reason: j.reason ?? null, steps: j.steps.map(recordJson), cancelled: j.cancelled === true, cancelIgnored: j.cancelIgnored === true });

/* ------------------------------------------------------------------ made-up job reports, for the assisted job and the report */

function makeChecklist(r: Rng): ChecklistReport[] {
  return Array.from({ length: r.pick([0, 1, 1, 2]) }, () => ({
    phase: r.pick(["pre", "post", "post", "post"]),
    blocked: r.chance(0.15),
    offerRollback: r.chance(0.75),
    results: Array.from({ length: r.int(3) }, () => ({ offerRollback: r.chance(0.6), reason: r.pick(WORDS) })),
  })) as never;
}

function makeJob(r: Rng): JobReport {
  const reason = r.chance(0.5) ? r.pick(WORDS) : undefined;
  return {
    jobId: "w",
    title: "Write",
    state: r.pick(["done", "done", "done", "aborted", "rolled-back", "rollback-failed", "changed"]),
    ...(reason === undefined ? {} : { reason }),
    steps: [],
    ...(r.chance(0.6) ? { checklist: makeChecklist(r) } : {}),
    ...(r.chance(0.1) ? { cancelled: true } : {}),
  };
}

const jobIn = (j: JobReport): unknown => ({ state: j.state, reason: j.reason ?? null, cancelled: j.cancelled === true, checklist: (j.checklist ?? []).map((c) => ({ phase: c.phase, blocked: c.blocked, offerRollback: c.offerRollback, results: c.results.map((x) => ({ offerRollback: x.offerRollback === true, reason: x.reason })) })) });

const IDS = ["gate", "fit", "ack", "safety", "preflight", "read", "backup", "context", "dry-run", "rehearse", "inflight", "arm", "write", "write", "write", "postflight", "postflight", "verify-value", "report", "other"];
const PHASES: JobPhase[] = ["review", "write", "undo"];

/** One thing fed to the tracker, as the desktop app does while a job runs. */
type Feed = ["step", JobPhase, string, StepState, string | null] | ["engine", string];
const feedOne = (t: AssistTracker, f: Feed): void => {
  if (f[0] === "engine") t.engine(f[1]);
  else t.step(f[1], { id: f[2], label: f[2], kind: "check", state: f[3], ...(f[4] === null ? {} : { detail: f[4] }), ms: 0 });
};

function makeFeed(r: Rng, phase: "review" | "write"): Feed[] {
  if (r.chance(0.3)) {
    // Anything at all, in any order.
    return Array.from({ length: r.int(12) }, (): Feed => (r.chance(0.3) ? ["engine", r.pick(["intent", "canary_ok", "other"])] : ["step", r.pick(PHASES), r.pick(IDS), r.pick(STEP_STATES), r.chance(0.5) ? r.pick(WORDS) : null]));
  }
  const ids = phase === "review" ? ["gate", "fit", "ack", "safety", "preflight", "read", "backup", "context", "dry-run"] : ["gate", "fit", "ack", "safety", "preflight", "rehearse", "inflight", "arm", "write", "postflight", "verify-value", "report"];
  const stopAt = r.chance(0.7) ? ids.length : r.int(ids.length);
  const out: Feed[] = [];
  for (let i = 0; i < ids.length && i <= stopAt; i++) {
    const id = ids[i] as string;
    out.push(["step", phase, id, "running", null]);
    if (id === "write") {
      if (r.chance(0.9)) out.push(["engine", "intent"]);
      if (r.chance(0.8)) out.push(["engine", "canary_ok"]);
      if (r.chance(0.6)) out.push(["engine", "intent"]);
    }
    out.push(["step", phase, id, i === stopAt ? "failed" : "ok", r.chance(0.6) ? r.pick(WORDS) : null]);
  }
  return out;
}

/* ------------------------------------------------------------------ the assisted job */

const viewsJson = (t: AssistTracker): unknown => ({
  views: t.views().map((v) => [v.id, v.n, v.title, v.doing, v.state, v.detail]),
  current: t.current ?? null,
  failed: t.failedStage() ?? null,
  canarySeen: t.canarySeen,
  writeStarted: t.writeStarted,
  sentFrames: t.sentFrames,
});

const runJson = (x: AssistRun): unknown => ({
  report: assistReportJson(x.report),
  review: x.review ? x.review.job.state : null,
  write: x.write ? x.write.state : null,
  postWarn: x.postWarn ?? null,
});

function assistReportJson(a: ReturnType<typeof buildAssistReport>): unknown {
  return {
    end: a.end, headline: a.headline, lines: a.lines, carHolds: a.carHolds, verified: a.verified, wroteToCar: a.wroteToCar, changed: a.changed,
    from: a.from, to: a.to, module: a.module, copies: a.copies ? [a.copies.vaultId, a.copies.extraCopy, a.copies.fingerprint] : null,
    canPutBack: a.canPutBack, question: a.question ? [a.question.text, a.question.keep, a.question.putBack] : null,
    failedStage: a.failedStage ?? null, stoppedByOwner: a.stoppedByOwner, canaryOnly: a.canaryOnly,
  };
}

const HOLDS: CarHolds[] = ["original", "intended", "intended", "original", "other", "unreadable"];

export async function runScenario(seed: number): Promise<unknown> {
  const r = rng(seed);
  // Half the runs follow the good path, so that the endings after a finished write are reached too.
  const calm = r.chance(0.5);
  const trouble = calm ? 0 : r.pick([0, 0.02, 0.08, 0.3]);
  const stopP = calm ? 0 : r.pick([0, 0, 0.1, 0.5]);
  const canary = r.chance(0.25);
  const t = new AssistTracker();
  let ops: unknown[] = [];
  let stop = false;
  const answer = (call: unknown[], extra: Record<string, unknown>): void => {
    ops.push({ call, views: viewsJson(t), ...extra });
  };
  /** Throws the recorded throw, or returns. */
  const maybeThrow = (call: unknown[], p: number): void => {
    if (!r.chance(p)) return;
    const refusal = r.chance(0.3);
    const m = r.pick(WORDS);
    answer(call, { threw: [refusal, m] });
    throw refusal ? new AssistRefusal(m) : new Error(m);
  };
  const port = <T>(call: unknown[], value: () => T, json: (v: T) => unknown = (v) => v, p = trouble): T => {
    maybeThrow(call, p);
    const v = value();
    answer(call, { value: json(v) ?? null });
    return v;
  };
  const feed = (phase: "review" | "write"): Feed[] => {
    const f = makeFeed(r, phase);
    for (const x of f) feedOne(t, x);
    return f;
  };
  const outcome = () => ({ ok: r.chance(0.6), message: r.pick(WORDS) });
  const ports: AssistPorts = {
    mode: canary ? "canary" : "change",
    identify: async () => port(["identify"], () => ({ summary: r.pick(WORDS), unfinished: !calm && r.chance(0.12) ? 1 : 0, stopped: !calm && r.chance(0.08) ? 1 : 0 })),
    recoverUnfinished: async () => port(["recover"], outcome),
    review: async () => {
      const f = feed("review");
      maybeThrow(["review", f], trouble);
      const ok = calm || r.chance(0.88);
      const v: ReviewResult = { job: { ...makeJob(r), state: ok ? "done" : "aborted", ...(calm ? { cancelled: false } : {}) }, ok, from: r.pick(["Off", "Off", ""]), to: r.pick(["On", "On", ""]), module: r.pick(["body", "head unit"]) };
      answer(["review", f], { value: { job: jobIn(v.job), ok, from: v.from, to: v.to, module: v.module } });
      return v;
    },
    verifyCopies: async () =>
      port(["copies"], () => {
        const has = r.chance(0.85);
        return { ok: calm || r.chance(0.9), detail: r.pick(WORDS), ...(has ? { copies: { vaultId: "v1", extraCopy: r.pick(["", "your Documents folder"]), fingerprint: "ab12" } } : {}) };
      }, (v) => ({ ok: v.ok, detail: v.detail, copies: v.copies ? [v.copies.vaultId, v.copies.extraCopy, v.copies.fingerprint] : null })),
    write: async () => {
      const f = feed("write");
      maybeThrow(["write", f], trouble * 2);
      const job: JobReport = calm && r.chance(0.8) ? { ...makeJob(r), state: "done", cancelled: false, ...(r.chance(0.5) ? { checklist: [{ phase: "post", blocked: false, offerRollback: true, results: [{ offerRollback: true, reason: "One new code." }] }] as never } : {}) } : makeJob(r);
      answer(["write", f], { value: jobIn(job) });
      return { job };
    },
    holds: async () => port(["holds"], (): CarHolds => (calm && r.chance(0.85) ? (canary ? "original" : "intended") : r.pick(HOLDS))),
    putBack: async () => port(["putBack"], outcome),
    unfinished: () => port(["unfinished"], () => (r.chance(calm ? 0.03 : 0.2) ? 1 + r.int(3) : 0)),
    stopRequested: () => {
      if (r.chance(stopP / 3)) stop = true;
      return port(["stopRequested"], () => stop, (v) => v, trouble / 10);
    },
    disarm: () => port(["disarm"], () => null, (v) => v),
    log: (event, data) => {
      const d = data ?? {};
      const args = event === "assist_read_after" ? [d["job_state"], d["holds"]] : event === "assist_put_back" ? [d["ok"], d["holds"]] : event === "assist_end" ? [d["end"], d["holds"], d["verified"], d["wrote"]] : [];
      port(["log", event, ...args], () => null, (v) => v, trouble / 10);
    },
  };
  const runOps = ops;
  let run: AssistRun | undefined;
  let end: unknown;
  try {
    run = await runAssist(ports, t);
    end = { run: runJson(run), views: viewsJson(t) };
  } catch (e) {
    end = { threw: (e as Error).message, views: viewsJson(t) };
  }
  const answers: unknown[] = [];
  let prior = run;
  for (let i = 0; prior && i < 3 && r.chance(0.8); i++) {
    const choice = r.pick(["keep", "put-back"] as const);
    ops = [];
    try {
      prior = await answerAssist(ports, prior, choice);
      answers.push({ choice, ops, end: { run: runJson(prior) } });
    } catch (e) {
      answers.push({ choice, ops, end: { threw: (e as Error).message } });
      break;
    }
  }
  return { t: "run", seed, canary, ops: runOps, end, answers };
}

/* ------------------------------------------------------------------ the report alone */

export function reportScenario(seed: number): unknown {
  const r = rng(seed);
  const cases = Array.from({ length: 12 }, () => {
    const out = () => ({ ok: r.chance(0.5), message: r.pick(WORDS) });
    const f: ReportFacts = {
      module: "body",
      from: r.pick(["Off", "Off", ""]),
      to: r.pick(["On", "On", ""]),
      holds: r.pick([...HOLDS, "not-read"]),
      wroteToCar: r.chance(0.6),
      stoppedByOwner: r.chance(0.2),
      ...(r.chance(0.1) ? { refusal: r.pick(WORDS) } : {}),
      ...(r.chance(0.06) ? { recovery: out() } : {}),
      ...(r.chance(0.5) ? { review: makeJob(r) } : {}),
      ...(r.chance(0.8) ? { write: makeJob(r) } : {}),
      ...(r.chance(0.6) ? { copies: { vaultId: "v1", extraCopy: r.pick(["", "Documents"]), fingerprint: "ab12" } } : {}),
      ...(r.chance(0.2) ? { failedStage: r.pick(STAGES).id as StageId } : {}),
      ...(r.chance(0.3) ? { autoPutBack: out() } : {}),
      ...(r.chance(0.15) ? { autoRecovery: out() } : {}),
      ...(r.chance(0.4) ? { answered: r.pick(["keep", "put-back"] as const) } : {}),
      ...(r.chance(0.4) ? { postWarn: r.pick(WORDS) } : {}),
      ...(r.chance(0.3) ? { canaryOnly: true } : {}),
      ...(r.chance(0.35) ? { openWrites: r.pick([0, 1, 2, 17]) } : {}),
    };
    return {
      facts: { ...f, review: f.review ? jobIn(f.review) : null, write: f.write ? jobIn(f.write) : null, copies: f.copies ? [f.copies.vaultId, f.copies.extraCopy, f.copies.fingerprint] : null },
      report: assistReportJson(buildAssistReport(f)),
    };
  });
  return { t: "report", seed, cases };
}

/* ------------------------------------------------------------------ the tracker alone, and the fixed tables */

export function trackerScenario(seed: number): unknown {
  const r = rng(seed);
  const t = new AssistTracker();
  t.canaryOnly = r.chance(0.2);
  const stage = () => r.pick(STAGES);
  const ops = Array.from({ length: 30 }, () => {
    const s = stage();
    const key = r.chance(0.8) ? r.pick(s.parts) : "undo";
    const text = r.pick(WORDS);
    const k = r.int(20);
    let op: unknown[];
    if (k < 4) op = ["part", s.id, key, r.chance(0.6) ? text : null];
    else if (k < 6) op = ["begin", s.id, key];
    else if (k < 7) op = ["fail", s.id, text];
    else if (k < 8) op = ["warn", s.id, text];
    else if (k < 9) op = ["note", s.id, text];
    else if (k === 9 && r.chance(0.5)) op = ["close"];
    else if (k === 10) op = ["stopped", text];
    else if (k === 11) op = ["reported", r.pick(["ok", "warn", "failed"]), text];
    else if (k < 14) op = ["engine", r.pick(["intent", "canary_ok", "other"])];
    else op = ["step", r.pick(PHASES), r.pick(IDS), r.pick(STEP_STATES), r.chance(0.5) ? text : null];
    if (op[0] === "part") t.part(s.id, key, (op[3] as string | null) ?? undefined);
    else if (op[0] === "begin") t.begin(s.id, key);
    else if (op[0] === "fail") t.fail(s.id, text);
    else if (op[0] === "warn") t.warn(s.id, text);
    else if (op[0] === "note") t.note(s.id, text);
    else if (op[0] === "close") t.close();
    else if (op[0] === "stopped") t.stopped(text);
    else if (op[0] === "reported") t.reported(op[1] as "ok", text);
    else feedOne(t, op as unknown as Feed);
    return { op, after: viewsJson(t) };
  });
  return { t: "tracker", seed, canary: t.canaryOnly, ops };
}

export function tables(): unknown {
  return {
    t: "tables",
    stages: STAGES.map((s) => [s.id, s.n, s.title, s.doing, s.parts]),
    steps: PHASES.flatMap((p) => IDS.map((id) => [p, id, stageOfStep(p, id) ?? null])),
  };
}

export async function record(n: { seed: number; job: number; run: number; report: number; tracker: number }): Promise<string> {
  const out: string[] = [JSON.stringify(tables())];
  const base = n.seed * 1_000_000;
  for (let i = 0; i < n.job; i++) out.push(JSON.stringify(await jobScenario(base + i)));
  for (let i = 0; i < n.run; i++) out.push(JSON.stringify(await runScenario(base + i)));
  for (let i = 0; i < n.report; i++) out.push(JSON.stringify(reportScenario(base + i)));
  for (let i = 0; i < n.tracker; i++) out.push(JSON.stringify(trackerScenario(base + i)));
  for (const seed of PINNED.job) out.push(JSON.stringify(await jobScenario(seed)));
  for (const seed of PINNED.run) out.push(JSON.stringify(await runScenario(seed)));
  return out.join("\n") + "\n";
}

if (import.meta.main) {
  const arg = (name: string, dflt: number): number => {
    const i = process.argv.indexOf(`--${name}`);
    return i < 0 ? dflt : Number(process.argv[i + 1]);
  };
  const out = process.argv.indexOf("--out");
  const text = await record({ seed: arg("seed", COMMITTED.seed), job: arg("job", COMMITTED.job), run: arg("run", COMMITTED.run), report: arg("report", COMMITTED.report), tracker: arg("tracker", COMMITTED.tracker) });
  if (out < 0) process.stdout.write(text);
  else writeFileSync(process.argv[out + 1] as string, text);
}
