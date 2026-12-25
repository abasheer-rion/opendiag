import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { onlyNotes } from "../../../scripts/ci-run.ts";
import { judge } from "../../../scripts/ci-needs.ts";
import { testsFor } from "../../../scripts/check-fast.ts";
import { parseShard, shardNames } from "../../../scripts/safety-golden.ts";

// Tests of the faster-CI helpers. The point of each: speeding CI up must never let a failure or a skipped job pass.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("the notes-only skip: only plain notes folders skip, and anything else, or nothing, runs", () => {
  assert.equal(onlyNotes(["docs/ops/ci-speed.md", "docs/plan/x.md"]), true);
  assert.equal(onlyNotes([]), false, "an empty or unreadable list must not skip");
  for (const bad of ["docs/safety/critical-paths.json", "docs/tested.md", "CHANGELOG.md", "docs/design/pro-checks.md", "scripts/ci-run.ts", ".github/workflows/ci.yml", "packages/core/src/a.ts", "README.md", "docs/ops/../safety/x.json", "xdocs/ops/a.md"]) {
    assert.equal(onlyNotes(["docs/ops/a.md", bad]), false, `${bad} must not be skippable`);
  }
});

test("the group's last job fails on a failed, skipped, cancelled, missing or unexpected job", () => {
  const ok = JSON.stringify({ a: { result: "success" }, b: { result: "success" } });
  assert.deepEqual(judge(ok, ["a", "b"]), []);
  for (const result of ["failure", "skipped", "cancelled"]) assert.equal(judge(JSON.stringify({ a: { result }, b: { result: "success" } }), ["a", "b"]).length, 1, result);
  assert.equal(judge(ok, ["a", "b", "c"]).length, 1, "a job named on the command line that did not report");
  assert.equal(judge(ok, ["a"]).length, 1, "a job that reported but is not named");
  assert.equal(judge(undefined, ["a"]).length, 1);
  assert.equal(judge("{", ["a"]).length, 1);
  assert.equal(judge(ok, []).length, 1, "naming no job proves nothing");
});

test("slices of the golden wire scenarios are disjoint, cover everything, and keep a removed scenario owned", () => {
  const names = ["b", "a", "d", "c", "e", "a"];
  const parts = [1, 2, 3].map((k) => shardNames(names, k, 3));
  const all = parts.flatMap((p) => [...p]).sort();
  assert.deepEqual(all, ["a", "b", "c", "d", "e"], "every name in exactly one slice");
  assert.equal(parseShard("2/3")?.k, 2);
  for (const bad of ["0/3", "4/3", "1/17", "x", "1/", undefined, "1/3/4"]) assert.equal(parseShard(bad), undefined, String(bad));
});

test("the mutation and trace slices together are exactly the full list", () => {
  const list = (script: string, extra: string[]): string[] => {
    const r = spawnSync(process.execPath, [join(root, "scripts", script), ...extra], { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split("\n").filter((l) => /^(?:quick|full)\s+M-\d+/.test(l)).map((l) => l.split(/\s+/)[1] as string);
  };
  const whole = list("safety-mutate.ts", ["--quick", "--list"]).sort();
  const a = list("safety-mutate.ts", ["--quick", "--list", "--shard", "1/2"]);
  const b = list("safety-mutate.ts", ["--quick", "--list", "--shard", "2/2"]);
  assert.ok(whole.length > 10);
  assert.equal(a.filter((x) => b.includes(x)).length, 0, "slices overlap");
  assert.deepEqual([...a, ...b].sort(), whole);
  const bad = spawnSync(process.execPath, [join(root, "scripts", "safety-mutate.ts"), "--quick", "--list", "--shard", "3/2"], { cwd: root, encoding: "utf8" });
  assert.notEqual(bad.status, 0, "a slice number past the count must fail, not run nothing");
});

test("check:fast runs more, never less, when it is unsure which tests are affected", () => {
  const has = (p: string): boolean => p.startsWith("packages/lab/test") || p.startsWith("packages/sim/test");
  assert.deepEqual(testsFor(["docs/ops/a.md"], has), []);
  assert.deepEqual(testsFor(["packages/lab/src/a.ts", "packages/lab/test/b.test.ts"], has), ["packages/lab/test/*.test.ts"]);
  assert.equal(testsFor(["packages/core/src/a.ts"], has), "all");
  assert.equal(testsFor(["scripts/safety/lib.ts"], has), "all");
  assert.equal(testsFor(["packages/ui/src/a.tsx"], has), "all", "a package with no test folder runs everything");
  assert.equal(testsFor(["docs/safety/mutants.json", "packages/lab/src/a.ts"], has), "all");
});
