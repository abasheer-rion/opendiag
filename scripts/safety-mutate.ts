/**
 * Mutation check for the guards. Each mutant makes one small, wrong change to guard code in a scratch copy of the repository
 * (widen a list, drop a check, flip a comparison, skip the canary, ignore a refusal). The targeted guard tests run against it.
 * A mutant the tests do not notice SURVIVES, and a survivor fails the run: it names a guard with no test that would catch its removal.
 *
 *   node scripts/safety-mutate.ts [--quick] [--only id,id] [--jobs N] [--timeout seconds] [--json file] [--list] [--shard K/N]
 *
 * --quick runs the mutants marked "quick" (a few seconds each, for pull requests). Without it, every mutant runs (nightly).
 * --shard K/N runs the K-th of N disjoint slices of the selected mutants (sorted by id, every N-th from K-1), so CI can run the
 * slices on separate machines. The slices together are exactly the full selection: nothing is skipped, only split.
 * The real working tree is never touched: work happens in a copy under the system temp folder, which is removed at the end.
 *
 * Fails closed: a red baseline, a mutant that no longer applies, a mutant that breaks the build instead of a test, or a mutant
 * run that times out is a failure, never a pass.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, readdirSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "./safety/lib.ts";
import type { Mutant } from "./safety/checks.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export type Outcome = "killed" | "survived" | "invalid" | "timeout";
export interface MutantResult {
  id: string;
  outcome: Outcome;
  /** The first test that failed, for a killed mutant. */
  killedBy?: string;
  ms: number;
  detail?: string;
}
export interface RunResult {
  total: number;
  killed: number;
  survived: number;
  inconclusive: number;
  baselineFailures: string[];
  results: MutantResult[];
  seconds: number;
}

/** Applies one mutant to source text. Returns undefined when the text to change is not there exactly once. */
export function applyMutant(source: string, m: Pick<Mutant, "find" | "replace">): string | undefined {
  if (!m.find) return undefined;
  const parts = source.split(m.find);
  if (parts.length !== 2) return undefined;
  return (parts[0] as string) + m.replace + (parts[1] as string);
}

interface Ran {
  code: number | null;
  out: string;
  timedOut: boolean;
}

function runNode(cwd: string, files: readonly string[], timeoutMs: number): Promise<Ran> {
  return new Promise((done) => {
    // Started from inside a test run (the gate's own tests do this), the child would inherit the parent's test context and report nothing.
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_NO_WARNINGS: "1" };
    delete env.NODE_TEST_CONTEXT;
    const p = spawn(process.execPath, ["--test", "--test-reporter=tap", ...files], { cwd, stdio: ["ignore", "pipe", "pipe"], env });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString()));
    p.stderr.on("data", (d: Buffer) => (out += d.toString()));
    let timedOut = false;
    const t = setTimeout(() => {
      timedOut = true;
      p.kill("SIGKILL");
    }, timeoutMs);
    p.on("close", (code) => {
      clearTimeout(t);
      done({ code, out, timedOut });
    });
  });
}

/** Reads the verdict of a test run on a mutant. A test that failed is a kill. A build or import error is not: that mutant is invalid. */
export function judge(r: Ran): { outcome: Outcome; killedBy?: string; detail?: string } {
  if (r.timedOut) return { outcome: "timeout", detail: "the test run did not finish in time" };
  if (r.code === 0) return { outcome: "survived" };
  const broke = /SyntaxError|ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|Cannot find module|ERR_INVALID_TYPESCRIPT_SYNTAX|ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX/.test(r.out);
  // A real kill names a test: "not ok N - <title>" that is not just a file or a suite wrapper.
  const named = [...r.out.matchAll(/^\s*not ok \d+ - (.+?)\s*$/gm)].map((m) => m[1] as string).filter((n) => !/\.test\.ts$/.test(n) && !/^(?:packages|scripts)\//.test(n));
  if (broke && named.length === 0) return { outcome: "invalid", detail: "the mutant broke the build or an import instead of a test" };
  if (named.length === 0) return { outcome: "invalid", detail: "the run failed, but no test is named as failed" };
  return { outcome: "killed", killedBy: named[0] as string };
}

const SKIP = new Set([".git", "node_modules", "_to_delete", ".claude", "dist", "dist-pro"]);

/** A scratch copy of the repository with node_modules linked, not copied. */
export function makeCopy(root: string, dest: string): void {
  cpSync(root, dest, { recursive: true, filter: (src) => !SKIP.has(src.split("/").pop() as string) });
  const link = (rel: string): void => {
    const from = join(root, rel, "node_modules");
    if (existsSync(from)) symlinkSync(from, join(dest, rel, "node_modules"), "dir");
  };
  link(".");
  if (existsSync(join(root, "packages"))) for (const p of readdirSync(join(root, "packages"))) link(join("packages", p));
}

export interface RunOptions {
  root: string;
  mutants: Mutant[];
  jobs: number;
  timeoutMs: number;
  log?: (s: string) => void;
}

/** Runs the mutants. Never touches `root`. */
export async function runMutants(o: RunOptions): Promise<RunResult> {
  const t0 = Date.now();
  const log = o.log ?? ((): void => undefined);
  const tmp = mkdtempSync(join(tmpdir(), "opendiag-mutate-"));
  const jobs = Math.max(1, Math.min(o.jobs, o.mutants.length || 1));
  const results: MutantResult[] = [];
  const baselineFailures: string[] = [];
  try {
    const dirs: string[] = [];
    for (let i = 0; i < jobs; i++) {
      const d = join(tmp, `w${i}`);
      makeCopy(o.root, d);
      dirs.push(d);
    }
    // Baseline first: the targeted tests must pass with no mutation, or a "kill" proves nothing.
    const sets = new Map<string, string[]>();
    for (const m of o.mutants) sets.set([...m.tests].sort().join(" "), [...m.tests]);
    const queue0 = [...sets.entries()];
    await Promise.all(
      dirs.map(async (d) => {
        for (let next = queue0.shift(); next; next = queue0.shift()) {
          const r = await runNode(d, next[1], o.timeoutMs);
          if (r.code !== 0 || r.timedOut) baselineFailures.push(`${next[1].join(" ")}: ${r.timedOut ? "timed out" : "failed with no mutation"}`);
        }
      }),
    );
    if (baselineFailures.length > 0) {
      return { total: o.mutants.length, killed: 0, survived: 0, inconclusive: 0, baselineFailures, results, seconds: (Date.now() - t0) / 1000 };
    }
    log(`baseline green: ${sets.size} test set(s) in ${jobs} copy/copies`);
    const queue = [...o.mutants];
    await Promise.all(
      dirs.map(async (d) => {
        for (let m = queue.shift(); m; m = queue.shift()) {
          const path = join(d, m.file);
          const original = readFileSync(path, "utf8");
          const before = sha256(original);
          const t1 = Date.now();
          let res: MutantResult;
          const changed = applyMutant(original, m);
          if (changed === undefined) res = { id: m.id, outcome: "invalid", ms: 0, detail: "the text to change is not in the file exactly once" };
          else {
            writeFileSync(path, changed);
            try {
              const ran = await runNode(d, m.tests, o.timeoutMs);
              const j = judge(ran);
              res = { id: m.id, outcome: j.outcome, ms: Date.now() - t1, ...(j.killedBy ? { killedBy: j.killedBy } : {}), ...(j.detail ? { detail: j.detail } : {}) };
            } finally {
              writeFileSync(path, original);
            }
            if (sha256(readFileSync(path, "utf8")) !== before) throw new Error(`could not restore ${m.file} after ${m.id}`);
          }
          results.push(res);
          log(`${res.outcome.toUpperCase().padEnd(8)} ${m.id}${res.killedBy ? `  <- ${res.killedBy.slice(0, 90)}` : ""}${res.detail ? `  (${res.detail})` : ""}`);
        }
      }),
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  results.sort((a, b) => a.id.localeCompare(b.id));
  return {
    total: o.mutants.length,
    killed: results.filter((r) => r.outcome === "killed").length,
    survived: results.filter((r) => r.outcome === "survived").length,
    inconclusive: results.filter((r) => r.outcome === "invalid" || r.outcome === "timeout").length,
    baselineFailures,
    results,
    seconds: (Date.now() - t0) / 1000,
  };
}

export async function main(argv: string[]): Promise<number> {
  const arg = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const file = join(repoRoot, "docs/safety/mutants.json");
  if (!existsSync(file)) return console.error("docs/safety/mutants.json is missing"), 1;
  const doc = JSON.parse(readFileSync(file, "utf8")) as { mutants: Mutant[] };
  let list = doc.mutants;
  const only = arg("--only")?.split(",");
  if (only) list = list.filter((m) => only.includes(m.id));
  else if (argv.includes("--quick")) list = list.filter((m) => m.tier === "quick");
  if (only && list.length !== only.length) return console.error(`unknown mutant id in --only: ${only.filter((i) => !list.some((m) => m.id === i)).join(", ")}`), 1;
  const sAt = argv.indexOf("--shard");
  if (sAt >= 0) {
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(argv[sAt + 1] ?? "");
    const k = Number(m?.[1]);
    const n = Number(m?.[2]);
    if (!m || k < 1 || k > n || n > 16) return console.error("--shard needs K/N, for example 1/2"), 1;
    list = [...list].sort((a, b) => a.id.localeCompare(b.id)).filter((_, i) => i % n === k - 1);
  }
  if (list.length === 0) return console.error("no mutants selected: a run with nothing in it proves nothing"), 1;
  if (argv.includes("--list")) {
    for (const m of list) console.log(`${m.tier.padEnd(5)} ${m.id}  ${m.file}  ${m.why}`);
    return 0;
  }
  const jobs = Number(arg("--jobs") ?? Math.max(1, Math.min(4, Math.floor(cpus().length / 2))));
  const timeoutMs = Number(arg("--timeout") ?? 240) * 1000;
  if (!Number.isFinite(jobs) || !Number.isFinite(timeoutMs)) return console.error("--jobs and --timeout must be numbers"), 1;
  console.log(`mutation check: ${list.length} mutant(s)${only ? "" : argv.includes("--quick") ? " (quick)" : " (full)"}, ${jobs} at a time`);
  const r = await runMutants({ root: repoRoot, mutants: list, jobs, timeoutMs, log: (s) => console.log(s) });
  const out = arg("--json");
  if (out) writeFileSync(out, JSON.stringify(r, null, 1));
  if (r.baselineFailures.length > 0) {
    console.log("FAIL: the baseline is red, so no mutant can be judged:");
    for (const b of r.baselineFailures) console.log(`  ${b}`);
    return 1;
  }
  console.log(`mutants: ${r.total} run, ${r.killed} killed, ${r.survived} SURVIVED, ${r.inconclusive} inconclusive, ${r.seconds.toFixed(1)} s`);
  for (const s of r.results.filter((x) => x.outcome === "survived")) {
    const m = list.find((x) => x.id === s.id);
    console.log(`SURVIVED ${s.id}: ${m?.why}\n         ${m?.file}: no test in ${m?.tests.join(", ")} noticed this change. Add a test that fails without the guard.`);
  }
  for (const s of r.results.filter((x) => x.outcome === "invalid" || x.outcome === "timeout")) console.log(`INCONCLUSIVE ${s.id}: ${s.detail}`);
  const ok = r.survived === 0 && r.inconclusive === 0 && r.killed === r.total;
  console.log(ok ? "mutation check: PASS" : "mutation check: FAIL");
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
