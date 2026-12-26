/**
 * Local quick check while developing: `pnpm check:fast`. NOT a replacement for CI and never a reason to merge.
 * It runs the safety gate, the five type checks (at the same time), and only the tests of the packages your change touches.
 *
 *   node scripts/check-fast.ts [--base REF] [--list]
 *
 * Changed files = committed since REF (default origin/main), plus staged, unstaged and new files.
 * Mapping (when unsure it runs MORE, never less):
 *   packages/<p>/...                 -> the tests in packages/<p>/test/
 *   packages/core/..., scripts/..., docs/safety/..., package.json, tsconfig*.json, anything else -> all tests
 *   only notes (docs/ops, docs/plan, docs/research, docs/guides, docs/img) -> no tests
 * CI still runs the full set, the golden wire check, the mutation check and the trace run.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { onlyNotes } from "./ci-run.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Which test globs to run for a list of changed files. "all" means the whole suite. */
export function testsFor(files: readonly string[], hasDir: (p: string) => boolean = (p) => existsSync(resolve(root, p))): string[] | "all" {
  if (files.length === 0 || onlyNotes(files)) return [];
  const globs = new Set<string>();
  for (const f of files) {
    if (onlyNotes([f])) continue;
    const m = /^packages\/([^/]+)\//.exec(f);
    const pkg = m?.[1];
    if (!pkg || pkg === "core" || !hasDir(`packages/${pkg}/test`)) return "all";
    globs.add(`packages/${pkg}/test/*.test.ts`);
  }
  return [...globs].sort();
}

function git(args: string[]): string[] {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.split("\0").filter(Boolean) : [];
}

function step(name: string, cmd: string, args: string[]): boolean {
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", env: process.env });
  console.log(`${r.status === 0 ? "ok  " : "FAIL"} ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  return r.status === 0;
}

export function main(argv: string[]): number {
  const bi = argv.indexOf("--base");
  const base = bi >= 0 ? (argv[bi + 1] as string) : "origin/main";
  const files = [...new Set([...git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]), ...git(["diff", "--name-only", "--no-renames", "-z", "HEAD"]), ...git(["ls-files", "--others", "--exclude-standard", "-z"])])];
  const tests = testsFor(files);
  console.log(`check:fast: ${files.length} changed file(s) against ${base}; tests: ${tests === "all" ? "all (core, scripts, safety files or unknown paths changed)" : tests.length === 0 ? "none (notes only)" : tests.join(" ")}`);
  if (argv.includes("--list")) return 0;
  let ok = step("safety gate", "pnpm", ["safety"]);
  ok = step("typecheck", "pnpm", ["typecheck"]) && ok;
  if (tests === "all") ok = step("tests (all)", "pnpm", ["test"]) && ok;
  else if (tests.length > 0) ok = step("tests (affected)", process.execPath, ["--test", ...tests]) && ok;
  console.log(ok ? "check:fast: PASS. This is the quick local subset. CI runs the full set." : "check:fast: FAIL");
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = main(process.argv.slice(2));
