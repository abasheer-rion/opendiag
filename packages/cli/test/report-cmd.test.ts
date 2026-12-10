import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const main = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main.ts");
const run = (...a: string[]) => execFileSync(process.execPath, [main, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

test("report: scans the pretend car and hides the VIN unless asked", () => {
  const text = run("report", "--adapter", "sim:car");
  assert.match(text, /SIMULATOR/);
  assert.match(text, /P0301 \(stored\)/);
  assert.match(text, /READINESS CHECKS\n {2}Warning lamp/);
  assert.match(text, /VIN: hidden/);
  assert.doesNotMatch(text, /WBA000/);
  assert.match(run("report", "--adapter", "sim:car", "--include-vin"), /VIN: WBA000/);
});

test("report and live: --out writes a private new file and never overwrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "opendiag-report-"));
  const page = join(dir, "r.html");
  run("report", "--adapter", "sim:car", "--out", page);
  assert.match(readFileSync(page, "utf8"), /^<!doctype html>/);
  assert.equal(statSync(page).mode & 0o777, 0o600);
  const csv = join(dir, "l.csv");
  run("live", "--count", "2", "--out", csv);
  const lines = readFileSync(csv, "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0] ?? "", /^time_utc,seconds,Engine speed \(rpm\)/);
  const again = spawnSync(process.execPath, [main, "live", "--out", csv], { encoding: "utf8" });
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /already exists/);
});
