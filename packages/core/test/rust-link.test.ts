import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CarLock, LockBusy, MemoryLeaseStorage } from "../src/pro/lock.ts";
import { COMMITTED, record } from "./rs-link-record.ts";

// Shadow guards for the Rust link gate and lease lock (packages/core-rs/link). No Rust toolchain needed: the TypeScript is run again and
// compared with the committed scenarios the Rust test replays, and the Rust sources are read as text.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

test("[SR-300] the scenarios the Rust link and lock are held to are what the TypeScript does today", async () => {
  const committed = read("packages/core-rs/link/testdata/scenarios.jsonl").split("\n");
  const now = (await record(COMMITTED)).split("\n");
  assert.equal(now.length, committed.length);
  for (let i = 0; i < now.length; i++) assert.ok(now[i] === committed[i], `scenario ${i + 1} differs: the TypeScript link or lock changed. Change the Rust too, then run node packages/core/test/rs-link-record.ts --out packages/core-rs/link/testdata/scenarios.jsonl`);
});

test("[SR-301] the Rust link has one place that asks the host to send a job's frame, behind the ceiling, and nothing ships it", () => {
  const armed = read("packages/core-rs/link/src/armed.rs");
  assert.equal(armed.split("Step::Send { target, data: data.to_vec() }").length, 2, "one place builds a send");
  const check = armed.slice(armed.indexOf("fn check_and_send("), armed.indexOf("Step::Send { target, data: data.to_vec() }"));
  assert.match(check, /g\.decide\(target, data, env\.now\)/, "the ceiling is asked first");
  assert.match(check, /if let Decision::Refuse\(r\) = verdict \{/);
  assert.equal([...armed.matchAll(/Step::Send \{ target, data:/g)].length, 1);
  assert.match(read("packages/core-rs/link/src/lib.rs"), /#!\[forbid\(unsafe_code\)\]/);
  const manifest = read("packages/core-rs/link/Cargo.toml");
  const deps = manifest.slice(manifest.indexOf("[dependencies]"), manifest.indexOf("[dev-dependencies]"));
  assert.deepEqual([...deps.matchAll(/^([\w-]+)\s*=/gm)].map((m) => m[1]), ["opendiag-ceiling"], "no outside dependency");
  assert.doesNotMatch(manifest, /\[features\]|\bbuild\s*=/);
  // Shadow only: no product source reaches for the crate.
  for (const pkg of ["core", "desktop", "site", "app"]) {
    let files: string[] = [];
    try {
      files = readdirSync(join(root, "packages", pkg, "src"), { recursive: true, encoding: "utf8" });
    } catch {
      continue;
    }
    for (const f of files.filter((f) => /\.tsx?$/.test(f))) assert.doesNotMatch(read(join("packages", pkg, "src", f)), /core-rs\/link|(from |require\()["']opendiag[-_]link/, `${pkg}/src/${f} uses the shadow crate`);
  }
});

test("[SR-300] a lease nested past what the Rust parser reads keeps its live holder, in the TypeScript and in the Rust", () => {
  const storage = new MemoryLeaseStorage(() => 0);
  const lease = `{"schema":1,"car":"WBA","session":"foreign-session","pid":99,"started":1,"adapter":"cable","beat":1,"expires":2,"x":${"[".repeat(600)}${"]".repeat(600)}}`;
  storage.create("lock-WBA.lease", lease);
  const lock = new CarLock({ storage, car: "WBA", adapter: "cable", pid: 11, pidAlive: () => true, now: () => 1.7e12, session: "session-mine" });
  assert.throws(() => lock.acquire(), LockBusy);
  assert.equal(storage.read("lock-WBA.lease"), lease);
  // No toolchain here: the Rust behaviour is run by link/tests/rules.rs; this holds its one condition in place.
  assert.match(read("packages/core-rs/link/src/lock.rs"), /if age >= self\.ttl_ms && !too_deep\(text\) \{/);
});

test("the Rust CI script dependency-checks every Cargo lockfile in core-rs", () => {
  const locks = readdirSync(join(root, "packages/core-rs"), { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => /(^|\/)Cargo\.lock$/.test(f) && !/(^|\/)target\//.test(f));
  assert.ok(locks.length >= 4, "found the lockfiles");
  const lines = read("scripts/rust-ci.sh").split("\n").map((l) => l.trim());
  for (const lock of locks) {
    const manifest = lock.replace(/lock$/, "toml");
    // Whole lines: a commented-out command, or one followed by "|| true", is not a check.
    const config = manifest === "Cargo.toml" ? "" : " --config deny.toml";
    assert.ok(lines.includes(`cargo deny --manifest-path ${manifest}${config} check`), `${manifest} is not checked by cargo deny`);
    assert.ok(lines.includes(`cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file ${lock}`), `${lock} is not checked by cargo audit`);
  }
});
