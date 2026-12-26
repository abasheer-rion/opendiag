import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { onlyNotes, rustRelated } from "../../../scripts/ci-run.ts";
import { judge } from "../../../scripts/ci-needs.ts";
import { testsFor } from "../../../scripts/check-fast.ts";
import { parseShard, shardNames } from "../../../scripts/safety-golden.ts";
import { allTestFiles, sliceOf } from "../../../scripts/test-shard.ts";
import { allScenarios } from "../../sim/src/check-scenarios.ts";
import { readFileSync } from "node:fs";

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

test("the test slices together are exactly every test file git knows, each in one slice, and a new file is never dropped", () => {
  // The independent list: tracked and new files the full run (packages/*/test/*.test.ts) would find, from git, not from the sharding code.
  const r = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z", "--", "packages"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const expected = r.stdout.split("\0").filter((p) => /^packages\/[^/]+\/test\/[^/]+\.test\.ts$/.test(p)).sort();
  const found = allTestFiles(root);
  assert.ok(expected.length > 50, "the list must not be empty");
  assert.deepEqual(found, expected, "the sharding code lists the same files as git");
  const parts = [1, 2, 3].map((k) => sliceOf(found, k, 3));
  for (const p of parts) assert.ok(p.length > 0, "every slice has files");
  assert.deepEqual(parts.flat().sort(), found, "union is the full set");
  assert.equal(new Set(parts.flat()).size, found.length, "no file is in two slices");
  // A file added later lands in exactly one slice with no list to edit.
  const more = [...found, "packages/core/test/zz-new.test.ts"].sort();
  assert.equal([1, 2, 3].filter((k) => sliceOf(more, k, 3).includes("packages/core/test/zz-new.test.ts")).length, 1);
});

test("the golden slices together own every scenario, the soak and every stored name, once each", () => {
  const golden = JSON.parse(readFileSync(join(root, "docs/safety/golden-wire.json"), "utf8")) as { scenarios: Record<string, unknown>; silent_scenarios?: string[] };
  const all = [...Object.keys(allScenarios), "assistedSoak", ...Object.keys(golden.scenarios), ...(golden.silent_scenarios ?? [])];
  const parts = [1, 2, 3].map((k) => shardNames(all, k, 3));
  for (const p of parts) assert.ok(p.size > 0);
  const union = parts.flatMap((p) => [...p]).sort();
  assert.deepEqual(union, [...new Set(all)].sort());
  for (const name of [...Object.keys(allScenarios), "assistedSoak"]) assert.equal(parts.filter((p) => p.has(name)).length, 1, name);
});

test("a push to main is never cancelled or replaced, and a pull request is replaced only by its own newer push", () => {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  // One shared group would let GitHub drop a waiting run on main when a newer one arrives. A push gets its own group.
  assert.match(ci, /group: ci-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.sha \}\}/);
});

test("the group's last job fails closed on odd input and on names that only look present", () => {
  assert.equal(judge("null", ["a"]).length, 1);
  assert.equal(judge("[]", ["a"]).length, 1);
  assert.equal(judge('"x"', ["a"]).length, 1);
  assert.equal(judge(JSON.stringify({ a: { result: "success" } }), ["constructor"]).length >= 1, true, "an inherited name is not a reported job");
});

// Splits the workflow into jobs by plain text (no YAML library is a direct dependency): a job starts at two-space indent under "jobs:".
function workflowJobs(text: string): Map<string, string[]> {
  const jobs = new Map<string, string[]>();
  let inJobs = false;
  let current: string[] | undefined;
  for (const line of text.split("\n")) {
    if (/^jobs:\s*$/.test(line)) { inJobs = true; continue; }
    if (!inJobs) continue;
    const m = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) { current = []; jobs.set(m[1]!, current); continue; }
    if (/^\S/.test(line)) { inJobs = false; current = undefined; continue; }
    current?.push(line);
  }
  return jobs;
}

// A bare runner has no repository, no pnpm and a node too old for .ts files. Each job must set that up before its first step that needs it.
function jobProblems(text: string): string[] {
  const bad: string[] = [];
  for (const [name, lines] of workflowJobs(text)) {
    const body = lines.filter((l) => !/^\s*#/.test(l));
    const idx = (re: RegExp) => body.findIndex((l) => re.test(l));
    const checkout = idx(/uses:\s*actions\/checkout@[0-9a-f]{40}\b/);
    const firstRun = idx(/^\s*(- )?run:/);
    if (firstRun !== -1 && (checkout === -1 || checkout > firstRun)) bad.push(`${name}: runs a step before (or without) a checkout`);
    const node = idx(/uses:\s*actions\/setup-node@[0-9a-f]{40}\b/);
    const needsNode = idx(/run:.*(\.ts\b|pnpm)/);
    if (needsNode !== -1 && (node === -1 || node > needsNode)) bad.push(`${name}: runs TypeScript or pnpm before setup-node`);
    const corepack = idx(/run:\s*corepack enable/);
    if (idx(/cache:\s*pnpm/) !== -1 && (corepack === -1 || corepack > node)) bad.push(`${name}: pnpm cache without corepack enable before setup-node`);
  }
  return bad;
}

test("every CI job checks out the repository before it runs anything, and has node before it runs a script", () => {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  assert.ok(workflowJobs(ci).size >= 15, "the parser found the jobs");
  assert.deepEqual(jobProblems(ci), []);
  // It can fail: drop the checkout from "checks" (the broken version) and from an aggregate.
  const noChecks = ci.replace(/^      - uses: actions\/checkout@[0-9a-f]{40} # v4\n(?=      - name: Required files exist)/m, "");
  assert.notEqual(noChecks, ci);
  assert.deepEqual(jobProblems(noChecks), ["checks: runs a step before (or without) a checkout"]);
  const noNode = ci.replace(/      # The runner's own node[^\n]*\n      - uses: actions\/setup-node[^\n]*\n        with:\n          node-version: 24\n(?=      - name: Every job above passed)/, "");
  assert.notEqual(noNode, ci);
  assert.deepEqual(jobProblems(noNode), ["test: runs TypeScript or pnpm before setup-node"]);
});

test("the Rust job's skip: only a change with no Rust, ceiling or recorder file skips, and an empty list, an odd path or any related file runs", () => {
  assert.equal(rustRelated([]), true, "an empty or unreadable list must run");
  assert.equal(rustRelated(["README.md", "packages/site/index.html"]), false);
  for (const hit of ["packages/core-rs/core/src/lib.rs", "packages/core-rs/deny.toml", "packages/core/src/pro/ceiling.ts", "packages/core/test/ceiling.test.ts", "scripts/rs-record.ts", "scripts/rust-ci.sh", "scripts/ci-run.ts", ".github/workflows/ci.yml", "docs/safety/ci-contract.json"]) {
    assert.equal(rustRelated(["README.md", hit]), true, `${hit} must run the Rust job`);
  }
  for (const odd of ["packages/site/../core-rs/core/src/lib.rs", "./README.md", "a//b", ""]) assert.equal(rustRelated([odd]), true, `an odd path (${odd}) must run`);
  // The Rust skip never skips more than the notes skip would: both are decided in this one file, and a notes-only change has no related file.
  assert.equal(rustRelated(["docs/ops/ci-speed.md"]), false);
});

test("the Rust job is in the CI file and the contract, waits for checks, is part of the required test check, and runs every stage through the wrapper", () => {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const contract = JSON.parse(readFileSync(join(root, "docs/safety/ci-contract.json"), "utf8")) as { workflows: Record<string, { jobs: { name: string; needs?: string[]; run: string[]; aggregate?: boolean }[] }> };
  const jobs = contract.workflows["ci.yml"]!.jobs;
  const rust = jobs.find((j) => j.name === "rust");
  assert.ok(rust, "the contract lists the rust job");
  assert.deepEqual(rust.needs, ["checks"]);
  const stages = ["setup", "fmt", "clippy", "test", "differential", "deny", "audit"];
  assert.deepEqual(rust.run.slice(2), stages.map((s) => `node scripts/ci-run.ts --only-if-rust bash scripts/rust-ci.sh ${s}`));
  assert.ok(workflowJobs(ci).has("rust"), "the workflow has the rust job");
  const test = jobs.find((j) => j.name === "test");
  assert.ok(test?.aggregate && test.needs?.includes("rust"), "a failed or skipped Rust job fails the required test check");
  assert.match(test.run[0]!, /\brust$/);
  // The script the steps call knows every stage the workflow names.
  const script = readFileSync(join(root, "scripts/rust-ci.sh"), "utf8");
  for (const s of stages) assert.match(script, new RegExp(`^  ${s}\\)`, "m"), s);
  // Toolchain: pinned and checked. No unpinned rustup, no "curl | sh".
  const install = readFileSync(join(root, "scripts/rust-tools-install.sh"), "utf8");
  assert.match(install, /RUSTUP_SHA256_x86_64_unknown_linux_gnu="[0-9a-f]{64}"/);
  assert.doesNotMatch(install + script, /\|\s*(?:ba)?sh\b/);
});
