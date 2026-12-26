/**
 * Trace run. The gate reads test files as text; this runs them. For every requirement that cites a test, and for every test that
 * carries a requirement tag, the test must actually appear in the runner's output as passed: not skipped, not a to-do, not missing.
 * That closes the gap between "the title is in the file" and "the test ran and passed" (a test behind a condition, in a file that
 * exits early, or defined but never registered, is in the file and never runs).
 *
 *   node scripts/safety-trace.ts [--jobs N] [--shard K/N]
 *
 * --shard K/N runs the K-th of N disjoint slices of the sorted file list, so CI can run the slices on separate machines.
 *
 * Fails closed: a file that cannot be run, output that cannot be read, or a cited test that is not seen passing is a failure.
 */
import { spawn } from "node:child_process";
import { cpus } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRegisters } from "./safety/checks.ts";
import { callsOf, taggedTestFiles } from "./safety/hardening.ts";
import { realCtx, tagsOf } from "./safety/lib.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface TapResult {
  title: string;
  ok: boolean;
  directive?: "SKIP" | "TODO";
}

/** Reads the result lines of a TAP stream. Nested tests are included. */
export function parseTap(out: string): TapResult[] {
  const results: TapResult[] = [];
  for (const line of out.split("\n")) {
    const m = /^\s*(not ok|ok) \d+ - (.*?)(?:\s+# (SKIP|TODO)\b.*)?\s*$/.exec(line);
    if (m) results.push({ title: m[2] as string, ok: m[1] === "ok", ...(m[3] ? { directive: m[3] as "SKIP" | "TODO" } : {}) });
  }
  return results;
}

/** What is wrong with the trace of one file: each wanted title must have a passing, not skipped, result. */
export function judgeTrace(file: string, wanted: readonly string[], results: readonly TapResult[], exitCode: number | null): string[] {
  const problems: string[] = [];
  if (exitCode !== 0) problems.push(`${file}: the test run failed (exit ${exitCode}): ${results.filter((r) => !r.ok).map((r) => r.title).slice(0, 3).join("; ") || "no failed test named"}`);
  for (const w of wanted) {
    const hits = results.filter((r) => r.title.includes(w));
    if (hits.length === 0) problems.push(`${file}: no test named "${w}" appeared in the run: it is in the file but never ran`);
    else if (hits.some((h) => h.directive)) problems.push(`${file}: "${w}" ran as ${hits.find((h) => h.directive)?.directive}, not as a pass`);
    else if (!hits.some((h) => h.ok)) problems.push(`${file}: "${w}" ran and did not pass`);
  }
  return problems;
}

function run(file: string): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_NO_WARNINGS: "1" };
    delete env.NODE_TEST_CONTEXT;
    const p = spawn(process.execPath, ["--test", "--test-reporter=tap", file], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString()));
    p.stderr.on("data", (d: Buffer) => (out += d.toString()));
    const t = setTimeout(() => p.kill("SIGKILL"), 15 * 60_000);
    p.on("close", (code) => {
      clearTimeout(t);
      done({ code, out });
    });
  });
}

export async function main(argv: string[]): Promise<number> {
  const ctx = realCtx(root, process.env, {});
  const reg = loadRegisters(ctx, []);
  if (!reg) return console.error("safety trace: the registers do not load"), 1;
  const wanted = new Map<string, Set<string>>();
  const want = (file: string, title: string): void => void (wanted.get(file) ?? wanted.set(file, new Set()).get(file)!).add(title);
  for (const r of reg.reqs) for (const cite of r.tests) {
    const [file, title] = cite.split("::");
    if (file && title) want(file, title);
  }
  for (const file of taggedTestFiles(ctx)) for (const c of callsOf(ctx, file)) if (tagsOf(c.title).length > 0 && !c.title.includes("${")) want(file, c.title);
  const jobsAt = argv.indexOf("--jobs");
  const jobs = Math.max(1, Number(jobsAt >= 0 ? argv[jobsAt + 1] : Math.min(4, cpus().length)) || 1);
  let files = [...wanted.keys()].sort();
  const sAt = argv.indexOf("--shard");
  if (sAt >= 0) {
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(argv[sAt + 1] ?? "");
    const k = Number(m?.[1]);
    const n = Number(m?.[2]);
    if (!m || k < 1 || k > n || n > 16) return console.error("safety trace: --shard needs K/N, for example 1/2"), 1;
    files = files.filter((_, i) => i % n === k - 1);
    if (files.length === 0) return console.error("safety trace: this slice has no files: a run with nothing in it proves nothing"), 1;
  }
  console.log(`safety trace: running ${files.length} test file(s), ${[...wanted.values()].reduce((n, s) => n + s.size, 0)} named test(s), ${jobs} at a time`);
  const problems: string[] = [];
  let next = 0;
  let passed = 0;
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      for (;;) {
        const i = next++;
        const file = files[i];
        if (!file) return;
        if (!ctx.exists(file)) {
          problems.push(`${file}: does not exist`);
          continue;
        }
        const { code, out } = await run(file);
        const results = parseTap(out);
        const titles = [...(wanted.get(file) as Set<string>)];
        if (results.length === 0) problems.push(`${file}: the run printed no test results, so nothing is proven`);
        const p = judgeTrace(file, titles, results, code);
        problems.push(...p);
        if (p.length === 0) passed += titles.length;
      }
    }),
  );
  for (const p of problems.sort()) console.log(`FAIL: ${p}`);
  console.log(problems.length === 0 ? `safety trace: PASS, ${passed} cited or tagged test(s) ran and passed` : `safety trace: FAIL, ${problems.length} problem(s)`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
