import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STAGES } from "../../core/src/pro/index.ts";
import type { AssistView, StageState } from "../../core/src/pro/index.ts";
import { END_LOOK, STAGE_LOOK, nowLine, pollMs, startState, stopButton } from "../pro-ui/src/assist-view.ts";
import { PRO_CHANNELS, PRO_FORBIDDEN_WORDS, PRO_ALLOWED } from "../src/pro/contract.ts";

const src = (f: string) => readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", f), "utf8");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const ready = (o: Partial<AssistView["ready"]> = {}): AssistView["ready"] => ({ feature: { id: "f", name: "Daytime lights at night", module: "Light", what: "" }, values: [{ raw: 1, label: "Dimmed to 70%" }], current: "Full brightness", needsAck: false, ackText: "I will test this on my car", why: "", ...o });
const view = (o: Partial<AssistView> = {}): AssistView => ({ active: false, finished: false, startedAt: null, stages: STAGES.map((s) => ({ id: s.id, n: s.n, title: s.title, doing: s.doing, state: "waiting" as StageState, detail: "" })), current: null, doing: "", stop: { requested: false, note: "" }, report: null, ready: ready(), ...o });

test("the stepper uses green for ok, yellow for a note and red for a stop, and every state has a word and an icon", () => {
  assert.equal(STAGE_LOOK.ok.tone, "ok");
  assert.equal(STAGE_LOOK.warn.tone, "warn");
  assert.equal(STAGE_LOOK.failed.tone, "alert");
  for (const s of Object.values(STAGE_LOOK)) assert.ok(s.word && s.icon);
  assert.equal(END_LOOK["needs-attention"].tone, "alert");
  assert.equal(END_LOOK["needs-answer"].tone, "warn");
  assert.equal(END_LOOK.done.tone, "ok");
});

test("Stop is a real button that is on for the whole time a job runs, and says what it will do", () => {
  const on = stopButton(view({ active: true }));
  assert.deepEqual([on.label, on.disabled], ["Stop", false]);
  assert.match(on.note, /switches writing off at once/);
  assert.match(on.note, /put back and checked/);
  const pressed = stopButton(view({ active: true, stop: { requested: true, note: "Stopping." } }));
  assert.deepEqual([pressed.label, pressed.disabled], ["Stopping", true]);
  assert.equal(stopButton(view()).disabled, true, "nothing to stop when nothing runs");
  assert.match(src("AssistedJob.tsx"), /<Button variant="danger" className="as-stop"[^>]*disabled=\{stopB\.disabled\}/);
});

test("Start needs only the value, the name and (for an unverified entry) the agreement, and says which is missing", () => {
  const f = { name: "Ayan", ack: false, value: 1 };
  assert.equal(startState(view(), f).disabled, false);
  assert.match(startState(view(), { ...f, name: "" }).why, /your name/);
  assert.match(startState(view(), { ...f, value: null }).why, /Pick/);
  assert.match(startState(view({ ready: ready({ needsAck: true }) }), f).why, /I will test this on my car/);
  assert.equal(startState(view({ ready: ready({ needsAck: true }) }), { ...f, ack: true }).disabled, false);
  assert.equal(startState(view({ ready: ready({ why: "Real car mode is off." }) }), f).disabled, true);
  assert.equal(startState(view({ active: true }), f).disabled, true);
});

test("there are no options to skip or loosen: the screen has one start button and no stage, limit or step control", () => {
  const tsx = src("AssistedJob.tsx");
  assert.equal((tsx.match(/Start the assisted job/g) ?? []).length, 1);
  assert.doesNotMatch(tsx, /\b(skip|override|force|ignore|loosen|advanced)\w*\s*[:=(]/i, "no control named like a way round a stage");
  const bridge = src("assist-bridge.ts");
  assert.match(bridge, /start\(a: \{ value: number; name: string; ack\?: boolean; canaryOnly\?: boolean; confirm: true \}\)/);
});

test("polling is quick while a job runs and slow otherwise; the line under the stepper names the stage of nine", () => {
  assert.equal(pollMs(view({ active: true })), 400);
  assert.equal(pollMs(view()), 5000);
  const v = view({ active: true, current: "dryrun", doing: "Working out the exact change.", stages: view().stages });
  assert.equal(nowLine(v), "Stage 4 of 9: Dry run on a copy. Working out the exact change.");
  assert.equal(nowLine(view()), "");
});

test("the new screen files follow the repo rules: no inline styles, no hex colours, no 'linear', only transform and opacity move", () => {
  for (const f of ["AssistedJob.tsx", "assist-view.ts", "assist-bridge.ts"]) assert.doesNotMatch(src(f), /\bstyle=/, `${f} has an inline style`);
  const css = strip(src("assist.css"));
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /linear/i);
  for (const m of css.matchAll(/transition\s*:\s*([^;]+);/g)) assert.match(m[1]!, /^(transform|opacity)\b/, m[0]);
  for (const m of css.matchAll(/transition-property\s*:\s*([^;]+);/g)) assert.match(m[1]!, /^(transform|opacity)(\s*,\s*(transform|opacity))*$/, m[0]);
  for (const m of css.matchAll(/@keyframes[^{]+\{([\s\S]*?\})\s*\}/g)) assert.doesNotMatch(m[1]!.replace(/transform\s*:[^;]+;|opacity\s*:[^;]+;/g, ""), /[a-z-]+\s*:\s*[^;]+;/, "a keyframe moves something other than transform or opacity");
  for (const m of css.matchAll(/animation\s*:[^;]*?(\d+)(m?s)/g)) assert.ok(m[2] === "ms" ? Number(m[1]) <= 900 : false, m[0]);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test("the assisted job's four channels exist, are on the fixed list, and name no raw action", () => {
  for (const c of [PRO_CHANNELS.assistStart, PRO_CHANNELS.assistView, PRO_CHANNELS.assistStop, PRO_CHANNELS.assistAnswer]) {
    assert.ok(PRO_ALLOWED.includes(c));
    assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS, c);
  }
  const pre = readFileSync(join(import.meta.dirname, "..", "src", "pro", "preload.cts"), "utf8");
  for (const [name, ch] of [["assistStart", "pro:assist-start"], ["assistView", "pro:assist-view"], ["assistStop", "pro:assist-stop"], ["assistAnswer", "pro:assist-answer"]] as const) assert.match(pre, new RegExp(`${name}: .*call\\("${ch}"`));
  const b = src("assist-bridge.ts");
  for (const ch of ["pro:assist-start", "pro:assist-view", "pro:assist-stop", "pro:assist-answer"]) assert.ok(b.includes(ch));
});

test("the screen is reachable from the menu and drawn above no stopped put-back", () => {
  const app = src("App.tsx");
  assert.match(app, /href: "#\/assist"/);
  assert.match(app, /route === "assist" \? \(\s*<AssistedJob/);
  assert.ok(app.indexOf("<StoppedPutBack") < app.indexOf("<AssistedJob"), "the stopped put-back notice stays above every page");
});
