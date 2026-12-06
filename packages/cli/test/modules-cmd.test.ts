import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { modulesReport } from "../src/modules-cmd.ts";

const main = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main.ts");

test("modules lookup shows name, safety class and sources", () => {
  const r = modulesReport("f", "0x29");
  assert.equal(r.ok, true);
  assert.match(r.text, /0x29 {2}DSC .*safety-critical/);
  assert.match(r.text, /source: https:\/\//);
  assert.match(r.text, /not verified on a car/);
});

test("modules says unknown with the raw address", () => {
  const r = modulesReport("F", "0x72");
  assert.equal(r.ok, true);
  assert.equal(r.text, "unknown module at 0x72 on F series: no sourced name for this address.");
});

test("modules refuses a family or address it does not understand", () => {
  assert.equal(modulesReport("R").ok, false);
  for (const bad of ["", "0x100", "999", "dsc", "-1"]) assert.equal(modulesReport(undefined, bad).ok, false, bad);
});

test("modules runs offline from the command line", () => {
  // The adapter points nowhere: the command must never try to open it.
  const out = execFileSync(process.execPath, [main, "modules", "--family", "G", "--address", "0x12", "--adapter", "enet:192.0.2.1"], { encoding: "utf8", timeout: 20000 });
  assert.match(out, /0x12 {2}DME/);
  const list = execFileSync(process.execPath, [main, "modules", "--family", "E"], { encoding: "utf8" });
  assert.match(list, /0x40 {2}CAS/);
  assert.doesNotMatch(list, /BDC/);
  assert.equal(spawnSync(process.execPath, [main, "modules", "--family", "Z"]).status, 1);
  assert.equal(spawnSync(process.execPath, [main, "modules", "--address"]).status, 1);
});
