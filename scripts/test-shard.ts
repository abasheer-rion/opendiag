/**
 * Runs one slice of the whole test suite: `node scripts/test-shard.ts 2/3` runs the second of three slices.
 * The files are the same ones `pnpm test` finds (packages/<name>/test/*.test.ts), sorted, and slice K takes every N-th file from K-1.
 * Every file lands in exactly one slice, so the slices together are `pnpm test`. A new file is picked up by the list, not by a name here.
 * The slice count is written in the CI contract, one job per slice, so dropping a slice is a gate failure, not a silent gap.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** "K/N" with 1 <= K <= N <= 16, or undefined when the text is not that. */
export function parseShard(text: string | undefined): { k: number; n: number } | undefined {
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(text ?? "");
  if (!m) return undefined;
  const k = Number(m[1]);
  const n = Number(m[2]);
  return k >= 1 && k <= n && n <= 16 ? { k, n } : undefined;
}

/** Every test file the full run (`pnpm test`) finds, as paths from the repository root, sorted. */
export function allTestFiles(root: string): string[] {
  const out: string[] = [];
  for (const pkg of readdirSync(resolve(root, "packages"), { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    let names: string[] = [];
    try {
      names = readdirSync(resolve(root, "packages", pkg.name, "test"));
    } catch {
      continue;
    }
    for (const n of names) if (n.endsWith(".test.ts")) out.push(`packages/${pkg.name}/test/${n}`);
  }
  return out.sort();
}

/** Slice K of N: every N-th file from K-1. Slices are disjoint and together are the whole list. */
export function sliceOf<T>(sorted: readonly T[], k: number, n: number): T[] {
  return sorted.filter((_, i) => i % n === k - 1);
}

export function main(argv: string[]): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const s = parseShard(argv[0]);
  if (!s) return console.error("test-shard: needs K/N, for example 2/3"), 1;
  const mine = sliceOf(allTestFiles(root), s.k, s.n);
  // An empty list would make the runner fall back to every file, or run nothing: either way the slice would prove nothing.
  if (mine.length === 0) return console.error(`test-shard: slice ${s.k}/${s.n} has no test files`), 1;
  console.log(`test-shard: slice ${s.k} of ${s.n}: ${mine.length} test file(s)`);
  const r = spawnSync(process.execPath, ["--test", ...mine], { cwd: root, stdio: "inherit" });
  return r.status ?? 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = main(process.argv.slice(2));
