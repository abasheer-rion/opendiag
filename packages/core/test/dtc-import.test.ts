import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lintMakerNotes, loadDtcEntries, loadMakerNotes, makerNotes } from "../src/index.ts";
import type { MakerNote } from "../src/index.ts";

const file = (name: string) => JSON.parse(readFileSync(new URL(`../data/dtc/${name}.json`, import.meta.url), "utf8")) as { code: string; source: string }[];

test("imported lines never replace our own, and every one says where it came from", () => {
  const ours = new Set(["body", "chassis", "network", "powertrain"].flatMap(file).map((e) => e.code));
  const imported = file("imported");
  assert.ok(imported.length > 7000);
  for (const e of imported) {
    assert.equal(e.source, "caruspex", e.code);
    assert.ok(!ours.has(e.code), `${e.code} would override our own line`);
  }
  assert.equal(new Set(loadDtcEntries().map((e) => e.code)).size, loadDtcEntries().length);
});

test("a maker's meaning is only given for its own make and module", () => {
  assert.equal(makerNotes("101F01", { make: "bmw", address: 0x12 })[0]?.text, "Intake air mass not plausible");
  assert.deepEqual(makerNotes("101F01", { make: "bmw", address: 0x40 }), []);
  assert.deepEqual(makerNotes("101F01", { make: "toyota" }), []);
  assert.ok(makerNotes("p1c80").every((n) => n.make === "toyota"));
});

test("maker rows without a reference, or about hiding faults, are rejected", () => {
  const good = loadMakerNotes()[0] as MakerNote;
  assert.deepEqual(lintMakerNotes([good]), []);
  assert.ok(lintMakerNotes([{ ...good, ref: [] }]).length);
  assert.ok(lintMakerNotes([{ ...good, note: "Clear the fault and drive on" }]).length);
});
