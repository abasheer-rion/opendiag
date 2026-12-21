/**
 * The assisted job. One button, nine fixed stages, no way to skip or loosen any of them.
 *
 * This file does not talk to the car and does not write anything. It decides the order of the stages,
 * keeps the stepper the owner watches, builds the final report from what was seen, and says in plain
 * words what happened. Every action on the car goes through the existing job engine (review job, write
 * job, put-back job, recovery) that the caller hands in as `AssistPorts`. So the checks, the saved
 * copy, the rehearsal, the time-boxed arming, the canary write and the read-back are the ones the
 * rest of Pro already uses, not a second copy of them.
 *
 * No real car has been tried. Every limit behind these stages is a starting guess.
 *
 * The rule for the report: it only claims what a fresh read of the module, taken after the job ended,
 * showed. If that read could not be taken, the report says so and does not guess.
 */
import type { ChecklistReport } from "./checklist.ts";
import type { JobReport, StepRecord } from "./jobs.ts";

export type StageId = "identify" | "preflight" | "backup" | "dryrun" | "arm" | "canary" | "write" | "postflight" | "report";
/** Green is ok, yellow is warn, red is failed. Waiting, running and skipped carry no colour of their own. */
export type StageState = "waiting" | "running" | "ok" | "warn" | "failed" | "skipped";
export type JobPhase = "review" | "write" | "undo";

export interface StageDef {
  id: StageId;
  n: number;
  title: string;
  /** What the app is doing, in one plain sentence, shown while the stage runs. */
  doing: string;
  /** The parts that must all finish before the stage turns green. */
  parts: readonly string[];
}

export const STAGES: readonly StageDef[] = Object.freeze([
  { id: "identify", n: 1, title: "Connect and identify", doing: "Reading the car's number and asking the modules who they are.", parts: ["identify", "review:gate", "review:fit", "review:ack", "review:safety"] },
  { id: "preflight", n: 2, title: "Pre-flight checks", doing: "Checking the battery, the ignition, the link and the software versions.", parts: ["review:preflight"] },
  { id: "backup", n: 3, title: "Save and double-check the backup", doing: "Saving a copy of what the module holds, reading it back, saving it again outside the app, and reading the module once more.", parts: ["review:read", "review:backup", "review:context", "copies"] },
  { id: "dryrun", n: 4, title: "Dry run on a copy", doing: "Working out the exact change and trying it on a pretend module. Nothing goes to the car.", parts: ["review:dry-run", "write:gate", "write:fit", "write:ack", "write:safety", "write:preflight", "write:rehearse"] },
  { id: "arm", n: 5, title: "Arm writing, for this job only", doing: "Checking the car once more, then switching writing on for this one module for a short time.", parts: ["write:inflight", "write:arm"] },
  { id: "canary", n: 6, title: "Canary write", doing: "Writing back the value the module already holds, to prove it takes a write and keeps the value.", parts: ["canary"] },
  { id: "write", n: 7, title: "Real write", doing: "Writing the change, then reading it back.", parts: ["write:write"] },
  { id: "postflight", n: 8, title: "Post-flight checks", doing: "Checking the module still answers, the block is valid and no new fault codes appeared.", parts: ["write:postflight", "write:verify-value", "final-read"] },
  { id: "report", n: 9, title: "Switch writing off and report", doing: "Switching writing off, reading the module one last time, and writing down what happened.", parts: ["report"] },
]);

const STAGE_IDS = STAGES.map((s) => s.id);

/** Which stage a job step belongs to. The write step is split by the canary event, see `AssistTracker`. */
export function stageOfStep(phase: JobPhase, stepId: string): StageId | undefined {
  if (phase === "review") {
    if (["gate", "fit", "ack", "safety"].includes(stepId)) return "identify";
    if (stepId === "preflight") return "preflight";
    if (["read", "backup", "context"].includes(stepId)) return "backup";
    if (stepId === "dry-run") return "dryrun";
    return undefined;
  }
  if (phase === "write") {
    if (["gate", "fit", "ack", "safety", "preflight", "rehearse"].includes(stepId)) return "dryrun";
    if (stepId === "inflight" || stepId === "arm") return "arm";
    if (stepId === "write") return "write";
    if (stepId === "postflight" || stepId === "verify-value") return "postflight";
    if (stepId === "report") return "report";
  }
  return undefined;
}

export interface StageView {
  id: StageId;
  n: number;
  title: string;
  doing: string;
  state: StageState;
  /** The result in plain words, or the reason it stopped. */
  detail: string;
}

interface StageLive {
  def: StageDef;
  done: Set<string>;
  running: Set<string>;
  failed: string | undefined;
  warn: string | undefined;
  skipped: boolean;
  /** Stop was pressed while this stage was the one in progress. */
  stopped: string | undefined;
  detail: string;
}

const complete = (l: StageLive): boolean => l.def.parts.every((k) => l.done.has(k));

/** Keeps the nine stages in step with what the job engine reports. Pure: no timers, no car. */
export class AssistTracker {
  private readonly live: StageLive[] = STAGES.map((def) => ({ def, done: new Set(), running: new Set(), failed: undefined, warn: undefined, skipped: false, stopped: undefined, detail: "" }));
  canarySeen = false;
  /** The write step started: from here on a change may have reached the module. */
  writeStarted = false;
  /** Write frames the engine journaled as about to be sent, from the engine's own journal. The canary counts. */
  sentFrames = 0;
  /** A canary-only run: the module is written its own value and the change is never sent. */
  canaryOnly = false;
  private busy: StageId | undefined;

  private at(id: StageId): StageLive {
    return this.live.find((l) => l.def.id === id) as StageLive;
  }

  /** The stage the app is working on now, for the one-line "what it is doing". */
  get current(): StageId | undefined {
    return this.busy;
  }

  /** A part of a stage finished. */
  part(id: StageId, key: string, detail?: string): void {
    const l = this.at(id);
    l.running.delete(key);
    l.done.add(key);
    if (detail) l.detail = detail;
  }

  begin(id: StageId, key: string): void {
    const l = this.at(id);
    l.running.add(key);
    this.busy = id;
  }

  /** The stage stopped for a reason. Every stage after it is marked as not run. */
  fail(id: StageId, reason: string): void {
    const l = this.at(id);
    l.failed = reason;
    l.running.clear();
    this.busy = id;
    const from = STAGE_IDS.indexOf(id);
    for (const o of this.live) if (STAGE_IDS.indexOf(o.def.id) > from && !complete(o) && !o.failed) o.skipped = true;
  }

  /** A yellow result. The stage still finishes, but it shows a note. */
  warn(id: StageId, note: string): void {
    this.at(id).warn = note;
  }

  note(id: StageId, detail: string): void {
    this.at(id).detail = detail;
  }

  /** One step of the review job, the write job or the put-back job, as the job engine reports it. */
  step(phase: JobPhase, rec: StepRecord): void {
    if (phase === "undo") {
      const l = this.at("report");
      if (rec.state === "running") {
        l.running.add("undo");
        this.busy = "report";
      } else {
        l.running.delete("undo");
      }
      return;
    }
    const stage = stageOfStep(phase, rec.id);
    if (!stage) return;
    const key = `${phase}:${rec.id}`;
    if (rec.id === "write" && phase === "write") return this.writeStep(rec);
    switch (rec.state) {
      case "running":
        this.begin(stage, key);
        break;
      case "ok":
        // The first stage keeps its own summary (the car's number and who answered), not the last small check's word.
        this.part(stage, key, stage === "identify" ? undefined : rec.detail);
        if (stage === "postflight" && rec.id === "postflight" && rec.detail && /with notes/.test(rec.detail)) this.warn("postflight", rec.detail);
        break;
      case "failed":
        this.fail(stage, rec.detail ?? "This step stopped.");
        break;
      default:
        break;
    }
  }

  private writeStep(rec: StepRecord): void {
    if (rec.state === "running") {
      this.writeStarted = true;
      this.begin(this.canarySeen ? "write" : "canary", "write:write");
      return;
    }
    if (rec.state === "ok") {
      // A write that finished has done both: the canary and the change. The canary event may not have been seen by a caller with no engine feed.
      this.canarySeen = true;
      this.part("canary", "canary", "Wrote back the value the module held. It kept it.");
      if (this.canaryOnly) this.note("write", "Not sent. This run only tests that the module takes a write and keeps its value.");
      else this.part("write", "write:write", rec.detail);
      return;
    }
    if (rec.state === "failed") {
      this.writeStarted = true;
      this.fail(this.canarySeen ? "write" : "canary", rec.detail ?? "The write stopped.");
    }
  }

  /** The engine's own journal line. The canary is a real write inside the write step, so this is how it shows up as its own stage. */
  engine(ev: string): void {
    // "intent" is journaled and flushed just before each write frame goes out, so it is never later than the frame.
    if (ev === "intent") this.sentFrames++;
    if (ev === "canary_ok") {
      this.canarySeen = true;
      this.part("canary", "canary", "Wrote back the value the module held. It kept it.");
      if (!this.canaryOnly) this.begin("write", "write:write");
    }
  }

  /** Everything not yet decided is marked as not run. Called when the job is over. */
  close(): void {
    for (const l of this.live) {
      l.running.clear();
      if (!l.failed && !complete(l)) l.skipped = true;
    }
    this.busy = undefined;
  }

  /** Stop was pressed. The stage in progress shows it in yellow; later ones stay "not run". */
  stopped(reason: string): void {
    if (this.failedStage()) return;
    const at = this.live.find((l) => !complete(l) && (l.running.size > 0 || l.done.size > 0)) ?? this.live.find((l) => !complete(l));
    if (at) at.stopped = reason;
  }

  /** The report is written. Its colour follows how the run ended. */
  reported(tone: "ok" | "warn" | "failed", detail: string): void {
    const l = this.at("report");
    l.running.clear();
    l.skipped = false;
    l.done.add("report");
    l.detail = detail;
    l.warn = tone === "warn" ? detail : undefined;
    l.failed = tone === "failed" ? detail : undefined;
  }

  /** The first stage that stopped the run, if any. */
  failedStage(): StageId | undefined {
    return this.live.find((l) => l.failed !== undefined && l.def.id !== "report")?.def.id;
  }

  views(): StageView[] {
    return this.live.map((l) => {
      let state: StageState;
      if (l.failed !== undefined) state = "failed";
      else if (l.stopped !== undefined) state = "warn";
      else if (complete(l)) state = l.warn ? "warn" : "ok";
      else if (l.skipped) state = "skipped";
      else if (l.running.size > 0 || l.done.size > 0) state = "running";
      else state = "waiting";
      const detail = l.failed ?? l.stopped ?? l.warn ?? l.detail;
      return { id: l.def.id, n: l.def.n, title: l.def.title, doing: l.def.doing, state, detail };
    });
  }
}

/* ------------------------------------------------------------------ the report */

/** What a fresh read of the module showed, compared with the saved copy and the intended value. */
export type CarHolds = "original" | "intended" | "other" | "unreadable";

export type AssistEnd =
  /** Did not start. Nothing was sent. */
  | "refused"
  /** The change is on the car and checked. */
  | "done"
  /** A canary-only run: the module took a write of its own value and kept it. Nothing was changed. */
  | "canary-passed"
  /** The change is on the car. One check was yellow, so the owner is asked to keep it or put it back. */
  | "needs-answer"
  /** The car holds its original value. Nothing was changed, or the change was put back. */
  | "left-as-found"
  /** An earlier job was left half done and the app finished it. Press Start again. */
  | "recovered"
  /** The app cannot confirm what the car holds. Do not drive or code. */
  | "needs-attention";

export interface CopyInfo {
  vaultId: string;
  /** Where the second copy sits, in words the owner can find. Empty when there is none. */
  extraCopy: string;
  /** Short fingerprint of the saved copy, for the report. */
  fingerprint: string;
}

export interface AssistReport {
  end: AssistEnd;
  headline: string;
  lines: string[];
  carHolds: CarHolds | "not-read";
  /** The claim about the car comes from a read taken after the job ended. */
  verified: boolean;
  /** Any write frame was sent to the module, the canary included. The canary writes the value the module already holds. */
  wroteToCar: boolean;
  /** The car holds the intended value. */
  changed: boolean;
  from: string;
  to: string;
  module: string;
  copies?: CopyInfo;
  /** One click puts the saved copy back. Only offered while the change is on the car and the copy is known. */
  canPutBack: boolean;
  /** Set when a yellow result needs the owner's answer. */
  question?: { text: string; keep: string; putBack: string };
  failedStage?: StageId;
  stoppedByOwner: boolean;
  /** This was a canary-only run. */
  canaryOnly: boolean;
}

export interface ReportFacts {
  /** Set when the run never started. */
  refusal?: string;
  recovery?: { ok: boolean; message: string };
  module: string;
  from: string;
  to: string;
  review?: JobReport;
  write?: JobReport;
  copies?: CopyInfo;
  holds: CarHolds | "not-read";
  wroteToCar: boolean;
  stoppedByOwner: boolean;
  failedStage?: StageId;
  /** Said by the automatic put-back, when one ran. */
  autoPutBack?: { ok: boolean; message: string };
  /** A recovery the app ran by itself after the job. */
  autoRecovery?: { ok: boolean; message: string };
  /** The owner's answer to a yellow result, once given. */
  answered?: "keep" | "put-back";
  /** The yellow result that asks, from the post-flight list. */
  postWarn?: string;
  canaryOnly?: boolean;
  /** Open writes in the journal after everything else, counted from the journal. Any left means the car is not confirmed, whatever the reads said. */
  openWrites?: number;
}

/** The post-flight result that asks the owner, if the write job had one. Only a new fault code in another module does. */
export function postflightQuestion(job: JobReport | undefined): string | undefined {
  const post: ChecklistReport | undefined = job?.checklist?.find((c) => c.phase === "post");
  if (!post || post.blocked || !post.offerRollback) return undefined;
  return post.results.find((r) => r.offerRollback)?.reason;
}

/** Why a run ended early, in one sentence, from the job that stopped it. Never claims more than the job says. */
function stopLine(f: ReportFacts): string {
  const job = f.write ?? f.review;
  if (job?.cancelled && job.reason) return job.reason;
  if (f.stoppedByOwner) return "You pressed Stop.";
  const why = (job?.reason ?? "").trim();
  return why ? `It stopped: ${why}` : "It stopped before any change.";
}

/**
 * Builds the report from facts. Every sentence about the car comes from `holds`, which is a read taken
 * after the job ended. Nothing here says the car is "as it was" unless that read showed it.
 */
export function buildAssistReport(f: ReportFacts): AssistReport {
  const { question: _asked, ...r } = buildCore(f);
  // A write the journal still shows as open is never "left as found", "done" or "passed", whatever a read said.
  const open = f.openWrites ?? 0;
  if (open > 0 && !f.refusal && !f.recovery && (r.end === "done" || r.end === "left-as-found" || r.end === "canary-passed" || r.end === "needs-answer")) {
    return {
      ...r,
      end: "needs-attention",
      headline: "Needs your attention. Do not drive or code until the car is checked.",
      lines: [`A write is still open in the app's journal (${open}), so the app cannot call the car checked, even though the last read showed ${r.carHolds === "intended" ? f.to : r.carHolds === "original" ? f.from : "a value"}.`, "Reconnect and press Start again: the app finishes the open write from its saved copy before it does anything else.", ...(f.autoPutBack && !f.autoPutBack.ok ? [`The put-back did not work: ${f.autoPutBack.message}`] : []), ...r.lines.filter((l) => /saved copy is in the vault|second copy/i.test(l))],
      verified: false,
      canPutBack: false,
    };
  }
  return { ...r, ...(_asked ? { question: _asked } : {}) };
}

function buildCore(f: ReportFacts): AssistReport {
  const base = { from: f.from, to: f.to, module: f.module, wroteToCar: f.wroteToCar, stoppedByOwner: f.stoppedByOwner, canaryOnly: f.canaryOnly === true, ...(f.copies ? { copies: f.copies } : {}), ...(f.failedStage ? { failedStage: f.failedStage } : {}) };
  const where = f.copies ? [`The saved copy is in the vault (reference ${f.copies.fingerprint}).`, f.copies.extraCopy ? `A second copy is in ${f.copies.extraCopy}.` : "No second copy was made."] : [];

  if (f.refusal) {
    return { ...base, wroteToCar: false, end: "refused", headline: "Did not start. Nothing was sent to the car.", lines: [f.refusal], carHolds: "not-read", verified: false, changed: false, canPutBack: false };
  }
  if (f.recovery) {
    return {
      ...base,
      wroteToCar: true,
      end: f.recovery.ok ? "recovered" : "needs-attention",
      headline: f.recovery.ok ? "An earlier job was left half done. The app finished it. Press Start again." : "An earlier job was left half done and the app could not finish it. Do not drive or code.",
      lines: [f.recovery.message],
      carHolds: "not-read",
      verified: false,
      changed: false,
      canPutBack: false,
    };
  }

  const jobDone = f.write?.state === "done";

  if (f.canaryOnly && jobDone && f.holds === "original") {
    return {
      ...base,
      end: "canary-passed",
      headline: `Canary passed. The module took a write of its own value and still holds "${f.from}".`,
      lines: [
        `The module holds ${f.from}, confirmed by reading it again after the job.`,
        "This run only tested the write path. The change itself was never sent, so nothing on the car is different.",
        "Writing is switched off again.",
        ...where,
      ],
      carHolds: "original",
      verified: true,
      changed: false,
      canPutBack: false,
    };
  }

  if (f.answered === "put-back" && f.holds === "intended") {
    // The change is still on the car and the owner asked for it to go. This is yellow and asks again, never green.
    const why = f.autoPutBack?.message ?? "the module was not in the state the app expected";
    return {
      ...base,
      end: "needs-answer",
      headline: `The put-back did not work. The car still holds "${f.to}".`,
      lines: [`The module holds ${f.to}, confirmed by reading it again.`, `The put-back stopped: ${why}`, "Nothing was left half written. Check the car, then try again.", ...where],
      carHolds: "intended",
      verified: true,
      changed: true,
      canPutBack: !!f.copies,
      question: { text: `The put-back stopped: ${why} Try it again, or keep the change?`, keep: "Keep the change", putBack: "Try the put-back again" },
    };
  }

  if (jobDone && f.holds === "intended" && !f.canaryOnly) {
    const ask = f.postWarn;
    if (ask && f.answered === undefined) {
      return {
        ...base,
        end: "needs-answer",
        headline: "The change is on the car, and one check needs your answer.",
        lines: [`The module holds ${f.to}, confirmed by reading it again.`, ask, ...where],
        carHolds: "intended",
        verified: true,
        changed: true,
        canPutBack: !!f.copies,
        question: { text: `${ask} Keep the change, or put the saved copy back?`, keep: "Keep the change", putBack: "Put the saved copy back" },
      };
    }
    return {
      ...base,
      end: "done",
      headline: `Done. The car now has "${f.to}".`,
      lines: [
        `The module holds ${f.to}, confirmed by reading it again after the job.`,
        ...(f.answered === "keep" && ask ? [`You chose to keep it after this note: ${ask}`] : []),
        "The checks after the write passed. Writing is switched off again.",
        ...where,
        "To undo it, put the saved copy back with one click.",
      ],
      carHolds: "intended",
      verified: true,
      changed: true,
      canPutBack: !!f.copies,
    };
  }

  if (f.holds === "original" && !jobDone) {
    const how = f.autoPutBack?.ok
      ? "The change had reached the module, so the app put the saved copy back and checked it."
      : f.write?.state === "rolled-back" && f.wroteToCar
        ? "The change did not hold, so the saved copy was put back and checked."
        : f.wroteToCar
          ? "A write was sent, and the module holds its original value."
          : "No change was sent to the car.";
    const putBack = f.answered === "put-back";
    return {
      ...base,
      end: "left-as-found",
      headline: putBack ? `Put back. The car holds "${f.from}" again.` : `Stopped. The car is left as found, "${f.from}".`,
      lines: [`The module holds ${f.from}, confirmed by reading it again after the job.`, how, ...(putBack ? ["You chose to put the saved copy back."] : [stopLine(f)]), ...where],
      carHolds: "original",
      verified: true,
      changed: false,
      canPutBack: false,
    };
  }
  if (f.holds === "original" && f.answered === "put-back") {
    return {
      ...base,
      end: "left-as-found",
      headline: `Put back. The car holds "${f.from}" again.`,
      lines: [`The module holds ${f.from}, confirmed by reading it again after the put-back.`, "You chose to put the saved copy back.", ...where],
      carHolds: "original",
      verified: true,
      changed: false,
      canPutBack: false,
    };
  }

  // Nothing was ever written to the module and no read after the job was needed: everything before the write only reads.
  if (!f.wroteToCar && (f.holds === "not-read" || f.holds === "unreadable")) {
    return {
      ...base,
      end: "left-as-found",
      headline: `Stopped. Nothing was sent to the car, so it is as it was ("${f.from || "unchanged"}").`,
      lines: [stopLine(f), "Everything up to that point only read from the car, so it could not have changed. The module was not read again to confirm.", ...where],
      carHolds: f.holds,
      verified: false,
      changed: false,
      canPutBack: false,
    };
  }

  const job = f.write ?? f.review;
  const state =
    jobDone && f.holds === "original"
      ? "The job said it finished, but the module holds its original value. The two do not agree."
      : jobDone && f.holds === "intended" && f.canaryOnly
        ? `This run was only meant to test the write path, but the module holds ${f.to}. Something sent the change.`
      : f.holds === "unreadable" || f.holds === "not-read"
        ? "The app could not read the module after the job, so it cannot say what the module holds."
        : f.holds === "intended"
          ? `The module holds ${f.to}, but the job did not finish its checks, so this is not confirmed as good.`
          : "The module holds a value that is neither the saved one nor the intended one.";
  const why = (job?.reason ?? "").trim();
  return {
    ...base,
    end: "needs-attention",
    headline: "Needs your attention. Do not drive or code until the car is checked.",
    lines: [
      state,
      ...(f.autoPutBack && !f.autoPutBack.ok ? [`The automatic put-back did not work: ${f.autoPutBack.message}`] : []),
      ...(f.autoRecovery && !f.autoRecovery.ok ? [`The automatic recovery did not work: ${f.autoRecovery.message}`] : []),
      ...(why ? [`The job stopped: ${why}`] : []),
      "If a write is still open, reconnect and press Start again: the app finishes putting the car back before it does anything else.",
      ...where,
    ],
    carHolds: f.holds,
    verified: false,
    changed: f.holds === "intended",
    canPutBack: false,
  };
}

/* ------------------------------------------------------------------ what the window shows */

/** What the window shows. Always the same shape, whether or not a job has run. */
export interface AssistView {
  /** A job is running now. */
  active: boolean;
  /** A job ran and its report is shown. */
  finished: boolean;
  startedAt: string | null;
  stages: StageView[];
  current: StageId | null;
  /** What the app is doing right now, in one plain sentence. */
  doing: string;
  stop: { requested: boolean; note: string };
  report: AssistReport | null;
  /** Before a job: what would be done, and why a start may be refused. */
  ready: {
    feature: { id: string; name: string; module: string; what: string } | null;
    values: { raw: number; label: string }[];
    current: string;
    needsAck: boolean;
    ackText: string;
    /** Empty when a job may start. Otherwise the plain reason. Only the session's own switches decide this. */
    why: string;
  };
}

/* ------------------------------------------------------------------ the run */

export class AssistRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssistRefusal";
  }
}

export interface ReviewResult {
  job: JobReport;
  /** The review finished and produced a change the write job can carry out. */
  ok: boolean;
  from: string;
  to: string;
  module: string;
}

export interface AssistPorts {
  /** "canary" tests the write path with the module's own value and never sends the change. Default "change". */
  readonly mode?: "change" | "canary";
  /** Stage 1. Throws AssistRefusal in plain words when the car, the adapter or the owner's switches are not as needed. */
  identify(): Promise<{ summary: string; unfinished: number; stopped: number }>;
  /** Finishes an earlier write that did not finish. Uses the existing recovery. */
  recoverUnfinished(): Promise<{ ok: boolean; message: string }>;
  /** Stages 2 to 4 (read only): the review job. */
  review(): Promise<ReviewResult>;
  /** Stage 3, second half: the saved copy is read back from the vault, the extra copy is checked, and the module still matches it. */
  verifyCopies(): Promise<{ ok: boolean; detail: string; copies?: CopyInfo }>;
  /** Stages 4 to 9: the write job (rehearsal, arming, canary, write, post-flight). Returns its report. */
  write(): Promise<{ job: JobReport }>;
  /** A fresh read of the module, compared with the saved copy and with the intended value. */
  holds(): Promise<CarHolds>;
  /** Writes the saved copy back, only while the module holds the intended value this job wrote. Uses the existing put-back job. */
  putBack(): Promise<{ ok: boolean; message: string }>;
  /** Open writes in the journal right now. */
  unfinished(): number;
  /** Stop was pressed. Read between stages. */
  stopRequested(): boolean;
  /** Writing is switched off whatever happened. */
  disarm(): void;
  log(event: string, data?: Record<string, unknown>): void;
}

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Open writes right now. A journal that cannot be counted is treated as one open write: the app does not guess "none". */
const openNow = (p: Pick<AssistPorts, "unfinished">): number => {
  try {
    return p.unfinished();
  } catch {
    return 1;
  }
};

export interface AssistRun {
  report: AssistReport;
  review?: ReviewResult;
  write?: JobReport;
  postWarn?: string;
}

/** The colour of the last stage for each ending. An earlier job that was finished is yellow: the car was not read by this run. */
export const REPORT_TONE: Record<AssistEnd, "ok" | "warn" | "failed"> = { refused: "failed", done: "ok", "canary-passed": "ok", "needs-answer": "warn", "left-as-found": "ok", recovered: "warn", "needs-attention": "failed" };

/**
 * Runs the nine stages in order. It cannot be told to skip one. Anything unexpected stops the run, puts
 * the saved copy back when a change reached the module, and ends with a report that says what a fresh
 * read of the module showed.
 */
export async function runAssist(p: AssistPorts, t: AssistTracker): Promise<AssistRun> {
  const canary = p.mode === "canary";
  t.canaryOnly = canary;
  const facts: ReportFacts = { module: "", from: "", to: "", holds: "not-read", wroteToCar: false, stoppedByOwner: false, canaryOnly: canary };
  let kept: { review?: ReviewResult; write?: JobReport; postWarn?: string } = {};
  const finish = (extra: Partial<ReportFacts> = {}): AssistRun => {
    Object.assign(facts, extra);
    facts.wroteToCar = facts.wroteToCar || t.sentFrames > 0 || facts.write?.state === "rollback-failed" || facts.write?.state === "changed";
    facts.stoppedByOwner = facts.stoppedByOwner || p.stopRequested();
    const failedAt = t.failedStage();
    if (failedAt && !facts.failedStage) facts.failedStage = failedAt;
    if (!failedAt && (facts.stoppedByOwner || facts.write?.cancelled || facts.review?.cancelled)) t.stopped("Stopped by you.");
    t.close();
    try {
      p.disarm();
    } catch {
      // Writing is already off: the armed link ends with its job. This is only the second hand on the switch.
    }
    facts.openWrites = openNow(p);
    const report = buildAssistReport(facts);
    t.reported(REPORT_TONE[report.end], report.headline);
    p.log("assist_end", { end: report.end, holds: report.carHolds, verified: report.verified, wrote: report.wroteToCar });
    return { report, ...kept };
  };

  /* 1. connect and identify */
  t.begin("identify", "identify");
  let ident: Awaited<ReturnType<AssistPorts["identify"]>>;
  try {
    ident = await p.identify();
  } catch (e) {
    const why = e instanceof AssistRefusal ? e.message : `The car could not be identified: ${msgOf(e)}`;
    t.fail("identify", why);
    return finish({ refusal: why });
  }
  if (ident.stopped > 0) {
    const why = "A put-back was stopped on purpose earlier and is still open. Close it first, after checking the car. Nothing was sent.";
    t.fail("identify", why);
    return finish({ refusal: why });
  }
  if (ident.unfinished > 0) {
    t.note("identify", "An earlier job did not finish. Finishing it before anything else.");
    const r = await p.recoverUnfinished().catch((e) => ({ ok: false, message: msgOf(e) }));
    if (!r.ok) t.fail("identify", r.message);
    else t.part("identify", "identify", r.message);
    return finish({ recovery: r });
  }
  t.part("identify", "identify", ident.summary);
  if (p.stopRequested()) return finish();

  /* 2 to 4 (read only): pre-flight, backup, dry run */
  let rv: ReviewResult;
  try {
    rv = await p.review();
  } catch (e) {
    const why = msgOf(e);
    t.fail(t.current ?? "preflight", why);
    return finish({ refusal: why });
  }
  kept = { review: rv };
  Object.assign(facts, { module: rv.module, from: rv.from, to: rv.to, review: rv.job });
  if (!rv.ok) return finish();
  if (p.stopRequested()) return finish();

  /* 3, second half: the copy is read back from disk, the extra copy is checked, the module still matches it */
  t.begin("backup", "copies");
  let vc: Awaited<ReturnType<AssistPorts["verifyCopies"]>>;
  try {
    vc = await p.verifyCopies();
  } catch (e) {
    vc = { ok: false, detail: msgOf(e) };
  }
  if (vc.copies) facts.copies = vc.copies;
  if (!vc.ok) {
    t.fail("backup", vc.detail);
    facts.review = { ...rv.job, state: "aborted", reason: vc.detail };
    return finish();
  }
  t.part("backup", "copies", vc.detail);
  if (p.stopRequested()) return finish();

  /* 4 to 9: rehearsal, arm, canary, write, post-flight, report. The write job does these. */
  let wj: JobReport;
  try {
    wj = (await p.write()).job;
  } catch (e) {
    // The write job threw. If no frame went out it sent nothing. If one did, the car is read and put right below like any other ending.
    const why = msgOf(e);
    t.fail(t.current ?? "dryrun", why);
    wj = { jobId: "", title: "", state: "aborted", reason: why, steps: [] };
    if (!t.writeStarted && t.sentFrames === 0) {
      facts.write = wj;
      kept = { ...kept, write: wj };
      return finish();
    }
  }
  facts.write = wj;
  kept = { ...kept, write: wj };

  /* The read after the job. This is the only thing the report may say about the car. */
  let holds = await p.holds().catch((): CarHolds => "unreadable");
  p.log("assist_read_after", { job_state: wj.state, holds });

  // A job that did not finish cleanly must leave the car as found. The write job puts back by itself;
  // if the car still does not hold the original, recovery and then a put-back are tried, once each.
  let autoPutBack: ReportFacts["autoPutBack"];
  let autoRecovery: ReportFacts["autoRecovery"];
  if (wj.state !== "done" && holds !== "original" && (t.writeStarted || t.sentFrames > 0 || wj.state === "rollback-failed" || wj.state === "changed")) {
    if (p.unfinished() > 0) {
      p.log("assist_auto_recovery", {});
      autoRecovery = await p.recoverUnfinished().catch((e) => ({ ok: false, message: msgOf(e) }));
      holds = await p.holds().catch((): CarHolds => "unreadable");
    }
    if (holds === "intended") {
      p.log("assist_auto_put_back", {});
      autoPutBack = await p.putBack().catch((e) => ({ ok: false, message: msgOf(e) }));
      holds = await p.holds().catch((): CarHolds => "unreadable");
    }
  }
  const expected: CarHolds = canary ? "original" : "intended";
  if (wj.state === "done" && holds === expected) t.part("postflight", "final-read", canary ? "Read the module again: it still holds its original value." : "Read the module again: it holds the intended value.");
  else if (wj.state === "done") t.fail("postflight", holds === "unreadable" ? "The module could not be read after the job." : `The module does not hold ${canary ? "its original value" : "the intended value"}, although the job said it finished.`);
  else if (holds === "original") t.note("postflight", "Read the module again: it holds its original value.");

  const postWarn = wj.state === "done" && holds === "intended" && !canary ? postflightQuestion(wj) : undefined;
  if (postWarn) {
    t.warn("postflight", postWarn);
    kept = { ...kept, postWarn };
  }
  return finish({ holds, ...(autoPutBack ? { autoPutBack } : {}), ...(autoRecovery ? { autoRecovery } : {}), ...(postWarn ? { postWarn } : {}) });
}

/**
 * The owner's answer to the yellow result, or the one-click put-back after a good job. Writes only through
 * the put-back port, which only goes ahead while the module still holds the value this job wrote.
 */
export async function answerAssist(p: AssistPorts, prior: AssistRun, choice: "keep" | "put-back"): Promise<AssistRun> {
  const was = prior.report;
  if ((was.end !== "needs-answer" && was.end !== "done") || was.canaryOnly) throw new AssistRefusal("There is nothing to answer.");
  const facts: ReportFacts = {
    module: was.module,
    from: was.from,
    to: was.to,
    ...(prior.review ? { review: prior.review.job } : {}),
    ...(prior.write ? { write: prior.write } : {}),
    ...(was.copies ? { copies: was.copies } : {}),
    holds: was.carHolds,
    wroteToCar: true,
    stoppedByOwner: false,
    answered: choice,
    ...(prior.postWarn ? { postWarn: prior.postWarn } : {}),
  };
  if (choice === "put-back") {
    const r = await p.putBack().catch((e) => ({ ok: false, message: msgOf(e) }));
    facts.autoPutBack = r;
    facts.holds = await p.holds().catch((): CarHolds => "unreadable");
    p.log("assist_put_back", { ok: r.ok, holds: facts.holds });
  } else {
    facts.holds = await p.holds().catch((): CarHolds => "unreadable");
  }
  facts.openWrites = openNow(p);
  return { report: buildAssistReport(facts), ...(prior.review ? { review: prior.review } : {}), ...(prior.write ? { write: prior.write } : {}), ...(prior.postWarn ? { postWarn: prior.postWarn } : {}) };
}
