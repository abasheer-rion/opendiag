// The live dashboard picture in the hero: deterministic values, a clock that moves and pauses, a fixed box, no inline styles.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import {
  DASH_ALT, DASH_H, DASH_START, DASH_W, FRAME_MS, LIMIT_V, TICK_MS, TILES, TRACES, clockText, createDashClock, dashAt, formatTile, frameAt, lowestVolts, testPassed, tracePathAt, type Frame,
} from "../src/lib/dash.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");

async function ssr<T>(file: string, run: (mod: Record<string, unknown>) => T): Promise<T> {
  const server = await createServer({ root: rel(".."), configFile: false, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] }, plugins: [(await import("@vitejs/plugin-react")).default()] });
  try { return run((await server.ssrLoadModule(file)) as Record<string, unknown>); } finally { await server.close(); }
}

test("dash: the same time always gives the same numbers, and they stay plausible for ten minutes", () => {
  assert.deepEqual(dashAt(42), dashAt(42));
  for (let t = 0; t <= 600; t += 1) {
    const s = dashAt(t);
    for (const v of Object.values(s)) assert.ok(Number.isFinite(v));
    assert.ok(s.rpm >= 650 && s.rpm < 2600, `rpm ${s.rpm}`);
    assert.ok(s.volts > 13.4 && s.volts < 14.6, `volts ${s.volts}`);
    assert.ok(s.coolant > 60 && s.coolant < 95);
    assert.ok(Math.abs(s.trim) < 4 && s.boost > -0.05 && s.boost < 0.5 && s.intake > 20 && s.intake < 30);
  }
});

test("dash: values move smoothly, one second to the next", () => {
  for (let t = 0; t < 300; t++) {
    assert.ok(Math.abs(dashAt(t + 1).rpm - dashAt(t).rpm) < 1100, "no jump in speed (a blip of the pedal is the largest move)");
    assert.ok(Math.abs(dashAt(t + 1).volts - dashAt(t).volts) < 0.4, "no jump in voltage");
  }
  const rpms = new Set(Array.from({ length: 20 }, (_, i) => Math.round(dashAt(DASH_START + i).rpm)));
  assert.ok(rpms.size > 10, "the speed wobbles");
});

test("dash: the six tiles, their formats and status colours", () => {
  assert.deepEqual(TILES.map((t) => t.label), ["Battery", "Engine speed", "Coolant temp", "Boost", "Fuel trim", "Intake air"]);
  assert.equal(formatTile({ digits: 1 }, -0.04), "0.0");
  assert.equal(formatTile({ digits: 1 }, -0.8), "-0.8");
  const volts = TILES[0]!;
  assert.equal(volts.tone(13.9), "ok");
  assert.equal(volts.tone(12.2), "warn");
  assert.equal(volts.tone(11.5), "alert");
  assert.equal(TILES[2]!.tone(108), "warn");
  assert.equal(clockText(42), "00:42");
  assert.equal(clockText(125), "02:05");
});

test("dash: the trace is a finite path inside its box, and the test result is worked out from the values", () => {
  for (const tick of [DASH_START, DASH_START + 1, 300]) {
    for (const spec of TRACES) {
      const d = tracePathAt(spec, tick);
      assert.doesNotMatch(d, /NaN|Infinity/);
      const pts = [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
      assert.ok(pts.length > 100);
      assert.ok(pts.every(([x, y]) => x >= 0 && x <= DASH_W + 21 && y >= 0 && y <= DASH_H), "inside the box");
    }
  }
  // One second later the same picture sits one second further left, so sliding by one second's width joins the two without a jump.
  const a = tracePathAt(TRACES[1]!, 50), b = tracePathAt(TRACES[1]!, 51);
  const ys = (d: string) => [...d.matchAll(/[ML]-?[\d.]+ (-?[\d.]+)/g)].map((m) => m[1]);
  assert.deepEqual(ys(a).slice(2), ys(b).slice(0, -2));
  assert.equal(testPassed(DASH_START), true);
  assert.ok(lowestVolts(DASH_START) > LIMIT_V);
});

test("dash: the clock runs on fake timers, pauses without losing time and resumes", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  const advance = (ms: number) => { for (let t = 0; t < ms; t += FRAME_MS) mock.timers.tick(FRAME_MS); };
  try {
    const seen: Frame[] = [];
    const clock = createDashClock((f) => seen.push(f));
    clock.start();
    advance(TICK_MS * 2 + FRAME_MS);
    assert.ok(seen.length >= 60, "about thirty frames a second");
    assert.equal(seen.at(-1)!.tick, DASH_START + 2);
    assert.ok(new Set(seen.map((f) => f.tick)).size === 3, "values change once a second");
    clock.stop();
    const count = seen.length;
    advance(TICK_MS * 30);
    assert.equal(seen.length, count, "nothing runs while paused");
    clock.start();
    advance(TICK_MS);
    assert.equal(seen.at(-1)!.tick, DASH_START + 3, "time spent paused does not count");
    clock.start(); // a second start does not make a second loop
    mock.timers.tick(FRAME_MS);
    clock.stop();
  } finally { mock.timers.reset(); }
  assert.deepEqual(frameAt(0), { tick: DASH_START, frac: 0 });
  assert.equal(frameAt(1500).tick, DASH_START + 1);
  assert.ok(Math.abs(frameAt(1500).frac - 0.5) < 1e-9);
});

test("hero: renders the dashboard with its label, caption and a fixed first picture", async () => {
  const html = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  const hero = html.slice(html.indexOf('class="home-hero"'), html.indexOf('id="look"'));
  assert.ok(hero.includes("hd-edge") && hero.includes("class=\"hd\""));
  for (const must of ["Sample data, practice mode", "Product demo · sample data", "Practice mode", "Recording", "00:42", "Battery stays above 12.0 V", "Passed", "2017 BMW F30", ...TILES.map((t) => t.label)]) assert.ok(hero.includes(must), must);
  assert.ok(hero.includes(`aria-label="${DASH_ALT}"`), "a text description of the picture");
  assert.doesNotMatch(hero, /\sstyle=/);
  assert.doesNotMatch(hero, /home-signal|class="sg /, "the old line picture is gone");
  assert.equal(hero.match(/<h1[\s>]/g)?.length, 1);
  // The first picture is the same every time, so server and browser agree and nothing shifts.
  const again = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  assert.equal(again, html);
  assert.doesNotMatch(DASH_ALT + hero.replace(/<[^>]+>/g, " "), /\bsafe(ly)?\b|brick|guarantee|\bAI\b|assistant/i);
});

test("hero: the showcase Logging frame is not the hero dashboard", async () => {
  const html = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  const look = html.slice(html.indexOf('id="look"'), html.indexOf('id="limits"'));
  assert.ok(look.includes("Log profile") && look.includes("Results of the last run"));
  assert.doesNotMatch(look, /mf-chart|mf-trace/, "no second copy of the trace");
  assert.doesNotMatch(look, /Engine speed<\/span><span class="mf-num"/);
});

test("dash css: tokens only, fixed shape, no loops, nothing animated, honest and scoped", () => {
  const css = read("../src/dash.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "no hex colours");
  assert.doesNotMatch(css, /\blinear\b/);
  assert.doesNotMatch(css, /@keyframes|animation|transition/, "the trace is moved by the clock, never by a CSS loop");
  assert.match(css, /\.hd \{[^}]*aspect-ratio: 16 \/ 11;/, "a fixed shape, so the first paint does not shift");
  assert.match(css, /\.hd \{[^}]*container-type: inline-size;/);
  assert.match(css, /@media \(min-width: 1024px\) \{[^}]*\.hd-edge \{ margin-right: calc\(\(100cqw - 100vw\) \/ 2\); \}/, "beside the text from 1024, to the page edge");
  assert.match(css, /\.hd \{[^}]*overflow: hidden;/);
  const site = read("../src/site.css");
  assert.match(site, /\.home-hero \{[^}]*overflow: hidden;/, "the hero clips, so the cropped picture never makes the page scroll sideways");
  assert.doesNotMatch(read("../src/components/HeroDash.tsx"), /style=\{|\.style\./);
  assert.match(read("../src/components/HeroDash.tsx"), /useReducedMotion[\s\S]*useVisible[\s\S]*useInView[\s\S]*shouldRunLoop/, "stops when reduced, hidden or off screen");
});
