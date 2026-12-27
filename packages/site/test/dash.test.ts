// The live dashboard picture in the hero: deterministic values, a clock that moves and pauses, a fixed box, no inline styles.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import {
  CYCLE_MS, DASH_ALT, DASH_H, DASH_W, FRAME_MS, PHASES, STILL_MS, TILES, TRACES, VALUE_MS, clockText, createDashClock, dashAt, formatTile, marksAt, phaseAt, storyAt, testPassed, tracePathAt,
} from "../src/lib/dash.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");

async function ssr<T>(file: string, run: (mod: Record<string, unknown>) => T): Promise<T> {
  const server = await createServer({ root: rel(".."), configFile: false, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] }, plugins: [(await import("@vitejs/plugin-react")).default()] });
  try { return run((await server.ssrLoadModule(file)) as Record<string, unknown>); } finally { await server.close(); }
}

test("dash: the same time always gives the same numbers, and they stay plausible for the whole story", () => {
  assert.deepEqual(storyAt(4200), storyAt(4200));
  for (let ms = 0; ms < CYCLE_MS; ms += VALUE_MS) {
    const v = dashAt(ms);
    for (const n of Object.values(v)) assert.ok(Number.isFinite(n));
    assert.ok(v.rpm >= 650 && v.rpm < 2600, `rpm ${v.rpm}`);
    assert.ok(v.volts > 13.4 && v.volts < 14.6, `volts ${v.volts}`);
    assert.ok(v.coolant > 60 && v.coolant < 95 && v.oil > 50 && v.oil < 100);
  }
  assert.ok(new Set(Array.from({ length: 20 }, (_, i) => Math.round(dashAt(i * VALUE_MS).rpm))).size > 10, "the speed wobbles");
  assert.ok(VALUE_MS <= 250, "values change several times a second");
});

test("story: logging, fault, repair by hand, clearing, confirmed, logging again, in that order", () => {
  assert.deepEqual(PHASES.map((p) => p.phase), ["logging", "fault", "repair", "clearing", "cleared", "resumed"]);
  for (const p of PHASES) assert.equal(phaseAt(p.at), p.phase);
  const at = (phase: string) => storyAt(PHASES.find((p) => p.phase === phase)!.at + 100);
  assert.equal(storyAt(0).phase, "logging", "a page load starts at the beginning");
  assert.equal(storyAt(0).seconds, 0);
  assert.equal(storyAt(0).stored, false);
  assert.equal(at("fault").stored, true);
  assert.equal(at("fault").values.cabin, -40, "the tile reacts");
  assert.equal(TILES.find((t) => t.key === "cabin")!.tone(-40), "alert");
  assert.equal(at("repair").stored, true, "putting the plug back does not erase the code");
  assert.ok(at("repair").values.cabin > 0, "the cause is put right before clearing");
  assert.match(at("clearing").title, /OpenDiag Pro, the Mac app/);
  assert.match(at("clearing").note, /web app only reads/);
  assert.equal(at("clearing").stored, true);
  assert.equal(at("cleared").stored, false);
  assert.match(at("cleared").title, /Confirmed cleared/);
  assert.match(at("cleared").note, /still there would come back/);
  assert.match(at("resumed").note, /Logging again/);
  for (let ms = 0; ms < CYCLE_MS; ms += 100) assert.doesNotMatch(`${storyAt(ms).title} ${storyAt(ms).note}`, /\bhid(e|den)\b|fixe[sd]|\bsafe/i);
});

test("dash: the eight tiles, their formats and status colours", () => {
  assert.deepEqual(TILES.map((t) => t.label), ["Battery", "Engine speed", "Coolant temp", "Cabin temp", "Boost", "Fuel trim", "Intake air", "Oil temp"]);
  assert.equal(formatTile({ digits: 1 }, -0.04), "0.0");
  assert.equal(formatTile({ digits: 1 }, -0.8), "-0.8");
  assert.equal(TILES[0]!.tone(12.2), "warn");
  assert.equal(TILES[0]!.tone(11.5), "alert");
  assert.equal(clockText(125), "02:05");
});

test("dash: the log grows inside its box, marks the fault and the clear, and the test result is worked out", () => {
  for (const spec of TRACES) {
    let last = 0;
    for (const ms of [0, 3000, 9000, CYCLE_MS - 1]) {
      const d = tracePathAt(spec, ms);
      assert.doesNotMatch(d, /NaN|Infinity/);
      const pts = [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
      assert.ok(pts.length >= last);
      last = pts.length;
      assert.ok(pts.every(([x, y]) => x >= 0 && x <= DASH_W && y >= 0 && y <= DASH_H), "inside the box");
    }
    assert.ok(last > 80, "the log has grown");
  }
  assert.deepEqual(marksAt(0), []);
  assert.deepEqual(marksAt(STILL_MS).map((m) => m.key), ["fault", "cleared"]);
  assert.equal(testPassed(STILL_MS), true);
});

test("dash: the clock runs on fake timers, pauses without losing time and resumes", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  const advance = (ms: number) => { for (let t = 0; t < ms; t += FRAME_MS) mock.timers.tick(FRAME_MS); };
  try {
    const seen: number[] = [];
    const clock = createDashClock((ms) => seen.push(ms));
    clock.start();
    advance(1000);
    assert.equal(seen.at(-1), 1000);
    clock.stop();
    const count = seen.length;
    advance(30000);
    assert.equal(seen.length, count, "nothing runs while paused");
    clock.start();
    clock.start(); // a second start does not make a second loop
    advance(500);
    assert.equal(seen.at(-1), 1500, "time spent paused does not count");
    clock.stop();
  } finally { mock.timers.reset(); }
});

test("hero: renders the dashboard with its label, caption and a fixed first picture", async () => {
  const html = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  const hero = html.slice(html.indexOf('class="home-hero"'), html.indexOf('id="look"'));
  assert.ok(hero.includes("hd-edge") && hero.includes("class=\"hd\""));
  for (const must of ["Sample data, practice mode", "Product demo · sample data", "Practice mode", "Recording", "00:00", "Battery above 12.0 V: Passed", ">Pause<", "2017 BMW F30", ...TILES.map((t) => t.label)]) assert.ok(hero.includes(must), must);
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
  assert.ok(look.includes("Log profile") && look.includes("Limit to test"));
  assert.doesNotMatch(look, /mf-chart|mf-trace/, "no second copy of the trace");
  assert.doesNotMatch(look, /Engine speed<\/span><span class="mf-num"/);
});

test("dash css: tokens only, fixed shape, no loops, nothing animated, honest and scoped", () => {
  const css = read("../src/dash.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "no hex colours");
  assert.doesNotMatch(css, /\blinear\b/);
  assert.doesNotMatch(css, /@keyframes|animation|transition/, "the picture is redrawn by the clock, never by a CSS loop");
  assert.match(css, /\.hd \{[^}]*aspect-ratio: 16 \/ 11;/, "a fixed shape, so the first paint does not shift");
  assert.match(css, /\.hd \{[^}]*container-type: inline-size;/);
  assert.match(css, /@media \(min-width: 1024px\) \{[^}]*\.hd-edge \{ margin-right: calc\(\(100cqw - 100vw\) \/ 2\); \}/, "beside the text from 1024, to the page edge");
  assert.match(css, /\.hd \{[^}]*overflow: hidden;/);
  const site = read("../src/site.css");
  assert.match(site, /\.home-hero \{[^}]*overflow: hidden;/, "the hero clips, so the cropped picture never makes the page scroll sideways");
  assert.doesNotMatch(read("../src/components/HeroDash.tsx"), /style=\{|\.style\./);
  assert.match(read("../src/components/HeroDash.tsx"), /useReducedMotion[\s\S]*useVisible[\s\S]*useInView[\s\S]*shouldRunLoop/, "stops when reduced, hidden or off screen");
});
