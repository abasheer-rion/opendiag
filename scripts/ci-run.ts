/**
 * Runs one command, unless the pull request changes only plain notes that no test, build or gate reads.
 *
 *   node scripts/ci-run.ts <command> [args...]
 *
 * Why this exists: the CI contract forbids "paths:" filters and "if:" on steps, because a skipped job can hide a failure (and a
 * skipped required check counts as passing). So the skip decision lives here, in one small file the gate protects (scripts/ is a
 * code-owner path), and the job and step still run and still report.
 *
 * It skips ONLY when ALL of these hold, and runs the command in every other case (fail closed):
 *   - the event is a pull request (a push to main always runs everything);
 *   - the changed files could be listed against origin/main, and there is at least one;
 *   - every changed file, old and new path of a rename included, is in SKIP_ONLY (notes folders that nothing reads).
 * Never skipped, whatever the diff: the safety gate (pnpm safety) and the "checks" job. They do not use this wrapper.
 *
 * With `--only-if-rust` as the first argument the command is the Rust job's: it is also skipped when the pull request changes nothing that
 * the Rust workspace, the ceiling or the recorder reads (RUST_RELATED). Same rules: only a pull request, only a list that was read and is not
 * empty, and a path that looks odd (".." or "." parts, empty parts) counts as related. The job still runs and reports; only its steps say "skipped".
 */
import { spawnSync } from "node:child_process";

/** Folders and files of plain notes. Tests read docs/tested.md, CHANGELOG.md and docs/safety/, and the code owners cover docs/design/pro-*, so none of those are here. */
export const SKIP_ONLY: readonly RegExp[] = [/^docs\/(?:ops|plan|research|guides|img)\//, /^(?:CODE_OF_CONDUCT|CONTRIBUTING)\.md$/];

export function onlyNotes(files: readonly string[]): boolean {
  return files.length > 0 && files.every((f) => !f.split("/").some((part) => part === ".." || part === "." || part === "") && SKIP_ONLY.some((re) => re.test(f)));
}

/**
 * Files the Rust job reads: the Rust workspace and its tool settings, the TypeScript ceiling it is compared with and that ceiling's tests,
 * the frame recorder and the Rust scripts, and the files that wire the job into CI. A change to one of these runs the Rust job.
 */
export const RUST_RELATED: readonly RegExp[] = [
  /^packages\/core-rs\//,
  // Any file in the ceiling's folder whose name starts with "ceiling" (a table split out of ceiling.ts later is still caught), and what ceiling.ts imports.
  /^packages\/core\/src\/pro\/ceiling[^/]*$/,
  /^packages\/core\/src\/util\.ts$/,
  /^packages\/core\/test\/[^/]*ceiling[^/]*$/,
  /^scripts\/(?:rs-[^/]+|rust-[^/]+|ci-run\.ts|ci-needs\.ts|safety-golden\.ts)$/,
  // The never-on-the-wire classes the corpus is labelled with, and the files that module imports.
  /^scripts\/safety\/(?:checks|hardening|lex|lib)\.ts$/,
  /^packages\/sim\/src\/(?:check-scenarios|rng)\.ts$/,
  // The TypeScript the Rust backup port (packages/core-rs/backup) copies: a change to it must be compared again.
  /^packages\/core\/src\/pro\/(?:backup-archive|history-store|passphrase|log-file)\.ts$/,
  /^\.github\/workflows\/ci\.yml$/,
  /^docs\/safety\/ci-contract\.json$/,
];

/** True when the Rust job must run for these changed files. An empty list, or a path that looks odd, counts as related (fail closed). */
export function rustRelated(files: readonly string[]): boolean {
  if (files.length === 0) return true;
  return files.some((f) => f.split("/").some((part) => part === ".." || part === "." || part === "") || RUST_RELATED.some((re) => re.test(f)));
}

export function changedFiles(env: NodeJS.ProcessEnv): string[] | undefined {
  if (env.GITHUB_EVENT_NAME !== "pull_request") return undefined;
  const r = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", "origin/main...HEAD"], { encoding: "utf8" });
  if (r.status !== 0 || typeof r.stdout !== "string") return undefined;
  return r.stdout.split("\0").filter((x) => x.length > 0);
}

export function main(args: string[], env: NodeJS.ProcessEnv): number {
  const onlyIfRust = args[0] === "--only-if-rust";
  const argv = onlyIfRust ? args.slice(1) : args;
  if (argv.length === 0) return console.error("ci-run: no command given"), 1;
  const files = changedFiles(env);
  if (onlyIfRust && files && !rustRelated(files)) {
    console.log(`ci-run: skipped "${argv.join(" ")}": this pull request changes no Rust, ceiling or recorder file (${files.length} file(s)). The job still ran and reported.`);
    return 0;
  }
  if (files && onlyNotes(files)) {
    console.log(`ci-run: skipped "${argv.join(" ")}": this pull request changes only notes that nothing reads (${files.length} file(s)). The safety gate and the checks job still ran.`);
    return 0;
  }
  const r = spawnSync(argv[0] as string, argv.slice(1), { stdio: "inherit", env });
  return r.status ?? 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = main(process.argv.slice(2), process.env);
