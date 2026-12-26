/**
 * Every call from the Pro window runs inside the protocol runner (core `runner.ts`). This file is the list of
 * what each call is, how long it may take, and the one function that wraps it. The list is typed against the
 * channel list, so a new channel that is not given a kind here does not compile, and a test checks the same
 * at run time. Nothing here sends a frame: it only decides what is watched while a call runs.
 */
import { runOperation } from "../../../core/src/pro/index.ts";
import type { OperationKind, WhatHappened } from "../../../core/src/pro/index.ts";
import { PRO_CHANNELS } from "./contract.ts";
import type { ProChannel } from "./contract.ts";
import type { ProSession } from "./session.ts";

export interface OperationSpec {
  kind: OperationKind;
  /** Plain name for the owner's record. */
  label: string;
  /** Longest the call may take before no new read goes out. A guess. */
  timeoutMs: number;
}

const S = (kind: OperationKind, label: string, timeoutMs: number): OperationSpec => ({ kind, label, timeoutMs });
const MIN = 60_000;

export const OPERATIONS: Readonly<Record<keyof typeof PRO_CHANNELS, OperationSpec>> = Object.freeze({
  status: S("read", "Check the connection", MIN),
  connect: S("connect", "Connect to the car", 2 * MIN),
  realCar: S("settings", "Change Real car mode", MIN),
  vehicle: S("scan", "Read the car", 5 * MIN),
  faults: S("read", "Read fault codes", 2 * MIN),
  checks: S("read", "Run the checks", 5 * MIN),
  clearPlan: S("read", "Plan a clear", 5 * MIN),
  clearRun: S("clear", "Clear fault codes", 15 * MIN),
  codingList: S("read", "Read the coding list", 2 * MIN),
  codingPlan: S("coding", "Review a coding change", 10 * MIN),
  codingApply: S("coding", "Write a coding change", 15 * MIN),
  codingUndo: S("coding", "Put a saved copy back", 15 * MIN),
  vault: S("backup", "List saved copies", MIN),
  recover: S("coding", "Finish an earlier write", 15 * MIN),
  sim: S("settings", "Change the practice car", MIN),
  cancel: S("settings", "Stop the running job", MIN),
  disarm: S("settings", "Switch writing off", MIN),
  leaveStopped: S("settings", "Close a stopped put-back", MIN),
  checkResults: S("log", "Show check results", MIN),
  logRead: S("log", "Read the frame log", MIN),
  linkRead: S("log", "Read link counters", MIN),
  findAdapters: S("scan", "Look for adapters", 2 * MIN),
  profileList: S("settings", "List connection profiles", MIN),
  profileSave: S("settings", "Save a connection profile", MIN),
  profileDrop: S("settings", "Remove a connection profile", MIN),
  scanRead: S("scan", "Scan the modules", 10 * MIN),
  faultRecord: S("read", "Read one fault record", 2 * MIN),
  valueRead: S("read", "Read values", 2 * MIN),
  valueProbe: S("read", "Probe a range of values", 15 * MIN),
  valueStop: S("settings", "Stop the value probe", MIN),
  sourcesRead: S("log", "Show data sources", MIN),
  rulesRead: S("settings", "Read view rules", MIN),
  rulesSave: S("settings", "Save view rules", MIN),
  codingView: S("read", "Read coding blocks", 5 * MIN),
  lookFrame: S("read", "Send one look frame", 2 * MIN),
  srsRead: S("read", "Read the airbag module", 5 * MIN),
  srsHistory: S("log", "Show saved airbag reads", MIN),
  updateCheck: S("other", "Check for an update", MIN),
  updateOpen: S("other", "Open the download page", MIN),
  historyStatus: S("log", "Show history status", MIN),
  historyView: S("log", "Show history", MIN),
  historyCompare: S("log", "Compare two scans", MIN),
  historyScan: S("scan", "Scan the car into history", 10 * MIN),
  historyPrune: S("backup", "Move old history aside", 5 * MIN),
  historyReport: S("log", "Save the car report", 5 * MIN),
  backupList: S("backup", "List backups", MIN),
  backupNow: S("backup", "Back up the car", 10 * MIN),
  backupExport: S("backup", "Export a backup", 5 * MIN),
  backupPreview: S("backup", "Preview a backup file", 5 * MIN),
  backupImport: S("backup", "Restore saved copies from a file", 5 * MIN),
  assistStart: S("coding", "Assisted job", 20 * MIN),
  assistView: S("log", "Show the assisted job", 2 * MIN),
  assistStop: S("settings", "Stop the assisted job", MIN),
  assistAnswer: S("coding", "Answer the assisted job", 15 * MIN),
  logProfiles: S("log", "List logging profiles", MIN),
  logStart: S("read", "Start a log", 2 * MIN),
  logStop: S("settings", "Stop the log", MIN),
  logLive: S("log", "Show the live log", MIN),
  logList: S("log", "List recordings", MIN),
  logOpen: S("log", "Open a recording", MIN),
  logExport: S("log", "Save a recording as a spreadsheet", 5 * MIN),
});

const BY_CHANNEL: ReadonlyMap<string, OperationSpec> = new Map((Object.keys(PRO_CHANNELS) as (keyof typeof PRO_CHANNELS)[]).map((k) => [PRO_CHANNELS[k], OPERATIONS[k]]));

export const operationOf = (channel: ProChannel): OperationSpec | undefined => BY_CHANNEL.get(channel);

/** What goes in the job journal when a call had trouble: counts and class names, never frame bytes or secrets. */
const brief = (h: WhatHappened): Record<string, unknown> => ({ operation: h.label, kind: h.kind, end: h.end, ms: h.ms, errors: h.errors, retries: h.retries, breaker_open: h.breakerOpen, budget_spent: h.budgetSpent, outside_runner: h.outsideRunner, classes: [...new Set(h.events.map((e) => e.cls))].slice(0, 12) });

/** Runs one call from the window inside the protocol runner. Throws what the call threw, after the post-flight and clean-ups. */
export function runChannel<T>(s: ProSession, channel: ProChannel, fn: () => Promise<T>): Promise<T> {
  const spec = BY_CHANNEL.get(channel);
  return runOperation<T>({
    kind: spec?.kind ?? "other",
    label: spec?.label ?? "Unknown call",
    ...(spec ? { timeoutMs: spec.timeoutMs } : {}),
    // The pre-flight: a call that is not in the list does not run, so nothing can reach the car by a path the runner does not know.
    preflight: () => {
      if (!spec) throw new Error("This call is not on the list of operations, so it was not run.");
    },
    run: fn,
    sink: (line) => s.frames.note(line),
    onDone: (h) => {
      // Only a call with trouble leaves a line in the journal. A quiet status poll leaves none.
      if (h.errors > 0 || h.retries > 0 || h.end !== "ok") {
        try {
          s.note("operation_end", brief(h));
        } catch {
          // The journal is a copy for the owner. It never changes what the call did.
        }
      }
    },
  });
}
