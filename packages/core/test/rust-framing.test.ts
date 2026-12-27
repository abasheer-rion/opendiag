import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Guards for the Rust framing port in shadow (docs/design/rust-framing.md). No Rust toolchain needed: these hold the committed cases to what the
// TypeScript does today, so a TypeScript framing change cannot leave the Rust comparing itself with an old answer.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

test("[SR-200] the committed framing cases are exactly what the TypeScript framing answers today", () => {
  const dir = mkdtempSync(join(tmpdir(), "rs-framing-"));
  try {
    const out = join(dir, "seed.jsonl");
    execFileSync(process.execPath, [join(root, "scripts/rs-record-framing.ts"), "--profile", "seed", "--out", out], { cwd: root, stdio: "pipe" });
    const now = readFileSync(out, "utf8");
    // assert.ok, not equal: a diff of two megabyte texts is useless and slow.
    assert.ok(now === read("packages/core-rs/framing-diff/testdata/seed-framing.jsonl"), "regenerate the seed (docs/design/rust-framing.md) and run cargo test");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("[SR-200] the Rust framing is shadow only: no unsafe, no dependency, and no product code loads it", () => {
  assert.match(read("packages/core-rs/framing/src/lib.rs"), /#!\[forbid\(unsafe_code\)\]/);
  assert.doesNotMatch(read("packages/core-rs/framing/Cargo.toml").split("[dependencies]")[1] ?? "x", /^\s*\w[\w-]*\s*=/m);
  for (const pkg of readdirSync(join(root, "packages"))) {
    if (pkg === "core-rs") continue;
    let files: string[] = [];
    try {
      files = readdirSync(join(root, "packages", pkg, "src"), { recursive: true }) as string[];
    } catch {
      continue;
    }
    for (const f of files.filter((x) => /\.(ts|tsx)$/.test(x))) assert.doesNotMatch(read(join("packages", pkg, "src", f)), /opendiag[-_]framing|core-rs\/framing/, `${pkg}/src/${f}`);
  }
});
