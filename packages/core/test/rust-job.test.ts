import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMMITTED, record } from "./rs-job-record.ts";

// Shadow guards for the Rust job engine and assisted job (packages/core-rs/job). No Rust toolchain needed: the TypeScript is run again
// and compared with the committed scenarios the Rust test replays, and the Rust sources are read as text.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

test("[SR-310] the scenarios the Rust job and assisted job are held to are what the TypeScript does today", async () => {
  const committed = read("packages/core-rs/job/testdata/scenarios.jsonl").split("\n");
  const now = (await record(COMMITTED)).split("\n");
  assert.equal(now.length, committed.length);
  for (let i = 0; i < now.length; i++) assert.ok(now[i] === committed[i], `scenario ${i + 1} differs: the TypeScript job engine or assisted job changed. Change the Rust too, then run node packages/core/test/rs-job-record.ts --out packages/core-rs/job/testdata/scenarios.jsonl`);
});

test("[SR-311] the Rust job crate has no outside dependency, unsafe code or clock, and nothing ships it", () => {
  assert.match(read("packages/core-rs/job/src/lib.rs"), /#!\[forbid\(unsafe_code\)\]/);
  const manifest = read("packages/core-rs/job/Cargo.toml");
  const deps = manifest.slice(manifest.indexOf("[dependencies]"), manifest.indexOf("[dev-dependencies]"));
  assert.deepEqual([...deps.matchAll(/^([\w-]+)\s*=/gm)].map((m) => m[1]), ["opendiag-link"], "no outside dependency");
  assert.doesNotMatch(manifest, /\[features\]|\bbuild\s*=/);
  for (const f of readdirSync(join(root, "packages/core-rs/job/src"))) assert.doesNotMatch(read(join("packages/core-rs/job/src", f)), /std::(time|net|fs|thread|env|process)\b/, `${f} does IO`);
  // Shadow only: no product source reaches for the crate.
  for (const pkg of ["core", "desktop", "site", "app"]) {
    let files: string[] = [];
    try {
      files = readdirSync(join(root, "packages", pkg, "src"), { recursive: true, encoding: "utf8" });
    } catch {
      continue;
    }
    for (const f of files.filter((f) => /\.tsx?$/.test(f))) assert.doesNotMatch(read(join("packages", pkg, "src", f)), /core-rs\/job|(from |require\()["']opendiag[-_]job/, `${pkg}/src/${f} uses the shadow crate`);
  }
});
