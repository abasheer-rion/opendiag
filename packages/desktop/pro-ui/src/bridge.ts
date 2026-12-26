// The Pro window's only way to the car code: a fixed set of named jobs. In the desktop app the page gets
// window.opendiagPro. In a browser (development) the same calls go to a local helper on this computer.
import type { DiscoverReply, LinkInfo, Profile, Timing } from "./expert/link-rules.ts";
import type { ScanReply } from "./expert/scan-rules.ts";
import type { ProbeReply, ValueReadReply } from "./expert/did-rules.ts";
import type { SourcesReply } from "./expert/source-rules.ts";
import type { LookFrameReply } from "./expert/console-rules.ts";
import type { CodingViewReply } from "./expert/coding-rules.ts";
import type { Rule, RulesReply } from "./expert/rules-rules.ts";
import type { CheckTile, ClearPlan, ClearRun, CompareReply, FaultRow, HistoryCheck, HistoryView, JobReport, ProAdapter, ProFeature, SrsHistoryItem, SrsLabel, SrsLamp, SrsReply } from "../../../core/src/pro/index.ts";
import type { SrsCaseId } from "../../../core/src/pro/srs-sim.ts";
import type { LogExportReply, LogListView, LogLiveView, LogProfilesView, LogReplayView } from "./log-rules.ts";

export type { CompareReply, HistoryCheck, HistoryView, SrsHistoryItem, SrsReply };

/** How the backup taken when a real car connected went. `not-yet` until a real car has been connected. */
export interface ConnectBackup { state: "saved" | "fresh-exists" | "nothing-readable" | "failed" | "not-yet"; at: string; message: string; backupIds: string[] }
export interface HistoryStatusReply { vin: string; connected: boolean; check?: HistoryCheck; lastScan?: { seq: number; t: string }; connectBackup: ConnectBackup }
export interface HistoryViewReply { vin: string; connected: boolean; mode: "practice" | "real-car"; check?: HistoryCheck; view?: HistoryView }
export interface FiledReply { ok: boolean; seq?: number; scanId?: string; message: string }
export interface BackupCar { vin: string; vinHash: string; copies: number; historyRecords: number | null; connected: boolean }
export interface BackupListReply { cars: BackupCar[]; problem?: string }
export interface ReportReply { ok: boolean; cancelled?: boolean; message: string; path?: string; bytes?: number; scanned?: string }
export interface ExportReply { ok: boolean; cancelled?: boolean; message: string; path?: string; backups?: number; historyRecords?: number; bytes?: number }
export interface PreviewReply { ok: boolean; cancelled?: boolean; message: string; meta?: { vinHash: string; label: string; backups: number; historyRecords: number; appVersion: string; created: string }; vin?: string; matchesConnected?: boolean | null; items?: { seq: number; kind: string; label: string; created: string; duplicate: boolean }[]; toAdd?: number; duplicates?: number; history?: { records: number; action: string } }
export interface ImportReply { ok: boolean; cancelled?: boolean; message: string; added?: number; skippedDuplicates?: number; historyWritten?: number; matchesConnected?: boolean | null }
export interface PruneReply { ok: boolean; cancelled?: boolean; message: string; moved?: number; kept?: number; path?: string }

export interface ModuleRow {
  address: number;
  hex: string;
  name: string;
  function: string;
  answered: boolean;
  faultCount: number;
  activeCount: number;
  permanentCount: number;
  protected: boolean;
  reason?: string;
}
export interface Vehicle { vin: string; model: string; adapter: ProAdapter; modules: ModuleRow[]; battery: string; history?: { ok: boolean; message: string } }
export interface ModuleFaultsReply { address: number; answered: boolean; faults: FaultRow[]; name: string; protected: boolean; reason?: string; rawHex?: string; availability?: number }
export interface FaultRecordReply { raw: string; snapshotHex?: string; extendedHex?: string }
/** What the running job is doing, as the session reports it. Only `putting-back` cannot be stopped. */
export interface RunningJob {
  kind: "review" | "write" | "undo" | "clear" | "recover";
  phase: "checking" | "writing" | "written" | "putting-back";
  cancelling: boolean;
  canCancel: boolean;
  /** Plain words about what stopping now means. Empty before anything has been sent. */
  cancelWarning: string;
}
export interface CancelReply { ok: true; stopping: boolean; message: string }
/** Where the app stands on writing. Green `safe` is the default and the state between jobs. */
export interface SafeMode {
  state: "safe" | "armed" | "stopped";
  label: string;
  line: string;
  /** Time left to write when this reply was made, in ms. Zero unless armed. */
  remainingMs: number;
  scope: "change" | "restore" | "clear" | null;
  /** Stop does something right now. */
  canStop: boolean;
}
export interface DisarmReply { ok: true; disarmed: boolean; stopping: boolean; message: string }
/** A put-back that was stopped on purpose and still blocks every later write. */
export interface StoppedWrite {
  id: string;
  address: number;
  module: string;
  reason: string;
  at: string;
  /** The saved copy for this put-back is not in the vault. Closing it needs its own, second answer. */
  copyMissing: boolean;
}
export interface LeaveReply { left: number; skipped: number; realCarModeOff: boolean; copyMissing: number; message: string }

export interface LogEntry {
  seq: number;
  t: number;
  dir: "tx" | "rx" | "err" | "evt";
  target: number | null;
  hex: string;
  hidden: number;
  decode: string;
  ms: number | null;
  changes: boolean;
  hash: string;
}
export interface LogReply {
  entries: LogEntry[];
  /** Position of the newest entry. Ask for entries after it next time. */
  last: number;
  count: number;
  cap: number;
  dropped: number;
  head: string;
  chainOk: boolean;
  badSeq?: number;
}

export interface Status {
  stage: "simulator" | "car";
  adapter: ProAdapter;
  connected: boolean;
  vin: string;
  /** The owner's per-connection switch. Off on every new connection. */
  realCarMode: boolean;
  /** The exact sentence the owner agrees to before an unverified entry is used. */
  realCarAck: string;
  fSeriesAck: string;
  bodyModuleFound: boolean;
  writesEnabled: boolean;
  stageMessage: string;
  unfinishedWrites: number;
  /** Put-backs stopped on purpose. Each one blocks writing until the owner closes it. */
  stoppedWrites: StoppedWrite[];
  /** The job that is running now, or null. */
  job: RunningJob | null;
  /** Read-only safe mode (green), armed for one job (yellow, with a countdown) or stopped (red). */
  safeMode: SafeMode;
  busy: boolean;
  /** An assisted job holds the car. Simple and Expert cannot be switched while it does. */
  assistHeld?: boolean;
  /** Who holds this car. `other` and `waiting` carry a plain sentence for the screen. */
  carLock: { state: "free" | "mine" | "other" | "waiting"; message: string };
  sim: { volts: number; rpm: number; speed: number; ignition: boolean };
  /** The security panel: plain words, green, yellow or red. Look only. */
  security?: SecurityPanel;
}
export interface SecurityPanel {
  overall: "green" | "yellow" | "red";
  items: { id: string; label: string; light: "green" | "yellow" | "red"; text: string }[];
}
export interface Feature extends ProFeature {
  values: { raw: number; label: string }[];
  warnings: string[];
  current: { raw: number; label: string } | { error: string };
  needsAck: boolean;
  confidenceWord: string;
  confidenceLine: string;
}
export interface Proposal {
  id: string;
  feature: ProFeature;
  address: number;
  moduleName: string;
  from: { raw: number; label: string };
  to: { raw: number; label: string };
  bytes: { did: number; offset: number; before: number; after: number; kind: "field" | "checksum" }[];
  checks: CheckTile[];
  backupId: string;
  warnings: string[];
}
export interface VaultMeta { id: string; seq: number; kind: string; label: string; created: string; ok: boolean; problem?: string }
export type SimArgs = { srs?: SrsCaseId; battery?: number; ignition?: boolean; engine?: boolean; fault?: "corrupt-next-write" | "none" };

export type ConnectArgs = { adapter: "sim" } | { adapter: "enet"; host: string; port?: number; tester?: number; gateway?: number; timing?: Timing; iface?: string; acceptNewDevice?: true };

export interface ProApi {
  status(): Promise<Status>;
  connect(a: ConnectArgs): Promise<Status>;
  realCar(a: { on: true; confirm: true; fSeries: boolean } | { on: false }): Promise<Status>;
  vehicle(): Promise<Vehicle>;
  faults(a: { target: number }): Promise<ModuleFaultsReply>;
  checks(): Promise<CheckTile[]>;
  clearPlan(a: { scope: "car" } | { scope: "module"; target: number }): Promise<ClearPlan>;
  clearRun(a: { planId: string; reason: "repair done" | "testing" | "other"; confirm: true }): Promise<ClearRun>;
  codingList(): Promise<Feature[]>;
  codingPlan(a: { feature: string; value: number; ack?: boolean }): Promise<{ job: JobReport; proposal?: Proposal }>;
  codingApply(a: { proposalId: string; name: string; confirm: true; ack?: boolean }): Promise<{ job: JobReport; done?: { from: string; to: string; backupId: string; changeId: string } }>;
  codingUndo(a: { backupId: string; feature: string; ack?: boolean }): Promise<{ job: JobReport; restored?: string }>;
  vault(): Promise<VaultMeta[]>;
  sim(a: SimArgs): Promise<Status>;
  /** Stops the running job between steps. Before the first write nothing changes. After a coding write the saved copy is put back. A clear cannot be put back. */
  cancel(): Promise<CancelReply>;
  /** Closes stopped put-backs after the owner checked the car. Sends nothing. Needs both answers. */
  leaveStopped(a: { confirm: true; understood: true; copyMissingUnderstood?: boolean }): Promise<LeaveReply>;
  /** Writing off, now. Works while a job runs. A saved copy that is already going back still finishes. */
  disarm(): Promise<DisarmReply>;
  checkResults(): Promise<VaultMeta[]>;
  /** Look only: frames the guarded link carried after `since`. Unlock data is already hidden. */
  logRead(a?: { since?: number }): Promise<LogReply>;
  /** Look only: state, counters and settings of the open link. */
  linkRead(): Promise<LinkInfo>;
  /** Asks the local network who answers an identify. Sends nothing to a module. */
  findAdapters(a?: { host?: string }): Promise<DiscoverReply>;
  profileList(): Promise<Profile[]>;
  profileSave(a: Profile): Promise<Profile[]>;
  profileDrop(a: { name: string }): Promise<Profile[]>;
  /** Look only: tester present to every known address, software and hardware text from the ones that answer. */
  scanRead(): Promise<ScanReply>;
  /** Look only: the snapshot and extended records of one stored code. Shown as bytes. */
  faultRecord(a: { target: number; code: string }): Promise<FaultRecordReply>;
  /** Look only: reads up to 32 data identifiers of one module. Cannot name any other service. */
  valueRead(a: { target: number; dids: number[] }): Promise<ValueReadReply>;
  /** Look only: a rate-limited sweep of up to 256 identifiers. Stops on busy, pending storms, silence and slowing replies. */
  valueProbe(a: { target: number; from: number; to: number }): Promise<ProbeReply>;
  /** Ends a running read or sweep at its next identifier. */
  valueStop(): Promise<{ stopping: boolean }>;
  /** Look only: where every name and layout comes from. */
  sourcesRead(): Promise<SourcesReply>;
  /** Look only: asks one module one frame from a short list of reads. Anything that could change the car is refused in main. */
  lookFrame(a: { target: number; frame: string }): Promise<LookFrameReply>;
  /** Look only: the coding blocks of one module as bytes, the saved copies of them, and what the packs say about each byte. */
  codingView(a: { target: number }): Promise<CodingViewReply>;
  /** The view filters and read-skip rules saved for this car. */
  rulesRead(): Promise<RulesReply>;
  /** Saves the whole list. Main checks every rule again and refuses emissions. */
  rulesSave(a: { rules: Rule[] }): Promise<RulesReply>;
  /** Look only: reads the airbag module and explains it. Saves the read when asked. Cannot clear, write or test anything. */
  srsRead(a?: { label?: SrsLabel; save?: boolean; lamp?: SrsLamp; compareTo?: string }): Promise<SrsReply>;
  /** The airbag reads saved for this car. */
  srsHistory(): Promise<SrsHistoryItem[]>;
  /** Network, on a click only: asks for the signed release file and says whether a newer version exists. Refused while a car is connected, a job runs or Real car mode is on. */
  updateCheck(): Promise<UpdateReply>;
  /** Opens the download page from the last check in the system browser. Downloads and installs nothing. */
  updateOpen(): Promise<{ opened: boolean; message: string }>;
  /** Look only: the history file check for this car, the newest scan, and how the backup at connect went. */
  historyStatus(): Promise<HistoryStatusReply>;
  /** Look only: the history worked out for the screen. */
  historyView(): Promise<HistoryViewReply>;
  /** Look only: two scans of this car side by side. */
  historyCompare(a: { a: number; b: number }): Promise<CompareReply>;
  /** Reads the car with the read-only link and files the scan. */
  historyScan(): Promise<FiledReply>;
  /** Exports the history to a file the owner picks, reads it back, then moves older records aside. Deletes nothing. */
  /** Writes the printable car report of the newest finished scan, as one web page, to a place the owner picks. Reads this computer's files only. */
  historyReport(a: { notes: string }): Promise<ReportReply>;
  historyPrune(a: { keepLast: number; passphrase: string; again: string; confirm: true }): Promise<PruneReply>;
  /** Look only: the cars that have saved copies on this computer. */
  backupList(): Promise<BackupListReply>;
  /** A read-only backup of the coding data we can read, saved and checked. */
  backupNow(): Promise<ConnectBackup>;
  /** Seals the saved copies into one passphrase-locked file at a place the owner picks in a dialog. */
  backupExport(a: { vin: string; history: boolean; passphrase: string; again: string }): Promise<ExportReply>;
  /** Opens a backup file with its passphrase and says what is in it. Writes nothing. */
  backupPreview(a: { passphrase: string }): Promise<PreviewReply>;
  /** Restores the saved copies from a backup file into the vault. Never writes to a car. */
  backupImport(a: { passphrase: string; history?: boolean; confirm: true }): Promise<ImportReply>;
  /** Look only: the built-in logging profiles and the owner's own, each checked. */
  logProfiles(): Promise<LogProfilesView>;
  /** Starts one profile. Each request is a read of one data identifier, and nothing else. Refused while a job, a scan or another read holds the car. */
  logStart(a: { profile: string; durationS?: number | null }): Promise<LogLiveView>;
  /** Ends the running log at its next request. */
  logStop(): Promise<{ stopping: boolean }>;
  /** Look only: the live values and chart of the log that is running or just ended. */
  logLive(): Promise<LogLiveView>;
  /** Look only: the recordings on this computer and the built-in simulated ones. */
  logList(): Promise<LogListView>;
  /** Look only: opens a recording as a replay, with its threshold tests. Limits may be edited. */
  logOpen(a: { file?: string; builtin?: string; limits?: Record<string, Record<string, number>> }): Promise<LogReplayView>;
  /** Saves one recording as a spreadsheet file the owner places. */
  logExport(a: { file?: string; builtin?: string }): Promise<LogExportReply>;
}

export type UpdateReply =
  | { state: "blocked"; message: string }
  | { state: "up-to-date"; message: string; current: string }
  | { state: "available"; message: string; current: string; version: string; notes: string; released: string }
  | { state: "failed"; message: string };

declare global {
  interface Window { opendiagPro?: ProApi }
}

const CHANNEL: Record<keyof ProApi, string> = {
  status: "pro:status", connect: "pro:connect", realCar: "pro:real-car", vehicle: "pro:vehicle", faults: "pro:faults", checks: "pro:checks", clearPlan: "pro:clear-plan", clearRun: "pro:clear-run",
  codingList: "pro:coding-list", codingPlan: "pro:coding-plan", codingApply: "pro:coding-apply", codingUndo: "pro:coding-undo", vault: "pro:vault", sim: "pro:sim", cancel: "pro:cancel", disarm: "pro:disarm", leaveStopped: "pro:leave-stopped", checkResults: "pro:check-results", logRead: "pro:log-read",
  linkRead: "pro:link-read", findAdapters: "pro:find-adapters", profileList: "pro:profile-list", profileSave: "pro:profile-save", profileDrop: "pro:profile-drop", scanRead: "pro:scan-read",
  faultRecord: "pro:fault-record", valueRead: "pro:value-read", valueProbe: "pro:value-probe", valueStop: "pro:value-stop", sourcesRead: "pro:sources-read", lookFrame: "pro:look-frame", codingView: "pro:coding-view", rulesRead: "pro:rules-read", rulesSave: "pro:rules-save", srsRead: "pro:srs-read", srsHistory: "pro:srs-history",
  updateCheck: "pro:update-check", updateOpen: "pro:update-open",
  historyStatus: "pro:history-status", historyView: "pro:history-view", historyCompare: "pro:history-compare", historyScan: "pro:history-scan", historyPrune: "pro:history-prune", historyReport: "pro:history-report",
  backupList: "pro:backup-list", backupNow: "pro:backup-now", backupExport: "pro:backup-export", backupPreview: "pro:backup-preview", backupImport: "pro:backup-import",
  logProfiles: "pro:log-profiles", logStart: "pro:log-start", logStop: "pro:log-stop", logLive: "pro:log-live", logList: "pro:log-list", logOpen: "pro:log-open", logExport: "pro:log-export",
};

async function viaHelper(channel: string, args: unknown): Promise<unknown> {
  const r = await fetch("/pro-ipc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel, args }) });
  const j = (await r.json()) as { ok: true; data: unknown } | { ok: false; error: string };
  if (!j.ok) throw new Error(j.error);
  return j.data;
}

export function getBridge(): ProApi {
  if (window.opendiagPro) return window.opendiagPro;
  return new Proxy({} as ProApi, {
    get: (_t, name: string) => (args?: unknown) => viaHelper(CHANNEL[name as keyof ProApi], args),
  });
}
