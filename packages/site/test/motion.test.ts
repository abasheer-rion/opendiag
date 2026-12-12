import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MS, activeIndex, clamp01, countUpValue, easeOutCubic, shouldRunLoop, staggerDelay, trailDelay } from "../src/lib/motion.ts";
import { GAUGES, formatValue, fraction, makeSim, needleAngle, rng, sparkPoints, trace } from "../src/lib/sim.ts";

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

test("sim: needle angle is clamped to the dial and formatting uses the gauge's digits", () => {
  const rpm = GAUGES[0]!;
  assert.equal(needleAngle(rpm, -50), -90);
  assert.equal(needleAngle(rpm, 99999), 90);
  assert.equal(needleAngle(rpm, 2000), 0);
  assert.equal(fraction({ min: 10, max: 20 }, 15), 0.5);
  assert.equal(formatValue({ digits: 1 }, 14.049), "14.0");
  assert.equal(formatValue({ digits: 0 }, 780.4), "780");
});

test("sim: trace and sparkline points have the expected shape", () => {
  const sim = makeSim(30);
  const t = trace(sim, "rpm", 20, 40, 0.25);
  assert.equal(t.length, 40);
  assert.equal(t[39], sim(20).rpm);
  const pts = sparkPoints(GAUGES[0]!, t, 120, 28).split(" ");
  assert.equal(pts.length, 40);
  assert.ok(pts[0]!.startsWith("0.0,") && pts[39]!.startsWith("120.0,"));
  for (const p of pts) {
    const y = Number(p.split(",")[1]);
    assert.ok(y >= 0 && y <= 28);
  }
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

test("scroll spy: the last section above the line wins, -1 before the first", () => {
  assert.equal(activeIndex([500, 900, 1400], 200), -1);
  assert.equal(activeIndex([100, 900, 1400], 200), 0);
  assert.equal(activeIndex([-800, -100, 150, 900], 200), 2);
  assert.equal(activeIndex([], 200), -1);
});

test("motion tokens: one place, matching the numbers the code uses, with a reduced-motion override", () => {
  const css = readFileSync(rel("../src/motion.css"), "utf8");
  const px = (name: string) => Number(new RegExp(`--${name}:\\s*(\\d+)ms`).exec(css)?.[1]);
  assert.equal(px("dur-press"), MS.press);
  assert.equal(px("dur-fade"), MS.fade);
  assert.equal(px("dur-icon"), MS.icon);
  assert.equal(px("dur-pop-in"), MS.popIn);
  assert.equal(px("dur-pop-out"), MS.popOut);
  assert.equal(px("dur-move"), MS.move);
  assert.equal(px("dur-enter"), MS.enter);
  assert.equal(px("dur-exit"), MS.exit);
  assert.equal(px("stagger"), MS.stagger);
  assert.equal(px("trail"), MS.trail);
  assert.match(css, /--press-scale:\s*\.97/);
  assert.match(css, /--pop-from:\s*\.95/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.ok(MS.popOut < MS.popIn && MS.exit < MS.enter, "exits are shorter than entrances");
  // No other file may redefine a token.
  for (const f of ["styles.css", "demo.css"]) {
    assert.doesNotMatch(readFileSync(rel(`../src/${f}`), "utf8"), /--(dur|ease|stagger|trail|rise|lift|press-scale|pop-from)[\w-]*\s*:/, f);
  }
});

test("demo: the window says it is simulated and the css never animates layout properties", () => {
  const demo = readFileSync(rel("../src/components/demo/AppDemo.tsx"), "utf8");
  assert.match(demo, /Simulated demo/);
  assert.match(demo, /No real car or adapter was used/);
  for (const f of ["motion.css", "demo.css", "styles.css"]) {
    const css = readFileSync(rel(`../src/${f}`), "utf8");
    for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) assert.doesNotMatch(m[1]!, /\b(width|height|top|left|right|bottom|margin|padding)\b/, `${f}: ${m[0]}`);
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const line of bare.split("\n").filter((l) => /\blinear\b/.test(l))) assert.match(line, /animation:\s*(grow|spin)\b|animation-duration/, `${f}: linear outside progress bars and the spinner: ${line.trim()}`);
  }
});
