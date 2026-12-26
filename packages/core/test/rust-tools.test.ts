import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { rustRelated } from "../../../scripts/ci-run.ts";

// Guards for the Rust safety tools job (docs/ops/rust-tools.md): the install script stays project-local, the CI stages keep their teeth, and the
// path filter cannot hide a change to anything the Rust differential reads. No Rust toolchain is needed: the install script is run only as far as
// its refusals, and the rest is read as text.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

/** Every file a TypeScript file imports by a relative path, followed to the end. Plain text matching: enough for these static imports. */
function importClosure(entries: string[]): string[] {
  const seen = new Set<string>();
  const stack = entries.map((e) => normalize(join(root, e)));
  while (stack.length > 0) {
    const f = stack.pop() as string;
    if (seen.has(f) || !existsSync(f)) continue;
    seen.add(f);
    for (const m of readFileSync(f, "utf8").matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) stack.push(normalize(join(dirname(f), m[1] as string)));
  }
  return [...seen].map((f) => relative(root, f)).sort();
}

test("every file the TypeScript ceiling and the corpus labels read triggers the Rust job, so a ceiling change cannot hide behind the path filter", () => {
  // The decision comes from ceiling.ts; the corpus is made with the Rng and labelled by NEVER_ON_WIRE (scripts/safety/checks.ts).
  const closure = importClosure(["packages/core/src/pro/ceiling.ts", "packages/sim/src/rng.ts", "scripts/safety/checks.ts"]);
  assert.ok(closure.includes("packages/core/src/pro/ceiling.ts") && closure.length >= 6, `read the closure: ${closure.join(", ")}`);
  for (const f of closure) assert.equal(rustRelated(["README.md", f]), true, `${f} is read by the Rust differential but would let the job skip`);
  // The recorder and the scripts and files it names directly.
  for (const f of ["scripts/rs-record.ts", "scripts/rs-coverage.ts", "scripts/safety-golden.ts", "scripts/rust-ci.sh", "scripts/rust-tools-install.sh", "packages/sim/src/check-scenarios.ts"]) assert.equal(rustRelated(["README.md", f]), true, f);
  // A table split out of the ceiling later still triggers it. A deletion or a rename lists both paths, so the old path triggers it too.
  for (const f of ["packages/core/src/pro/ceiling-tables.ts", "packages/core/test/pro-ceiling-reasons.test.ts"]) assert.equal(rustRelated([f]), true, f);
  // Not everything triggers it: unrelated files still skip, or the job would never save anything.
  for (const f of ["packages/site/src/main.tsx", "docs/ops/ci-speed.md", "packages/core/src/pro/session.ts"]) assert.equal(rustRelated([f]), false, f);
});

function runInstall(script: string, cwd: string, env: Record<string, string>) {
  return spawnSync("bash", [script, "advisory"], { cwd, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/", ...env }, encoding: "utf8", timeout: 60_000 });
}

test("the install script refuses to run outside the repository, or with a toolchain, cargo or Kani home outside .local-rust, before it creates or downloads anything", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-tools-test-"));
  try {
    // A copy of the script with no repository around it: it must not create a .local-rust beside itself.
    mkdirSync(join(dir, "scripts"), { recursive: true });
    cpSync(join(root, "scripts/rust-tools-install.sh"), join(dir, "scripts/rust-tools-install.sh"));
    const r = runInstall(join(dir, "scripts/rust-tools-install.sh"), dir, {});
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /not the OpenDiag repository/);
    assert.equal(existsSync(join(dir, ".local-rust")), false, "nothing is created outside the repository");
    // The real script, with each home pointed outside, at a relative path, through "..", or at a sibling folder that only starts with the same name.
    for (const v of ["RUSTUP_HOME", "CARGO_HOME", "KANI_HOME"]) {
      for (const bad of [join(dir, "elsewhere"), "relative/path", join(root, ".local-rust", "..", "evil"), `${join(root, ".local-rust")}-evil`]) {
        const x = runInstall(join(root, "scripts/rust-tools-install.sh"), root, { [v]: bad });
        assert.equal(x.status, 2, `${v}=${bad}: ${x.stderr}`);
        assert.match(x.stderr, /refusing to run/);
      }
    }
    assert.equal(existsSync(join(dir, "elsewhere")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Rust CI stages keep their teeth: clippy and audit fail on warnings, no stage hides a failure, the corpus has a floor, nothing deletes a caller-chosen folder", () => {
  const sh = read("scripts/rust-ci.sh");
  const stage = (name: string): string => {
    const m = new RegExp(`^  ${name}\\)\\n([\\s\\S]*?)\\n    ;;`, "m").exec(sh);
    assert.ok(m, `stage ${name} exists`);
    return m[1] as string;
  };
  assert.match(sh, /^set -euo pipefail$/m);
  assert.match(stage("fmt"), /cargo fmt --all -- --check/);
  assert.match(stage("clippy"), /cargo clippy --workspace --all-targets --locked -- -D warnings/);
  assert.match(stage("test"), /cargo test --workspace --locked/);
  assert.match(stage("deny"), /cargo deny --manifest-path Cargo\.toml check/);
  assert.match(stage("deny"), /cargo deny --manifest-path fuzz\/Cargo\.toml --config deny\.toml check/);
  assert.equal([...stage("audit").matchAll(/cargo audit [^\n]*--deny warnings[^\n]*--file (?:fuzz\/)?Cargo\.lock/g)].length, 2, "both lock files, warnings are errors");
  const diff = stage("differential");
  assert.match(diff, /rs-record\.ts corpus/);
  assert.match(diff, /opendiag-harness --bin diff/);
  const floor = /-lt (\d+)/.exec(diff);
  assert.ok(floor && Number(floor[1]) >= 1_600_000, "the corpus line count has a floor of at least 1.6 million");
  // Nothing may swallow a failure or delete a folder somebody else chose.
  assert.doesNotMatch(sh, /\|\|\s*true|\|\|\s*:|set \+e/);
  const removals = [...sh.matchAll(/rm -rf[^\n]*/g)].map((m) => m[0]);
  assert.deepEqual(removals.length, 1, "one removal only");
  assert.match(removals[0] as string, /rm -rf -- "\$out"/);
  assert.match(diff, /mktemp -d "\$\{OPENDIAG_FRAMES_DIR:-\$\{RUNNER_TEMP:-\/tmp\}\}\/opendiag-frames\.XXXXXX"/);
  assert.match(diff, /case "\$\(basename "\$out"\)" in opendiag-frames\.\?{6}\) trap/, "the folder is removed only if it is the one mktemp made");
});

test("the toolchain download is pinned, checked before it can run, over https, and never piped into a shell; the CI job has no secret, no write permission, pinned actions", () => {
  const install = read("scripts/rust-tools-install.sh");
  assert.match(install, /RUSTUP_SHA256_x86_64_unknown_linux_gnu="[0-9a-f]{64}"/);
  assert.match(install, /RUSTUP_SHA256_aarch64_apple_darwin="[0-9a-f]{64}"/);
  assert.match(install, /KANI_SHA256_x86_64_unknown_linux_gnu="[0-9a-f]{64}"/);
  assert.match(install, /verify "\$f" "\$\{!want\}"\n\s+chmod \+x "\$f"/, "the checksum is checked before the file is made executable");
  for (const line of install.split("\n").filter((l) => /\bcurl\b/.test(l) && !/^\s*#/.test(l))) assert.match(line, /--proto '=https' --tlsv1\.2/, line);
  assert.doesNotMatch(install, /\|\s*(?:ba|z)?sh\b/);
  assert.doesNotMatch(install, /--insecure|--no-verify/);
  for (const line of install.split("\n").filter((l) => /cargo install/.test(l) && !/^\s*#/.test(l))) assert.match(line, /--locked --version/, line);
  const ci = read(".github/workflows/ci.yml");
  const job = /\n  rust:\n([\s\S]*?)\n\n/.exec(ci)?.[1] ?? "";
  assert.ok(job.length > 200, "found the rust job");
  const code = job.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.doesNotMatch(code, /secrets\.|permissions:|:\s*write\b|continue-on-error|^\s*if:/m);
  for (const m of code.matchAll(/uses:\s*(\S+)/g)) assert.match(m[1] as string, /@[0-9a-f]{40}$/, m[1]);
});

test("the Kani check script fails a proof that failed, one that is vacuous (a cover not satisfied, which Kani itself still reports as success), and a log that is cut short", () => {
  const dir = mkdtempSync(join(tmpdir(), "kani-check-test-"));
  try {
    const cover = (n: number, of: number): string => `Check 1: proofs::x.cover.1\n ** ${n} of ${of} cover properties satisfied\n`;
    const good = cover(1, 1).repeat(4) + "Complete - 8 successfully verified harnesses, 0 failures, 8 total.\n";
    const run = (name: string, text: string): { status: number | null; out: string } => {
      writeFileSync(join(dir, name), text);
      const r = spawnSync("python3", ["-I", join(root, "packages/core-rs/tools/kani-check.py"), "--from-log", join(dir, name)], { encoding: "utf8" });
      return { status: r.status, out: r.stdout + r.stderr };
    };
    assert.equal(run("good.log", good).status, 0);
    assert.equal(run("failed.log", good.replace("8 successfully verified harnesses, 0 failures", "5 successfully verified harnesses, 3 failures")).status, 1);
    const vacuous = run("vacuous.log", cover(1, 1).repeat(3) + cover(0, 1) + "Complete - 8 successfully verified harnesses, 0 failures, 8 total.\n");
    assert.equal(vacuous.status, 1);
    assert.match(vacuous.out, /cover property is not satisfied \(0 of 1\)/);
    assert.equal(run("short.log", cover(1, 1).repeat(4)).status, 1, "no summary line: Kani did not finish");
    assert.equal(run("fewer-covers.log", cover(1, 1).repeat(3) + "Complete - 8 successfully verified harnesses, 0 failures, 8 total.\n").status, 1, "a cover that vanished");
    assert.equal(run("fewer-proofs.log", cover(1, 1).repeat(4) + "Complete - 7 successfully verified harnesses, 0 failures, 7 total.\n").status, 1, "a proof that vanished");
    // The script's counts match the harness file: 8 proofs, 4 covers.
    const proofs = readFileSync(join(root, "packages/core-rs/proofs/src/proofs.rs"), "utf8");
    assert.equal([...proofs.matchAll(/#\[kani::proof\]/g)].length, 8);
    assert.equal([...proofs.matchAll(/kani::cover!/g)].length, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the skip wrapper, run for real in a scratch git repository: a pull request with no related file skips, one with a ceiling or Rust file runs, a push, an unreadable list and a failing command never skip or pass", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-run-test-"));
  const git = (...a: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const touch = (f: string): void => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), `${f} ${Math.random()}\n`);
  };
  const ranked = (event: string | undefined, command = "exit 7"): { status: number | null; out: string } => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/" };
    if (event) env.GITHUB_EVENT_NAME = event;
    const r = spawnSync("node", [join(root, "scripts/ci-run.ts"), "--only-if-rust", "sh", "-c", command], { cwd: dir, env, encoding: "utf8" });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  try {
    git("init", "-q", "-b", "main");
    touch("README.md");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "-b", "pr");
    // A pull request that changes only an unrelated file: skipped, exit 0, says so.
    touch("packages/site/src/a.tsx");
    git("add", "-A");
    git("commit", "-q", "-m", "site");
    const skipped = ranked("pull_request");
    assert.equal(skipped.status, 0, skipped.out);
    assert.match(skipped.out, /skipped/);
    // The same change as a push to main: never skipped, and the command's own failure comes through.
    assert.equal(ranked("push").status, 7, "a push runs the command");
    assert.equal(ranked(undefined).status, 7, "no event runs the command");
    // Add the TypeScript ceiling to the pull request: it runs, and its failure fails the step.
    touch("packages/core/src/pro/ceiling.ts");
    git("add", "-A");
    git("commit", "-q", "-m", "ceiling");
    assert.equal(ranked("pull_request").status, 7, "a ceiling change runs the Rust job");
    assert.equal(ranked("pull_request", "exit 0").status, 0);
    // A Rust file alone, and a rename out of the ceiling (both paths are listed because renames are not followed).
    git("checkout", "-q", "-B", "pr2", "main");
    touch("packages/core-rs/core/src/lib.rs");
    git("add", "-A");
    git("commit", "-q", "-m", "rust");
    assert.equal(ranked("pull_request").status, 7);
    // No origin/main: the list cannot be read, so it runs.
    git("update-ref", "-d", "refs/remotes/origin/main");
    assert.equal(ranked("pull_request").status, 7, "an unreadable list runs");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
