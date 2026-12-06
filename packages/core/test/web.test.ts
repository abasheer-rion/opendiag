import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build, esc, moduleRow } from "../../../scripts/build-web.ts";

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
