/**
 * The job engine. Every multi-step action on the car is a job: a named list of steps that runs in
 * order, writes a journal line before each step, stops on a failed check before anything is sent,
 * and puts changes back when a later step fails. One job at a time per car.
 */

import type { ChecklistReport } from "./checklist.ts";
import { currentOperation } from "./runner.ts";

export type StepKind = "check" | "read" | "backup" | "write" | "verify" | "report";

export interface Step {
  id: string;
  /** Plain words for the screen. */
  label: string;
  kind: StepKind;
  /** Returns a short plain detail, shown next to the step. Throw to fail it. */
  run(): Promise<string | void>;
  /** Puts this step's change back. Only write steps have one. */
  undo?(): Promise<void>;
}

export interface Job {
  id: string;
  title: string;
  steps: Step[];
}

/** A check said no. Nothing was sent to the car. */
export class CheckFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckFailed";
  }
}

/** Read-back did not match what was meant. Triggers the rollback. */
export class VerifyMismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VerifyMismatch";
  }
}

/** A write step that already put its own change back (and proved it) before giving up. */
export class AlreadyRolledBack extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AlreadyRolledBack";
  }
}

/**
 * A write step that stopped before it sent anything to the car (for example, Cancel was pressed before
 * the first module of a clear). The job is then reported as stopped with nothing changed, not as changed.
 */
export class NothingSent extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NothingSent";
  }
}

export class Busy extends Error {
  constructor() {
    super("Another job is running on this car. Wait for it to finish.");
    this.name = "Busy";
  }
}

export type StepState = "waiting" | "running" | "ok" | "failed" | "skipped" | "undone" | "undo-failed";

export interface StepRecord {
  id: string;
  label: string;
  kind: StepKind;
  state: StepState;
  detail?: string;
  ms: number;
}

/**
 * aborted: stopped before any change, the car is as it was.
 * done: finished and verified.
 * rolled-back: a change was made, then undone and proved undone.
 * changed: something was changed that this job cannot undo (a fault clear). The saved copy is the way back.
 * rollback-failed: the undo did not work. The car may hold the new value. Needs attention.
 */
export type JobState = "done" | "aborted" | "rolled-back" | "rollback-failed" | "changed";

export interface JobReport {
  jobId: string;
  title: string;
  state: JobState;
  reason?: string;
  steps: StepRecord[];
  /** The checklists this job ran, in order. Set by the code that built the job. */
  checklist?: ChecklistReport[];
  /** Cancel stopped this job. The reason then says, in plain words, what was and was not written. */
  cancelled?: boolean;
  /** Cancel was pressed but the job had gone too far to stop, so it finished. The screen must not say it was stopped. */
  cancelIgnored?: boolean;
}

/** Where journal lines go. It must flush before it returns; if it throws, the step is not run. */
export interface JobLog {
  append(job: string, event: string, data?: Record<string, unknown>): void | Promise<void>;
}

export const nullLog: JobLog = { append() {} };

export interface RunOptions {
  log?: JobLog;
  /** Longest a single step may take. A silent car ends the job instead of hanging it. */
  stepTimeoutMs?: number;
  /** Checked between steps. Cancel works until the first write; after that it means roll back. */
  signal?: AbortSignal;
  /**
   * Once a write step has started, Cancel is ignored and the job runs to its end. For a job whose only
   * purpose is to put a saved copy back: stopping it half way would leave the module in between.
   */
  finishOnceWriting?: boolean;
  /**
   * Called before every step. If it throws, the job stops there like a failed step: later steps do
   * not run, and anything already written is put back. Used to stop a job when Real car mode goes off.
   */
  guard?: () => void;
  onStep?: (r: StepRecord, all: readonly StepRecord[]) => void;
  now?: () => number;
}

/** What a stopped job tells the owner. Built from how it ended, so it never claims more than happened. */
export function cancelReason(state: JobState, steps: readonly StepRecord[]): string {
  switch (state) {
    case "aborted":
      return "Stopped by you. Nothing was written to the car.";
    case "rolled-back":
      return "Stopped by you after the change was written. The saved copy was put back and checked.";
    case "rollback-failed":
      return "Stopped by you after the change was written, but the saved copy did not go back. The car may hold the new value. Do not drive or code. Check the car and use the saved copy.";
    case "changed": {
      const sent = steps.filter((s) => s.kind === "write" && (s.state === "ok" || s.state === "failed")).map((s) => s.label.toLowerCase());
      return `Stopped by you. What was already sent (${sent.join(", ") || "a change"}) stays on the car and cannot be put back by this job. The saved copy is in the vault.`;
    }
    case "done":
      return "Finished and checked.";
  }
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function timed<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new Error(`"${label}" took longer than ${Math.round(ms / 1000)} s, so the job stopped`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

export class JobRunner {
  private busy = false;

  get isBusy(): boolean {
    return this.busy;
  }

  async run(job: Job, opts: RunOptions = {}): Promise<JobReport> {
    if (this.busy) throw new Busy();
    this.busy = true;
    try {
      return await this.go(job, opts);
    } finally {
      this.busy = false;
    }
  }

  private async go(job: Job, o: RunOptions): Promise<JobReport> {
    const log = o.log ?? nullLog;
    const rel = currentOperation();
    const now = o.now ?? Date.now;
    const limit = o.stepTimeoutMs ?? 30_000;
    const recs: StepRecord[] = job.steps.map((s) => ({ id: s.id, label: s.label, kind: s.kind, state: "waiting", ms: 0 }));
    const emit = (r: StepRecord) => o.onStep?.(r, recs);
    const finished: number[] = [];
    let wrote = false;
    let failure: { i: number; reason: string; rolledBack: boolean; cancelled?: boolean } | undefined;
    // Cancel is honoured between steps. A put-back job stops listening once its write has started.
    const stopRequested = () => o.signal?.aborted === true && !(o.finishOnceWriting && wrote);
    const end = async (r: JobReport): Promise<JobReport> => {
      if (failure?.cancelled) {
        r.cancelled = true;
        r.reason = cancelReason(r.state, recs);
      } else if (r.state === "done" && o.signal?.aborted) r.cancelIgnored = true;
      await log.append(job.id, "job_end", { state: r.state, ...(r.cancelled ? { cancelled: true } : {}), ...(r.cancelIgnored ? { cancel_ignored: true } : {}) });
      return r;
    };

    await log.append(job.id, "job_start", { title: job.title });
    for (let i = 0; i < job.steps.length; i++) {
      const step = job.steps[i] as Step;
      const rec = recs[i] as StepRecord;
      if (stopRequested()) {
        // Before the first write nothing changed. After it, cancelling means putting the saved copy back.
        failure = { i, reason: wrote ? "Cancelled after the first write." : "Cancelled. Nothing was changed.", rolledBack: false, cancelled: true };
        rec.state = "skipped";
        await log.append(job.id, "cancel_honoured", { before_step: step.id, wrote });
        break;
      }
      rec.state = "running";
      emit(rec);
      const t0 = now();
      try {
        // Journal first. If it cannot be written, the step does not run.
        o.guard?.();
        // The protocol runner's own stop: a tripped breaker, a spent error budget, an aborted operation. A put-back job is never stopped by it.
        if (!o.finishOnceWriting) rel?.assertMayContinue();
        await log.append(job.id, "step_start", { step: step.id, kind: step.kind });
        if (step.kind === "write") wrote = true;
        const detail = await timed(step.run(), limit, step.label);
        rec.state = "ok";
        if (typeof detail === "string") rec.detail = detail;
        rec.ms = now() - t0;
        finished.push(i);
        await log.append(job.id, "step_ok", { step: step.id });
        emit(rec);
      } catch (e) {
        rec.state = "failed";
        rec.detail = msg(e);
        rec.ms = now() - t0;
        emit(rec);
        // A write step that says it sent nothing leaves the job as it was before that step.
        if (e instanceof NothingSent) wrote = finished.some((k) => (job.steps[k] as Step).kind === "write");
        failure = { i, reason: msg(e), rolledBack: e instanceof AlreadyRolledBack, ...(e instanceof NothingSent && o.signal?.aborted ? { cancelled: true } : {}) };
        break;
      }
    }

    if (!failure) return end({ jobId: job.id, title: job.title, state: "done", steps: recs });

    for (let j = failure.i + 1; j < recs.length; j++) (recs[j] as StepRecord).state = "skipped";
    await log.append(job.id, "step_failed", { step: (job.steps[failure.i] as Step).id, reason: failure.reason });

    // Nothing was written: the car is as it was.
    if (!wrote) return end({ jobId: job.id, title: job.title, state: "aborted", reason: failure.reason, steps: recs });

    // Put changes back, newest first. The failed write step itself is undone too, since its bytes may have landed.
    const toUndo = [...finished, ...(failure.rolledBack ? [] : [failure.i])]
      .filter((i, k, a) => a.indexOf(i) === k)
      .sort((a, b) => b - a)
      .filter((i) => (job.steps[i] as Step).undo);
    if (toUndo.length === 0 && failure.rolledBack) return end({ jobId: job.id, title: job.title, state: "rolled-back", reason: failure.reason, steps: recs });
    if (toUndo.length === 0) return end({ jobId: job.id, title: job.title, state: "changed", reason: failure.reason, steps: recs });
    let allUndone = true;
    // Putting the saved copy back is never held up by the breaker or the error budget.
    rel?.beginPutBack();
    for (const i of toUndo) {
      const rec = recs[i] as StepRecord;
      try {
        await log.append(job.id, "undo_start", { step: rec.id });
        await (job.steps[i] as Step).undo?.();
        rec.state = "undone";
        await log.append(job.id, "undo_ok", { step: rec.id });
      } catch (e) {
        rec.state = "undo-failed";
        rec.detail = msg(e);
        allUndone = false;
        await log.append(job.id, "undo_failed", { step: rec.id, reason: msg(e) });
      }
    }
    rel?.endPutBack();
    const state: JobState = allUndone ? "rolled-back" : "rollback-failed";
    return end({ jobId: job.id, title: job.title, state, reason: failure.reason, steps: recs });
  }
}
