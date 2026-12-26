import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canClose, cancelView, needsAsking, stopLabel, stoppedText, stoppedWord } from "../pro-ui/src/job-controls.ts";
import { formatMmSs, isStopKey, safeModeStrip } from "../pro-ui/src/safe-mode.ts";
import type { RunningJob, SafeMode, StoppedWrite } from "../pro-ui/src/bridge.ts";

const src = (f: string) => readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", f), "utf8");
const job = (o: Partial<RunningJob> = {}): RunningJob => ({ kind: "write", phase: "checking", cancelling: false, canCancel: true, cancelWarning: "", ...o });
const view = (o: Partial<Parameters<typeof cancelView>[0]> = {}) => cancelView({ running: true, job: job(), pressed: false, confirming: false, ...o });

test("Cancel: nothing running shows no job button, and the slot keeps its room", () => {
  const v = view({ running: false, job: null });
  assert.equal(v.state, "idle");
  assert.equal(v.note, "");
});

test("Cancel: before the session reports the job it is disabled and says it is starting, never a dead click", () => {
  const v = view({ job: null });
  assert.deepEqual([v.state, v.disabled, v.note], ["starting", true, "Starting."]);
});

test("Cancel: before anything is sent it is one click, with no question, and says nothing was sent", () => {
  const v = view();
  assert.equal(v.state, "ready");
  assert.equal(v.disabled, false);
  assert.match(v.note, /Nothing has been sent to the car yet/);
  assert.equal(needsAsking(job()), false);
});

test("Cancel: once a write is in flight or done it asks first, and says what stopping does", () => {
  for (const phase of ["writing", "written"] as const) {
    const j = job({ phase, cancelWarning: "Stopping now puts the saved copy back, so your change will be undone." });
    assert.equal(needsAsking(j), true);
    const v = view({ job: j, confirming: true });
    assert.equal(v.state, "confirm");
    assert.equal(v.tone, "warn");
    assert.equal(v.ask?.keep, "Keep going");
    assert.equal(v.ask?.stop, "Stop and put the copy back");
    assert.match(v.ask!.text, /your change will be undone/);
  }
  // Before the owner presses it, the button is simply ready.
  assert.equal(view({ job: job({ phase: "writing", cancelWarning: "x" }) }).state, "ready");
});

test("Cancel: a clear says its own thing, because a clear cannot be put back", () => {
  const j = job({ kind: "clear", phase: "writing", cancelWarning: "Codes already cleared stay cleared." });
  assert.equal(stopLabel(j), "Stop clearing");
  assert.equal(view({ job: j, confirming: true }).ask?.stop, "Stop clearing");
  assert.equal(stopLabel(job()), "Stop and put the copy back");
});

test("Cancel: while the saved copy goes back it is disabled and explains that it cannot be stopped half way", () => {
  const v = view({ job: job({ phase: "putting-back", canCancel: false }), confirming: true });
  assert.equal(v.state, "locked");
  assert.equal(v.disabled, true);
  assert.equal(v.ask, null, "no question is asked about something that cannot be stopped");
  assert.match(v.note, /cannot be stopped half way/);
});

test("Cancel: after it is pressed it says Stopping and cannot be pressed again, whether the page or the session noticed first", () => {
  for (const v of [view({ pressed: true }), view({ job: job({ cancelling: true }) }), view({ job: null, pressed: true })]) {
    assert.equal(v.state, "stopping");
    assert.equal(v.label, "Stopping…");
    assert.equal(v.disabled, true);
    assert.equal(v.spinner, true);
  }
});

test("Cancel: the session's own sentence is shown when there is one", () => {
  assert.equal(view({ pressed: true, reply: "Stopping at the next step. Nothing has been sent to the car yet." }).note, "Stopping at the next step. Nothing has been sent to the car yet.");
});

test("Cancel: the button words are one of a few, so the slot never changes width with them", () => {
  const css = src("pro.css");
  assert.match(css, /\.pro-job-btn \{[^}]*min-width: 140px/);
  const labels = new Set<string>();
  for (const v of [view({ running: false, job: null }), view(), view({ pressed: true }), view({ job: job({ phase: "putting-back", canCancel: false }) })]) labels.add(v.label);
  assert.deepEqual([...labels].sort(), ["Cancel job", "Stopping…"]);
  assert.ok([...labels].every((l) => l.length <= 14));
});

test("a stopped job says so in its title, and a job Cancel reached too late says that instead", () => {
  assert.deepEqual(stoppedWord({ state: "aborted", cancelled: true }), { word: "Stopped, nothing changed", tone: "warn" });
  assert.deepEqual(stoppedWord({ state: "rolled-back", cancelled: true }), { word: "Stopped, put back", tone: "warn" });
  assert.deepEqual(stoppedWord({ state: "changed", cancelled: true }), { word: "Stopped, partly done", tone: "warn" });
  assert.deepEqual(stoppedWord({ state: "rollback-failed", cancelled: true }), { word: "Needs attention", tone: "alert" });
  assert.deepEqual(stoppedWord({ state: "done", cancelIgnored: true }), { word: "Done, Cancel came too late", tone: "ok" });
  assert.equal(stoppedWord({ state: "done" }), null);
  assert.equal(stoppedWord({ state: "rolled-back" }), null, "a failure that was not Cancel keeps its own words");
});

const stopped = (o: Partial<StoppedWrite> = {}): StoppedWrite => ({ id: "t1", address: 0x40, module: "Body module (FEM)", reason: "The module no longer holds a value this window wrote.", at: "2026-12-18T10:00:00.000Z", copyMissing: false, ...o });

test("a stopped put-back: nothing to show when there is none", () => {
  assert.equal(stoppedText([], true), null);
});

test("a stopped put-back: says in plain words what happened and that nothing new can be written", () => {
  const t = stoppedText([stopped()], false)!;
  assert.equal(t.title, "A put-back was stopped");
  assert.match(t.what.join(" "), /Body module \(FEM\)/);
  assert.match(t.what.join(" "), /stopped on purpose/);
  assert.match(t.what.join(" "), /nothing new can be written/);
  assert.equal(t.open, "Close stopped put-back");
  assert.equal(t.close, "Close it, send nothing");
});

test("a stopped put-back: the confirm step says the module may hold a value this app did not write, and that nothing is sent", () => {
  const t = stoppedText([stopped()], false)!;
  const m = t.meaning.join(" ");
  assert.match(m, /sends nothing to the car/);
  assert.match(m, /may now hold a value this app did not write/);
  assert.match(m, /checked the car yourself/);
  assert.match(t.tick, /may hold a value this app did not write/);
  assert.doesNotMatch(m, /Real car mode/, "the simulator has no Real car mode to switch off");
});

test("a stopped put-back on a real car says Real car mode switches off and every check runs again", () => {
  assert.match(stoppedText([stopped()], true)!.meaning.join(" "), /Real car mode switches off.*every check runs again from the start/);
});

test("several stopped put-backs are counted and named once each", () => {
  const t = stoppedText([stopped(), stopped({ id: "t2" }), stopped({ id: "t3", module: "Lights", address: 0x6b })], true)!;
  assert.equal(t.title, "3 put-backs were stopped");
  assert.match(t.what[0]!, /Body module \(FEM\), Lights/);
  assert.equal(t.open, "Close stopped put-backs");
});

test("closing needs the ticked sentence and no job running", () => {
  assert.equal(canClose(false, false), false);
  assert.equal(canClose(true, true), false);
  assert.equal(canClose(true, false), true);
});

/* The window's own source: the repo rules for this UI, and that the buttons are wired to the safe calls. */

test("the Pro window source follows the repo rules: no inline styles, no hex colours, no 'linear', motion only transform and opacity", () => {
  for (const f of ["screens.tsx", "bits.tsx", "App.tsx"]) assert.doesNotMatch(src(f), /\bstyle=/, `${f} has an inline style`);
  const css = src("pro.css");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "a hex colour");
  assert.doesNotMatch(css, /linear/i);
  for (const m of css.matchAll(/transition:\s*([^;]+);/g)) assert.match(m[1]!, /^(none|transform|opacity|clip-path)\b/, m[0]);
  assert.doesNotMatch(css, /animation:|@keyframes/);
});

test("the Cancel button is in the clear and coding screens, and closing a stopped put-back sends both answers", () => {
  const screens = src("screens.tsx");
  assert.match(screens, /useJobControl\(api, busy, onError\)/g);
  assert.equal((screens.match(/<CancelSlot /g) ?? []).length >= 4, true, "clear dialog, review row, review dialog, undo");
  const bits = src("bits.tsx");
  assert.match(bits, /api\.leaveStopped\(\{ confirm: true, understood: true, \.\.\.\(t\.missing \? \{ copyMissingUnderstood: missingTicked \} : \{\}\) \}\)/);
  assert.match(bits, /disabled=\{!canClose\(ticked, busy, !t\.missing \|\| missingTicked\)\}/);
  // The window may not close a running job's dialog by accident.
  assert.match(screens, /onClose=\{busy \? \(\) => undefined : /);
  // Escape means keep going, never stop.
  assert.match(bits, /e\.key === "Escape" && setConfirming\(false\)/);
});

test("the bridge names the two calls the window uses, and the channels exist", () => {
  const b = src("bridge.ts");
  assert.match(b, /cancel: "pro:cancel"/);
  assert.match(b, /leaveStopped: "pro:leave-stopped"/);
});

test("the Electron bridge hands the two answers to the close call, so the channel can check them", () => {
  const pre = readFileSync(join(import.meta.dirname, "..", "src", "pro", "preload.cts"), "utf8");
  assert.match(pre, /leaveStopped: \(a: unknown\) => call\("pro:leave-stopped", a\)/);
  assert.match(pre, /cancel: \(\) => call\("pro:cancel"\)/);
});

test("a stopped put-back is shown once, above every page, so it is never hidden on the page the owner is on", () => {
  const app = src("App.tsx");
  const screens = src("screens.tsx");
  assert.match(app, /<StoppedPutBack /);
  assert.ok(app.indexOf("<StoppedPutBack") < app.indexOf("<Faults "), "above the page switch");
  assert.equal((screens.match(/<StoppedPutBack/g) ?? []).length, 0, "not drawn a second time inside a page");
});

/* ------------------------------------------------ safe mode strip and a missing saved copy */

const sm = (o: Partial<SafeMode> = {}): SafeMode => ({ state: "safe", label: "Read-only safe mode", line: "x", remainingMs: 0, scope: null, canStop: false, ...o });

test("safe mode strip: green by default, with no Stop button because there is nothing to stop", () => {
  const v = safeModeStrip(sm());
  assert.equal(v.tone, "ok");
  assert.equal(v.label, "Read-only safe mode");
  assert.equal(v.button, null);
});

test("safe mode strip: yellow with the time left, and a Stop button that is on", () => {
  const v = safeModeStrip(sm({ state: "armed", remainingMs: 95_000, scope: "change", canStop: true }), 1000, 1000);
  assert.equal(v.tone, "warn");
  assert.equal(v.label, "Armed for writing — expires in 1:35");
  assert.deepEqual(v.button, { label: "Stop writing", disabled: false });
  assert.equal(v.pollMs <= 1000, true);
});

test("safe mode strip: the countdown runs from when the reply came in and never goes below zero", () => {
  const armed = sm({ state: "armed", remainingMs: 10_000, canStop: true });
  assert.equal(safeModeStrip(armed, 0, 4_000).label, "Armed for writing — expires in 0:06");
  assert.equal(safeModeStrip(armed, 0, 60_000).label, "Armed for writing — expires in 0:00");
  assert.equal(formatMmSs(0), "0:00");
  assert.equal(formatMmSs(1), "0:01", "rounds up, never says 0:00 with time left");
  assert.equal(formatMmSs(125_000), "2:05");
});

test("safe mode strip: red when stopped, and Stop is disabled while a stop is going through or the copy is going back", () => {
  assert.equal(safeModeStrip(sm({ state: "stopped", label: "Writing stopped" })).tone, "alert");
  assert.equal(safeModeStrip(sm({ state: "armed", remainingMs: 5000, canStop: true }), 0, 0, true).button?.disabled, true);
  assert.equal(safeModeStrip(sm({ state: "armed", remainingMs: 5000, canStop: false })).button?.disabled, true);
});

test("safe mode strip: the stop key is Alt+Shift+S and nothing close to it", () => {
  const k = (o: object) => isStopKey({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: "KeyS", ...o });
  assert.equal(k({}), true);
  assert.equal(k({ altKey: false }), false);
  assert.equal(k({ shiftKey: false }), false);
  assert.equal(k({ ctrlKey: true }), false);
  assert.equal(k({ code: "KeyD" }), false);
});

test("a stopped put-back whose saved copy is missing says so, and needs its own second tick", () => {
  const t = stoppedText([stopped({ copyMissing: true })], false)!;
  assert.match(t.missing!.what, /not in the backup vault/);
  assert.match(t.missing!.tick, /saved copy is missing/);
  assert.equal(stoppedText([stopped()], false)!.missing, null, "no extra step when the copy is there");
  assert.equal(canClose(true, false, false), false, "the first tick alone is not enough");
  assert.equal(canClose(true, false, true), true);
  assert.equal(canClose(true, false), true, "the old two-argument use still works");
});

test("the strip is on every page, the Stop button is a real button, and no inline styles or hex colours were added", () => {
  const app = src("App.tsx");
  assert.match(app, /<SafeModeStrip/);
  const bits = src("bits.tsx");
  assert.match(bits, /<Button variant="danger" className="pro-safe-stop"/);
  assert.match(bits, /aria-keyshortcuts/);
  assert.match(bits, /role="status"/);
  assert.doesNotMatch(bits + app, /style=\{/);
  assert.doesNotMatch(src("pro.css"), /#[0-9a-fA-F]{3,8}\b/);
});
