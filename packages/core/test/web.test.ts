import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build, esc, moduleRow, testedRow, testedRows } from "../../../scripts/build-web.ts";

test("web/index.html is up to date with the data", () => {
  const onDisk = readFileSync(new URL("../../../web/index.html", import.meta.url), "utf8");
  assert.equal(onDisk, build());
});

test("web page has no unfilled placeholders", () => {
  assert.doesNotMatch(build(), /__[A-Z_]+__/);
});

test("esc escapes html", () => {
  assert.equal(esc(`<a href="x">&`), "&lt;a href=&quot;x&quot;&gt;&amp;");
});

test("safety-critical modules are flagged", () => {
  const row = moduleRow({ address: "0x01", short: "MRS", function: "f", families: ["E"], safety: "safety-critical", confidence: "low" });
  assert.match(row, /class="bad"/);
});

test("the web page shows every row of docs/tested.md, and nothing is claimed on real hardware", () => {
  const rows = testedRows(readFileSync(new URL("../../../docs/tested.md", import.meta.url), "utf8"));
  const page = readFileSync(new URL("../../../web/index.html", import.meta.url), "utf8");
  assert.ok(rows.length >= 15);
  for (const r of rows) {
    assert.equal(r.length, 5, r[0]);
    assert.ok(page.includes(testedRow(r)), `${r[0]} is out of date: run node scripts/build-web.ts`);
    // change this only together with a real test report
    assert.deepEqual(r.slice(3), ["no", "no"], r[0]);
  }
});
