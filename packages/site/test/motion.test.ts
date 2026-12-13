import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MS, clamp01, countUpValue, easeOutCubic, shouldRunLoop, staggerDelay, trailDelay } from "../src/lib/motion.ts";
import { GAUGES, formatValue, makeSim, rng, trace } from "../src/lib/sim.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));

test("sim: same seed and time always give the same reading", () => {
  const a = makeSim(30);
  const b = makeSim(30);
  for (const t of [0, 0.25, 3.3, 20, 61.5, 600]) assert.deepEqual(a(t), b(t));
  assert.deepEqual(a(12.5), a(12.5));
  assert.notDeepEqual(makeSim(1)(12.5), makeSim(2)(12.5));
});

test("sim: the seeded random generator repeats and stays in 0..1", () => {
  const x = rng(7);
  const y = rng(7);
  for (let i = 0; i < 50; i++) {
    const v = x();
    assert.equal(v, y());
    assert.ok(v >= 0 && v < 1);
  }
});

test("sim: readings stay in believable ranges for ten minutes", () => {
  const sim = makeSim(30);
  for (let t = 0; t < 600; t += 0.5) {
    const r = sim(t);
    assert.ok(r.rpm >= 600 && r.rpm <= 2600, `rpm ${r.rpm}`);
    assert.ok(r.coolant >= 60 && r.coolant <= 95, `coolant ${r.coolant}`);
    assert.ok(r.volts >= 13.6 && r.volts <= 14.4, `volts ${r.volts}`);
  }
});

test("sim: formatting uses the gauge's own digits, and traces end on the current reading", () => {
  assert.equal(formatValue({ digits: 1 }, 14.049), "14.0");
  assert.equal(formatValue({ digits: 0 }, 780.4), "780");
  assert.equal(GAUGES.length, 3);
  const sim = makeSim(30);
  const t = trace(sim, "rpm", 20, 40, 0.25);
  assert.equal(t.length, 40);
  assert.equal(t[39], sim(20).rpm);
  assert.equal(t[0], sim(20 - 39 * 0.25).rpm);
});

test("count-up: eases out, starts at 0, ends exactly on the target", () => {
  assert.equal(countUpValue(124, 0, 700), 0);
  assert.equal(countUpValue(124, 700, 700), 124);
  assert.equal(countUpValue(124, 5000, 700), 124);
  assert.ok(easeOutCubic(0.5) > 0.5, "fast start");
  assert.ok(easeOutCubic(0.9) < 1);
  let prev = -1;
  for (let ms = 0; ms <= 700; ms += 35) {
    const v = countUpValue(124, ms, 700);
    assert.ok(v >= prev);
    prev = v;
  }
  assert.equal(clamp01(-3), 0);
  assert.equal(clamp01(3), 1);
});

test("count-up: reduced motion and zero duration show the end value at once", () => {
  assert.equal(countUpValue(124, 0, 700, true), 124);
  assert.equal(countUpValue(124, 0, 0), 124);
});

test("stagger: 30ms per row, capped, secondary parts trail by 50ms", () => {
  assert.equal(MS.stagger, 30);
  assert.equal(MS.trail, 50);
  assert.equal(staggerDelay(0), 0);
  assert.equal(staggerDelay(3), 90);
  assert.equal(staggerDelay(500), 12 * 30);
  assert.equal(staggerDelay(-2), 0);
  assert.equal(trailDelay(2), 60 + 50);
});

test("reduced motion: loops run only when allowed, visible and on screen", () => {
  assert.equal(shouldRunLoop({ reduced: false, visible: true, inView: true }), true);
  assert.equal(shouldRunLoop({ reduced: true, visible: true, inView: true }), false);
  assert.equal(shouldRunLoop({ reduced: false, visible: false, inView: true }), false);
  assert.equal(shouldRunLoop({ reduced: false, visible: true, inView: false }), false);
});

test("motion tokens: one place (the UI library), matching the numbers the code uses, with a reduced-motion override", () => {
  const css = readFileSync(rel("../../ui/src/tokens.css"), "utf8");
  const ui = readFileSync(rel("../../ui/src/ui.css"), "utf8");
  const px = (name: string) => Number(new RegExp(`--${name}:\\s*(\\d+)ms`).exec(css)?.[1]);
  assert.equal(px("dur-press"), MS.press);
  assert.equal(px("dur-enter"), MS.enter);
  assert.equal(px("dur-exit"), MS.exit);
  assert.equal(px("stagger"), MS.stagger);
  assert.match(css, /--press-scale:\s*\.97/);
  assert.match(css, /--pop-scale:\s*\.95/);
  assert.match(ui, /@media \(prefers-reduced-motion: reduce\)/);
  assert.ok(MS.popOut < MS.popIn && MS.exit < MS.enter, "exits are shorter than entrances");
  // The site file may use the tokens but never redefine them.
  assert.doesNotMatch(readFileSync(rel("../src/site.css"), "utf8"), /--(dur|ease|stagger|press-scale|pop-scale)[\w-]*\s*:/);
});

test("demo: the window says it is simulated and the css never animates layout properties", () => {
  const demo = readFileSync(rel("../src/components/demo/AppDemo.tsx"), "utf8");
  assert.match(demo, /<Badge tone="accent">Simulated<\/Badge>/);
  assert.match(demo, /Read only/);
  for (const css of [readFileSync(rel("../src/site.css"), "utf8"), readFileSync(rel("../../ui/src/ui.css"), "utf8")]) {
    const f = "css";
    for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) assert.doesNotMatch(m[1]!, /\b(width|height|top|left|right|bottom|margin|padding)\b/, `${f}: ${m[0]}`);
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const line of bare.split("\n").filter((l) => /\blinear\b/.test(l))) assert.match(line, /animation:\s*(ui-grow|ui-spin|signal-run|flow-run)\b|animation-duration/, `${f}: linear outside progress bars, the spinner and the two endless strips on the home page: ${line.trim()}`);
  }
});
