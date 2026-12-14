import { test } from "node:test";
import assert from "node:assert/strict";
import { downsample, extent, linePath, nearestIndex, niceTicks, rangeSeconds, scale, sliceWindow, type Pt } from "../src/chart-math.ts";
import { filterPalette, flattenNav, isActive, navPath, paletteScore, type NavGroup, type PaletteItem } from "../src/nav.ts";
import { originFor, place } from "../src/placement.ts";
import { parseChoice } from "../src/theme.ts";

test("niceTicks covers the range with round steps", () => {
  assert.deepEqual(niceTicks(0, 100, 5), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceTicks(5, 5), [5]);
  assert.deepEqual(niceTicks(Number.NaN, 1), []);
});

test("extent pads, and a flat line gets a band", () => {
  assert.deepEqual(extent([10, 10]), [9, 11]);
  const [lo, hi] = extent([0, 100], 0.1);
  assert.ok(lo < 0 && hi > 100);
  assert.deepEqual(extent([]), [0, 1]);
});

test("scale and linePath: gaps start a new segment", () => {
  const x = scale(0, 10, 0, 100);
  assert.equal(x(5), 50);
  const d = linePath([[0, 1], [1, 2], [2, Number.NaN], [3, 4]], (t) => t, (v) => v);
  assert.equal(d, "M0.0 1.0L1.0 2.0M3.0 4.0");
});

test("sliceWindow keeps the last N seconds; All keeps everything", () => {
  const pts: Pt[] = Array.from({ length: 100 }, (_, i) => [i, i]);
  assert.equal(sliceWindow(pts, 30)[0]![0], 69);
  assert.equal(sliceWindow(pts, rangeSeconds("All")).length, 100);
  assert.deepEqual(sliceWindow([], 30), []);
});

test("nearestIndex finds the closest point", () => {
  const pts: Pt[] = [[0, 0], [10, 0], [20, 0]];
  assert.equal(nearestIndex(pts, 4), 0);
  assert.equal(nearestIndex(pts, 6), 1);
  assert.equal(nearestIndex(pts, 99), 2);
  assert.equal(nearestIndex([], 1), -1);
});

test("downsample keeps spikes and the cap", () => {
  const pts: Pt[] = Array.from({ length: 1000 }, (_, i) => [i, i === 500 ? 999 : 1]);
  const out = downsample(pts, 100);
  assert.ok(out.length <= 100);
  assert.ok(out.some((p) => p[1] === 999));
});

const nav: NavGroup[] = [
  { id: "main", items: [{ id: "home", label: "Home" }, { id: "backups", label: "Backups", children: [{ id: "compare", label: "Compare" }] }] },
  { id: "conn", label: "Connection", items: [{ id: "doctor", label: "Doctor" }] },
];

test("nav tree: path, active parents, flatten", () => {
  assert.deepEqual(navPath(nav, "compare"), ["backups", "compare"]);
  assert.deepEqual(navPath(nav, "nope"), []);
  assert.ok(isActive(nav, "backups", "compare"));
  assert.ok(!isActive(nav, "home", "compare"));
  assert.deepEqual(flattenNav(nav).map((x) => x.node.id), ["home", "backups", "compare", "doctor"]);
  assert.deepEqual(flattenNav(nav).find((x) => x.node.id === "compare")!.trail, ["Backups"]);
});

test("command palette search ranks starts-with first and drops non-matches", () => {
  const run = () => undefined;
  const items: PaletteItem[] = [
    { id: "1", title: "Live data", kind: "Screen", run },
    { id: "2", title: "Delivery report", kind: "Screen", run },
    { id: "3", title: "Faults", kind: "Screen", sub: "stored codes", run },
  ];
  assert.deepEqual(filterPalette(items, "li").map((i) => i.id), ["1", "2"]); // starts-with ranks above contains
  assert.deepEqual(filterPalette(items, "report").map((i) => i.id), ["2"]);
  assert.deepEqual(filterPalette(items, "stored").map((i) => i.id), ["3"]);
  assert.equal(filterPalette(items, "").length, 3);
  assert.equal(paletteScore(items[0]!, "zzz"), 0);
});

test("place: flips when there is no room and stays inside the viewport; origin sits at the trigger", () => {
  const vp = { width: 400, height: 300 };
  const down = place({ left: 100, top: 20, width: 80, height: 32 }, { width: 120, height: 80 }, vp, "bottom-start");
  assert.equal(down.side, "bottom");
  assert.equal(down.origin, "left top");
  const flipped = place({ left: 100, top: 260, width: 80, height: 32 }, { width: 120, height: 80 }, vp, "bottom-start");
  assert.equal(flipped.side, "top");
  assert.equal(flipped.origin, "left bottom");
  const edge = place({ left: 380, top: 100, width: 20, height: 20 }, { width: 120, height: 40 }, vp, "bottom-end");
  assert.ok(edge.x >= 8 && edge.x + 120 <= 400 - 8);
  assert.equal(originFor("bottom", "end"), "right top");
  assert.equal(originFor("top", "center"), "center bottom");
});

test("theme: dark unless light is asked for", () => {
  assert.equal(parseChoice(undefined), "system");
  assert.equal(parseChoice("sepia"), "system");
  assert.equal(parseChoice("light"), "light");
});
