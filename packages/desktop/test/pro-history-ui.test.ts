import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FAULT_WORD, MARKER_WORD, STRENGTH, backupTone, checkLine, exportWhy, kmText, noticeTone, pickScan, whenText } from "../pro-ui/src/history-rules.ts";

const ui = join(dirname(fileURLToPath(import.meta.url)), "..", "pro-ui", "src");
const src = (f: string): string => readFileSync(join(ui, f), "utf8");
const FILES = ["History.tsx", "BackupFile.tsx", "history-rules.ts", "expert/history-pane.tsx"];

test("[SR-118] the history and backup screens follow the repo rules: no inline styles, no hex colours, no 'linear', no motion but transform and opacity", () => {
  for (const f of FILES) assert.doesNotMatch(src(f), /\bstyle=/, `${f} has an inline style`);
  const css = src("history.css");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "a hex colour");
  assert.doesNotMatch(css, /linear/i);
  assert.doesNotMatch(css, /animation:|@keyframes|transition:/);
  for (const f of FILES) assert.doesNotMatch(src(f), /#[0-9a-fA-F]{6}\b/, `${f} has a hex colour`);
});

test("[SR-118] the screens use only the history and backup calls, and the Expert pane has no button that scans, clears or writes", () => {
  const all = FILES.map(src).join("\n");
  for (const bad of ["lookFrame", "clearRun", "clearPlan", "codingApply", "codingUndo", "recover(", "setRealCar", "valueProbe"]) assert.equal(all.includes(bad), false, bad);
  const pane = src("expert/history-pane.tsx");
  assert.doesNotMatch(pane, /<button|<Button|onClick|historyScan|historyPrune|backupExport|backupImport|backupNow/);
  const files = src("BackupFile.tsx");
  assert.match(files, /backupExport\(\{ vin, history: withHistory, passphrase: pass, again \}\)/);
  assert.match(files, /backupImport\(\{ passphrase: ipass, history: true, confirm: true \}\)/);
  assert.doesNotMatch(files, /localStorage|sessionStorage|console\./, "the passphrase is kept nowhere");
  assert.match(files, /setPass\(""\)/, "the passphrase boxes are emptied once the file is made");
  assert.match(files, /type="password"/);
});

test("[SR-118] the Pro window bridge lists the ten calls with the same channel names as the contract", () => {
  const bridge = src("bridge.ts");
  const contract = readFileSync(join(ui, "..", "..", "src", "pro", "contract.ts"), "utf8");
  for (const [m, c] of [["historyStatus", "pro:history-status"], ["historyView", "pro:history-view"], ["historyCompare", "pro:history-compare"], ["historyScan", "pro:history-scan"], ["historyPrune", "pro:history-prune"], ["backupList", "pro:backup-list"], ["backupNow", "pro:backup-now"], ["backupExport", "pro:backup-export"], ["backupPreview", "pro:backup-preview"], ["backupImport", "pro:backup-import"]] as const) {
    assert.match(bridge, new RegExp(`${m}: "${c}"`), m);
    assert.ok(contract.includes(`"${c}"`), c);
  }
  const nav = src("App.tsx");
  assert.match(nav, /#\/history/);
  assert.match(nav, /#\/backupfile/);
});

test("[SR-114] a drop in mileage is red with an icon and words, a normal reading is plain, and unknown says Unknown", () => {
  assert.equal(noticeTone({ kind: "went-down", tone: "alert", fromSeq: 1, toSeq: 2, text: "x" }), "alert");
  assert.equal(noticeTone({ kind: "big-jump", tone: "warn", fromSeq: 1, toSeq: 2, text: "x" }), "warn");
  assert.equal(kmText(undefined), "Unknown");
  assert.equal(kmText(null), "Unknown");
  assert.equal(kmText(84213.4), "84,213.4 km");
  assert.equal(whenText("2026-12-25T09:37:17.148Z"), "2026-12-25 09:37 UTC");
});

test("[SR-119] every fault and coding state has a word, an icon and a tone, green only for fine, yellow for a note, red for a code that is there", () => {
  for (const v of [...Object.values(FAULT_WORD), ...Object.values(MARKER_WORD)]) {
    assert.ok(v.word.length > 3);
    assert.ok(v.icon.length > 0);
  }
  assert.equal(FAULT_WORD.present.tone, "alert");
  assert.notEqual(FAULT_WORD["cleared-by-us"].tone, "ok", "a cleared code is not called fine: it may come back");
  assert.equal(MARKER_WORD.elsewhere.word, "Coded elsewhere or unknown");
  assert.equal(MARKER_WORD.ours.tone, "ok");
});

test("[SR-119] a broken history is red and says it is not repaired, a nearly full one is yellow, and a healthy one is green", () => {
  const base = { ok: true, count: 3, bytes: 10, capBytes: 100, nearFull: false, full: false, headSeq: 3, head: "h", prunedCount: 0, writable: true, line: "fine" };
  assert.equal(checkLine({ ...base }).tone, "ok");
  assert.equal(checkLine({ ...base, nearFull: true }).tone, "warn");
  assert.equal(checkLine({ ...base, full: true }).tone, "alert");
  assert.equal(checkLine({ ...base, ok: false, problem: "a record was changed after it was saved", line: "The history file was changed. It has not been repaired." }).tone, "alert");
  assert.equal(checkLine(undefined).tone, "neutral");
  assert.equal(backupTone({ state: "failed", at: "", message: "", backupIds: [] }), "alert");
  assert.equal(backupTone({ state: "saved", at: "", message: "", backupIds: [] }), "ok");
});

test("[SR-110] the passphrase hint shows before export: a short one is refused with words, a mismatch is named, and the strength bar fills with the label", () => {
  assert.match(exportWhy({ vin: "V", pass: "short", again: "short" }), /12/);
  assert.match(exportWhy({ vin: "V", pass: "correct horse battery staple", again: "different words entirely" }), /not the same/);
  assert.equal(exportWhy({ vin: "V", pass: "correct horse battery staple", again: "correct horse battery staple" }), "");
  assert.match(exportWhy({ vin: "", pass: "", again: "" }), /car/i);
  assert.ok(STRENGTH["too short"].share < STRENGTH.weak.share && STRENGTH.weak.share < STRENGTH.fair.share && STRENGTH.fair.share < STRENGTH.strong.share);
  assert.equal(STRENGTH.strong.tone, "ok");
  assert.equal(STRENGTH.weak.tone, "alert");
});

test("[SR-119] picking scans to compare keeps two, oldest first, and a second tap on one puts it back", () => {
  assert.deepEqual(pickScan([], 5), [5]);
  assert.deepEqual(pickScan([5], 2), [2, 5]);
  assert.deepEqual(pickScan([2, 5], 9), [5, 9]);
  assert.deepEqual(pickScan([2, 5], 5), [2]);
});
