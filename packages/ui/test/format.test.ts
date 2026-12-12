import { test } from "node:test";
import assert from "node:assert/strict";
import { MINUS, directionOf, formatClock, formatCompact, formatDelta, formatNumber, formatPercent, formatSignedPercent, formatValue, signOf } from "../src/format.ts";

test("formatNumber: true minus, thin-space grouping, n/a for missing", () => {
  assert.equal(formatNumber(2450), "2 450");
  assert.equal(formatNumber(-12.5, 1), `${MINUS}12.5`);
  assert.equal(formatNumber(null), "n/a");
  assert.equal(formatNumber(undefined), "n/a");
  assert.equal(formatNumber(Number.NaN), "n/a");
  assert.equal(formatNumber(-0.001, 1), "0.0");
});

test("formatValue: unit spacing", () => {
  assert.equal(formatValue(2450, "rpm"), "2 450 rpm");
  assert.equal(formatValue(92.44, "°C", 1), "92.4°C");
  assert.equal(formatValue(55, "%"), "55%");
  assert.equal(formatValue(13.8, "V", 1), "13.8 V");
  assert.equal(formatValue(null, "V"), "n/a");
  assert.equal(formatValue(3), "3");
});

test("sign and arrow rule: up is +, down is the true minus, zero after rounding is flat with no sign", () => {
  assert.deepEqual(formatDelta(3.2, 1, "V"), { dir: "up", sign: "+", text: "+3.2 V" });
  assert.deepEqual(formatDelta(-480, 0, "rpm"), { dir: "down", sign: MINUS, text: `${MINUS}480 rpm` });
  assert.deepEqual(formatDelta(0, 1), { dir: "flat", sign: "", text: "0.0" });
  assert.deepEqual(formatDelta(0.04, 1), { dir: "flat", sign: "", text: "0.0" });
  assert.deepEqual(formatDelta(-0.04, 1), { dir: "flat", sign: "", text: "0.0" });
  assert.deepEqual(formatDelta(0.06, 1), { dir: "up", sign: "+", text: "+0.1" });
  assert.deepEqual(formatDelta(null), { dir: "flat", sign: "", text: "n/a" });
  assert.equal(formatDelta(-2.5, 1, "%").text, `${MINUS}2.5%`);
});

test("directionOf and signOf agree with each other", () => {
  for (const v of [-5, -0.04, 0, 0.04, 0.2, 100]) {
    const d = directionOf(v, 1);
    assert.equal(signOf(v, 1), d === "up" ? "+" : d === "down" ? MINUS : "");
  }
});

test("percent helpers take fractions", () => {
  assert.equal(formatPercent(0.256), "25.6%");
  assert.equal(formatPercent(-0.5, 0), `${MINUS}50%`);
  assert.equal(formatSignedPercent(0.05), "+5.0%");
  assert.equal(formatSignedPercent(-0.05), `${MINUS}5.0%`);
  assert.equal(formatSignedPercent(0.0001), "0.0%");
  assert.equal(formatPercent(null), "n/a");
});

test("compact has no currency and clock reads m:ss", () => {
  assert.equal(formatCompact(1200), "1.2K");
  assert.equal(formatCompact(3_400_000), "3.4M");
  assert.equal(formatCompact(-1500), `${MINUS}1.5K`);
  assert.doesNotMatch(formatCompact(999), /[$€£]/);
  assert.equal(formatClock(75), "1:15");
  assert.equal(formatClock(3725), "1:02:05");
  assert.equal(formatClock(-3), "0:00");
});
