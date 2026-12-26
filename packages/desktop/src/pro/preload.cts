/**
 * Runs in the Pro window's isolated world. Exposes fixed named jobs and nothing else: no
 * ipcRenderer, no "send this channel" function, no way to name a service or send bytes.
 * Each call names its own channel as a literal. A test checks every literal is on the main list.
 * Self-contained: a sandboxed preload can only load "electron".
 */
const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");

type Reply = { ok: true; data: unknown } | { ok: false; error: string };

async function call(channel: string, args?: unknown): Promise<unknown> {
  const r = (await ipcRenderer.invoke(channel, args)) as Reply;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

const api = Object.freeze({
  status: () => call("pro:status"),
  connect: (a: unknown) => call("pro:connect", a),
  realCar: (a: unknown) => call("pro:real-car", a),
  vehicle: () => call("pro:vehicle"),
  faults: (a: unknown) => call("pro:faults", a),
  checks: () => call("pro:checks"),
  clearPlan: (a: unknown) => call("pro:clear-plan", a),
  clearRun: (a: unknown) => call("pro:clear-run", a),
  codingList: () => call("pro:coding-list"),
  codingPlan: (a: unknown) => call("pro:coding-plan", a),
  codingApply: (a: unknown) => call("pro:coding-apply", a),
  codingUndo: (a: unknown) => call("pro:coding-undo", a),
  vault: () => call("pro:vault"),
  recover: () => call("pro:recover"),
  sim: (a: unknown) => call("pro:sim", a),
  cancel: () => call("pro:cancel"),
  disarm: () => call("pro:disarm"),
  leaveStopped: (a: unknown) => call("pro:leave-stopped", a),
  checkResults: () => call("pro:check-results"),
  logRead: (a: unknown) => call("pro:log-read", a),
  linkRead: () => call("pro:link-read"),
  findAdapters: (a: unknown) => call("pro:find-adapters", a),
  profileList: () => call("pro:profile-list"),
  profileSave: (a: unknown) => call("pro:profile-save", a),
  profileDrop: (a: unknown) => call("pro:profile-drop", a),
  scanRead: () => call("pro:scan-read"),
  faultRecord: (a: unknown) => call("pro:fault-record", a),
  valueRead: (a: unknown) => call("pro:value-read", a),
  valueProbe: (a: unknown) => call("pro:value-probe", a),
  valueStop: () => call("pro:value-stop"),
  sourcesRead: () => call("pro:sources-read"),
  lookFrame: (a: unknown) => call("pro:look-frame", a),
  codingView: (a: unknown) => call("pro:coding-view", a),
  rulesRead: () => call("pro:rules-read"),
  rulesSave: (a: unknown) => call("pro:rules-save", a),
  srsRead: (a: unknown) => call("pro:srs-read", a),
  srsHistory: () => call("pro:srs-history"),
  assistStart: (a: unknown) => call("pro:assist-start", a),
  assistView: () => call("pro:assist-view"),
  assistStop: () => call("pro:assist-stop"),
  assistAnswer: (a: unknown) => call("pro:assist-answer", a),
  logProfiles: () => call("pro:log-profiles"),
  logStart: (a: unknown) => call("pro:log-start", a),
  logStop: () => call("pro:log-stop"),
  logLive: () => call("pro:log-live"),
  logList: () => call("pro:log-list"),
  logOpen: (a: unknown) => call("pro:log-open", a),
  logExport: (a: unknown) => call("pro:log-export", a),
  updateCheck: () => call("pro:update-check"),
  updateOpen: () => call("pro:update-open"),
  historyStatus: () => call("pro:history-status"),
  historyView: () => call("pro:history-view"),
  historyCompare: (a: unknown) => call("pro:history-compare", a),
  historyScan: () => call("pro:history-scan"),
  historyPrune: (a: unknown) => call("pro:history-prune", a),
  historyReport: (a: unknown) => call("pro:history-report", a),
  backupList: () => call("pro:backup-list"),
  backupNow: () => call("pro:backup-now"),
  backupExport: (a: unknown) => call("pro:backup-export", a),
  backupPreview: (a: unknown) => call("pro:backup-preview", a),
  backupImport: (a: unknown) => call("pro:backup-import", a),
});

contextBridge.exposeInMainWorld("opendiagPro", api);
