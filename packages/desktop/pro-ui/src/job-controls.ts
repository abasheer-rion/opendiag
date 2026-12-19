// The words and rules behind the Cancel button and the "close a stopped put-back" screen.
// Plain TypeScript with no React, so the same rules are tested on plain Node. The components only draw them.
import type { JobReport } from "../../../core/src/pro/index.ts";
import type { RunningJob, StoppedWrite } from "./bridge.ts";

export type CancelState = "idle" | "starting" | "ready" | "confirm" | "stopping" | "locked";

export interface CancelView {
  state: CancelState;
  /** The button's words. The width of the slot does not change with them. */
  label: string;
  disabled: boolean;
  /** Shows the spinner. The button is disabled while it spins. */
  spinner: boolean;
  /** One short plain sentence for what is happening, read out by screen readers too. */
  note: string;
  tone: "plain" | "warn";
  /** Set while the owner is being asked. The safe answer is "keep going". */
  ask: { text: string; stop: string; keep: string } | null;
}

export interface CancelInput {
  /** The owner's call to the car is still pending. */
  running: boolean;
  /** What the session says is running. Null before it starts and after it ends. */
  job: RunningJob | null;
  /** Cancel was pressed and the session said it will stop. */
  pressed: boolean;
  /** The owner pressed Cancel on a job that needs asking first. */
  confirming: boolean;
  /** The session's own sentence from the last press, if any. */
  reply?: string;
}

/** Cancel asks first only when something may already have been sent to the car. */
export const needsAsking = (job: RunningJob | null): boolean => job !== null && job.cancelWarning !== "";

const PHASE_NOTE: Record<RunningJob["phase"], string> = {
  checking: "Checking. Nothing has been sent to the car yet.",
  writing: "Writing to the module.",
  written: "Written. Checking it now.",
  "putting-back": "The saved copy is going back. It cannot be stopped half way, so it will finish and be checked first.",
};

export function stopLabel(job: RunningJob | null): string {
  return job?.kind === "clear" ? "Stop clearing" : "Stop and put the copy back";
}

export function cancelView(i: CancelInput): CancelView {
  const base = { label: "Cancel job", spinner: false, tone: "plain" as const, ask: null };
  if (!i.running) return { ...base, state: "idle", disabled: false, note: "" };
  if (!i.job) return { ...base, state: i.pressed ? "stopping" : "starting", disabled: true, spinner: i.pressed, label: i.pressed ? "Stopping…" : "Cancel job", note: i.pressed ? "Stopping." : "Starting." };
  if (i.pressed || i.job.cancelling) return { ...base, state: "stopping", label: "Stopping…", disabled: true, spinner: true, note: i.reply || "Stopping at the next step." };
  if (!i.job.canCancel) return { ...base, state: "locked", disabled: true, note: i.reply || PHASE_NOTE[i.job.phase] };
  if (i.confirming && needsAsking(i.job)) return { ...base, state: "confirm", disabled: true, tone: "warn", note: i.job.cancelWarning, ask: { text: i.job.cancelWarning, stop: stopLabel(i.job), keep: "Keep going" } };
  return { ...base, state: "ready", disabled: false, note: i.reply || PHASE_NOTE[i.job.phase] };
}

/** The title and the word for a finished job, with Cancel in mind. A job that was stopped says so. */
export function stoppedWord(job: Pick<JobReport, "state" | "cancelled" | "cancelIgnored">): { word: string; tone: "ok" | "warn" | "alert" } | null {
  if (job.cancelIgnored) return { word: "Done, Cancel came too late", tone: "ok" };
  if (!job.cancelled) return null;
  switch (job.state) {
    case "aborted":
      return { word: "Stopped, nothing changed", tone: "warn" };
    case "rolled-back":
      return { word: "Stopped, put back", tone: "warn" };
    case "changed":
      return { word: "Stopped, partly done", tone: "warn" };
    case "rollback-failed":
      return { word: "Needs attention", tone: "alert" };
    default:
      return null;
  }
}

/* ------------------------------------------------------- a stopped put-back */

export interface StoppedText {
  title: string;
  /** Plain words: what happened. */
  what: string[];
  /** Plain words: what closing it means. Shown in the confirm step. */
  meaning: string[];
  /** The exact sentence the owner ticks. */
  tick: string;
  /** The button that opens the confirm step. */
  open: string;
  /** The confirm button. */
  close: string;
  /**
   * Set when a saved copy for a stopped put-back is not in the vault. Closing it then needs a second,
   * separate tick, and the words say plainly that the copy is gone.
   */
  missing: { what: string; tick: string } | null;
}

export function stoppedText(list: readonly StoppedWrite[], realCar: boolean): StoppedText | null {
  if (list.length === 0) return null;
  const many = list.length > 1;
  const names = [...new Set(list.map((w) => w.module))].join(", ");
  const meaning = [
    "Closing it only tells this app to stop waiting on that write. It sends nothing to the car and does not look at the module.",
    "The module may now hold a value this app did not write: the new one, the old one, or something else.",
    "Close it only after you have checked the car yourself.",
    ...(realCar ? ["Real car mode switches off. To write again you switch it on again, and every check runs again from the start."] : []),
  ];
  const gone = list.filter((w) => w.copyMissing);
  const missing = gone.length === 0 ? null : {
    what: gone.length === 1
      ? `The saved copy for ${gone[0]!.module} is not in the backup vault. If you close this, nothing is left to put back from, and this app can no longer help you restore that module.`
      : `The saved copies for ${gone.length} of these are not in the backup vault. If you close them, nothing is left to put back from, and this app can no longer help you restore those modules.`,
    tick: "I understand the saved copy is missing and the module may stay as it is.",
  };
  return {
    missing,
    title: many ? `${list.length} put-backs were stopped` : "A put-back was stopped",
    what: [
      `An earlier change to ${names} was written. When the app tried to put the saved copy back, it stopped on purpose. Either the module held a value this app did not write, or this window lost its hold on the car.`,
      "Until it is closed, nothing new can be written to the car.",
    ],
    meaning,
    tick: "I checked the car myself. I understand the module may hold a value this app did not write.",
    open: many ? "Close stopped put-backs" : "Close stopped put-back",
    close: many ? "Close them, send nothing" : "Close it, send nothing",
  };
}

/** The close button is on only when the owner ticked every sentence shown (the second one only when a copy is missing) and nothing is running. */
export const canClose = (ticked: boolean, busy: boolean, missingTicked = true): boolean => ticked && missingTicked && !busy;
