import { NegativeResponse } from "../uds.ts";
import { TimeoutError } from "../util.ts";
import { nrcPolicy } from "./nrc.ts";
import { CheckFailed, VerifyMismatch } from "./jobs.ts";
import type { JobLog, Step } from "./jobs.ts";
import type { Vault } from "./vault.ts";

/**
 * The checklist engine. A job has three lists:
 *   pre   before anything is sent that changes the car
 *   in    right before the first write, when time has passed since the pre list
 *   post  after the write, to see what it did
 * Each check says what it protects, answers pass / warn / fail / unknown with a reason, and says
 * whether it blocks. A blocking fail or unknown stops the job. Unknown never counts as a pass.
 */
export type Verdict = "pass" | "warn" | "fail" | "unknown";
export type Phase = "pre" | "in" | "post";

export interface Outcome {
  verdict: Verdict;
  /** Plain words, shown next to the check. */
  reason: string;
  /** After a write: the owner may want the saved copy put back. */
  offerRollback?: boolean;
  /** Small facts kept in the saved report (never secrets). */
  data?: Record<string, unknown>;
}

export interface Env {
  /** Runs `fn` once per checklist run and shares the answer between checks. */
  memo<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export interface Check<C> {
  /** Stable id, unique inside one list. */
  id: string;
  phase: Phase;
  /** Plain title for the screen. */
  title: string;
  /** What this check protects, in plain words. */
  protects: string;
  /** A fail or unknown here stops the job. */
  blocking: boolean;
  /** Ids that must not have failed. If one did, this check is not run and says so. */
  requires?: readonly string[];
  /** Longest this check may take. Default 8 s. A silent car gives "unknown", never a guess. */
  timeoutMs?: number;
  run(c: C, env: Env): Promise<Outcome> | Outcome;
}

export interface CheckResult {
  id: string;
  phase: Phase;
  title: string;
  protects: string;
  blocking: boolean;
  verdict: Verdict;
  reason: string;
  /** True when this result stops the job. */
  blocks: boolean;
  offerRollback?: boolean;
  data?: Record<string, unknown>;
  ms: number;
}

export interface ChecklistReport {
  phase: Phase;
  results: CheckResult[];
  blocked: boolean;
  offerRollback: boolean;
  /** One plain line. */
  headline: string;
  startedAt: string;
}

export const pass = (reason: string, data?: Record<string, unknown>): Outcome => ({ verdict: "pass", reason, ...(data ? { data } : {}) });
export const warn = (reason: string, extra: Partial<Outcome> = {}): Outcome => ({ verdict: "warn", reason, ...extra });
export const fail = (reason: string, extra: Partial<Outcome> = {}): Outcome => ({ verdict: "fail", reason, ...extra });
export const unknown = (reason: string): Outcome => ({ verdict: "unknown", reason });

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Turns whatever went wrong inside a check into an honest "unknown" in plain words. */
export function outcomeOfError(e: unknown): Outcome {
  if (e instanceof NegativeResponse) return unknown(`The module said no. ${nrcPolicy(e.nrc).plain}`);
  if (e instanceof TimeoutError) return unknown("The module did not answer, so we cannot say. We stop rather than guess.");
  return unknown(`Could not check: ${msgOf(e)}`);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timer = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new TimeoutError("check timed out")), ms);
  });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

export interface CheckRunOptions {
  now?: () => number;
  wall?: () => Date;
}

/** Runs the checks in order. Every check always gets a result, so the screen shows the whole list. */
export async function runChecks<C>(phase: Phase, checks: readonly Check<C>[], ctx: C, o: CheckRunOptions = {}): Promise<ChecklistReport> {
  const now = o.now ?? (() => performance.now());
  const memos = new Map<string, Promise<unknown>>();
  const env: Env = {
    memo<T>(key: string, fn: () => Promise<T>): Promise<T> {
      let p = memos.get(key) as Promise<T> | undefined;
      if (!p) {
        p = fn();
        memos.set(key, p);
      }
      return p;
    },
  };
  const results: CheckResult[] = [];
  const byId = new Map<string, CheckResult>();
  for (const c of checks) {
    const t0 = now();
    let out: Outcome;
    const bad = c.requires?.map((id) => byId.get(id)).find((r) => r && (r.verdict === "fail" || r.verdict === "unknown"));
    if (bad) {
      out = unknown(`Not checked: "${bad.title}" did not pass first.`);
    } else {
      try {
        out = await withTimeout(Promise.resolve(c.run(ctx, env)), c.timeoutMs ?? 8000);
      } catch (e) {
        out = outcomeOfError(e);
      }
    }
    const r: CheckResult = {
      id: c.id,
      phase: c.phase,
      title: c.title,
      protects: c.protects,
      blocking: c.blocking,
      verdict: out.verdict,
      reason: out.reason,
      blocks: c.blocking && (out.verdict === "fail" || out.verdict === "unknown"),
      ...(out.offerRollback ? { offerRollback: true } : {}),
      ...(out.data ? { data: out.data } : {}),
      ms: Math.max(0, Math.round(now() - t0)),
    };
    results.push(r);
    byId.set(c.id, r);
  }
  const blocked = results.some((r) => r.blocks);
  const offerRollback = results.some((r) => r.offerRollback);
  const n = (v: Verdict) => results.filter((r) => r.verdict === v).length;
  const first = results.find((r) => r.blocks);
  const headline = first
    ? first.reason
    : n("warn") + n("fail") + n("unknown") === 0
      ? "All checks passed."
      : `${n("pass")} passed, ${n("warn") + n("fail") + n("unknown")} with notes.`;
  return { phase, results, blocked, offerRollback, headline, startedAt: (o.wall?.() ?? new Date()).toISOString() };
}

/** Collects the reports of one job, and is saved to the vault at the end of each phase. */
export class ChecklistSink {
  readonly reports: ChecklistReport[] = [];
  readonly vault: Vault;
  readonly vin: string | null;
  readonly label: string;
  readonly log: JobLog | undefined;
  private readonly job: string;
  constructor(o: { vault: Vault; vin: string | null; label: string; job: string; log?: JobLog | undefined }) {
    this.vault = o.vault;
    this.vin = o.vin;
    this.label = o.label;
    this.job = o.job;
    this.log = o.log;
  }
  last(phase: Phase): ChecklistReport | undefined {
    return [...this.reports].reverse().find((r) => r.phase === phase);
  }
  /**
   * Saves the report. Returns an error line if it could not be saved. The caller decides whether
   * that stops the job: before the first write it does, after a write it only becomes a note.
   */
  async save(r: ChecklistReport): Promise<string | undefined> {
    try {
      await this.vault.save("checklist", `${this.label}: ${r.phase === "pre" ? "before" : r.phase === "in" ? "just before writing" : "after"}`, this.vin, r);
      return undefined;
    } catch (e) {
      const m = msgOf(e);
      try {
        await this.log?.append(this.job, "checklist_not_saved", { phase: r.phase, reason: m });
      } catch {
        // The journal is the second place; if it fails too the note below still reaches the screen.
      }
      return m;
    }
  }
}

/**
 * A job step that runs one list. A blocking fail before the write throws CheckFailed, so nothing is
 * sent. After the write the same kind of fail throws VerifyMismatch, which puts the saved copy back.
 */
export function checklistStep<C>(o: {
  id: string;
  label: string;
  phase: Phase;
  checks: readonly Check<C>[];
  ctx: () => C;
  sink: ChecklistSink;
  run?: CheckRunOptions;
}): Step {
  return {
    id: o.id,
    label: o.label,
    kind: o.phase === "post" ? "verify" : "check",
    async run() {
      const report = await runChecks(o.phase, o.checks, o.ctx(), o.run);
      o.sink.reports.push(report);
      const savedErr = await o.sink.save(report);
      if (report.blocked) {
        const bad = report.results.find((r) => r.blocks);
        const text = bad?.reason ?? report.headline;
        throw o.phase === "post" ? new VerifyMismatch(text) : new CheckFailed(text);
      }
      if (savedErr !== undefined) {
        if (o.phase !== "post") throw new CheckFailed(`The check results could not be saved (${savedErr}). Nothing was changed.`);
        report.results.push({ id: "saved", phase: "post", title: "Results saved", protects: "A record of what the checks found.", blocking: false, verdict: "warn", reason: `Could not save these results (${savedErr}). They are in the job journal.`, blocks: false, ms: 0 });
      }
      const warns = report.results.filter((r) => r.verdict !== "pass").length;
      return warns === 0 ? `${report.results.length} checks passed` : `${report.results.length - warns} passed, ${warns} with notes`;
    },
  };
}
