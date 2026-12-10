import { test } from "node:test";
import assert from "node:assert/strict";
import { reportText } from "../src/data/core.ts";
import { collectReport, fileHref } from "../src/data/report.ts";
import { SimSession } from "../src/data/session.ts";

test("app report: faults of the pretend car, readiness, and no VIN", async () => {
  const s = new SimSession({ clock: () => 1_000_000 });
  const mods = await s.scan();
  const r = await collectReport(s, mods, new Date("2026-12-10T00:00:00Z"));
  const text = reportText(r);
  assert.equal(r.modules.length, 15);
  assert.match(text, /P0301 \(stored\): Cylinder 1 is misfiring/);
  assert.match(text, /P0171 \(pending\)/);
  assert.match(text, /Warning lamp: on/);
  assert.match(text, /0x00 to 0x7F/);
  assert.doesNotMatch(text, new RegExp(await s.readVin()));
});

test("app report: a lost link fails the report instead of leaving faults out quietly", async () => {
  const s = new SimSession();
  const mods = await s.scan();
  s.faults = async () => {
    throw new Error("ENET connection closed");
  };
  await assert.rejects(collectReport(s, mods), /connection closed/);
});

test("app: chosen gauges are the only ones read", async () => {
  const rows = await new SimSession({ clock: () => 1_000_000 }).live([0x0d, 0x42]);
  assert.deepEqual(rows.map((r) => r.pid), [0x0d, 0x42]);
  assert.ok(rows.every((r) => typeof r.number === "number" && /^\d/.test(r.value)));
});

test("app: a saved file is a data link, so nothing leaves the computer", () => {
  assert.equal(fileHref("text/csv", "a,b\n"), "data:text/csv;charset=utf-8,a%2Cb%0A");
});
