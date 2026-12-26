import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Guards for the Rust spike (docs/design/rust-spike-report.md section 14). They need no Rust toolchain: they read the Rust sources as text and
// hold the TypeScript ceiling to the same list. The behavioural tests (exhaustive clear groups, the WASM boundary, the differential run) are
// Rust tests and scripts/rs-wasm-check.ts, which need the project-local toolchain; these tests only stop the files that carry them from being
// weakened or drifting unseen.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

test("the Rust reason names are the TypeScript CeilingReason names, in the same order, numbered from 1", () => {
  const ts = read("packages/core/src/pro/ceiling.ts");
  const union = ts.slice(ts.indexOf("export type CeilingReason ="));
  const tsNames = [...union.slice(0, union.indexOf(";\n")).matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  const rs = read("packages/core-rs/core/src/lib.rs");
  const asStr = rs.slice(rs.indexOf("pub const fn as_str"), rs.indexOf("pub const fn from_code"));
  const rsNames = [...asStr.matchAll(/Reason::\w+ => "([a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(tsNames.length >= 25, "read the TypeScript list");
  assert.deepEqual(rsNames, tsNames, "a reason added or renamed in ceiling.ts needs the same change in the Rust, in the same place");
  const enumBody = rs.slice(rs.indexOf("pub enum Reason {"), rs.indexOf("impl Reason {"));
  assert.match(enumBody, /Empty = 1,/, "codes start at 1; 0 means accepted");
  const codes = [...rs.slice(rs.indexOf("pub const fn from_code")).matchAll(/\n\s+(\d+) => Reason::/g)].map((m) => Number(m[1]));
  assert.deepEqual(codes, tsNames.map((_, i) => i + 1), "from_code lists 1..N in order");
});

test("the WASM wrapper takes every number from JavaScript as a whole-number-checked f64, never as a wrapping integer", () => {
  const src = read("packages/core-rs/wasm/src/lib.rs");
  // Every exported function (a `pub fn` inside a wasm_bindgen item) may take f64, byte or number slices and &self; no integer that wasm-bindgen would wrap.
  const exported = [...src.matchAll(/#\[wasm_bindgen[^\]]*\]\s*(?:pub fn|impl|pub struct)[^\n{]*/g)].map((m) => m[0]);
  assert.ok(exported.length > 0);
  const fnLines = src.split("\n").filter((l) => /^\s*pub fn /.test(l));
  assert.ok(fnLines.length >= 7, `found ${fnLines.length} exported functions`);
  for (const l of fnLines) {
    const params = l.slice(l.indexOf("(") + 1, l.lastIndexOf(")"));
    assert.doesNotMatch(params, /:\s*(?:u8|u16|u32|u64|usize|i8|i16|i32|i64|isize)\b/, `a wrapping integer parameter in: ${l.trim()}`);
  }
  assert.match(src, /fn exact_u16\(/);
  assert.match(src, /security is not 0, 1 or 2/, "an unknown security level must throw, not count as none or wrap");
  assert.doesNotMatch(src, /unsafe\s*\{|unsafe fn/, "no unsafe of its own");
  assert.doesNotMatch(src, /pub fn (?:send|write|submit|request|transmit)\w*/i, "nothing that sends");
});

test("the Rust core forbids unsafe and has no dependency, feature or build script", () => {
  const lib = read("packages/core-rs/core/src/lib.rs");
  assert.match(lib, /#!\[forbid\(unsafe_code\)\]/);
  assert.match(lib, /#!\[no_std\]/);
  const manifest = read("packages/core-rs/core/Cargo.toml");
  assert.match(manifest, /\[dependencies\]\s*$/m);
  assert.doesNotMatch(manifest.split("[dependencies]")[1] ?? "x", /^\s*\w[\w-]*\s*=/m, "the core has no dependency");
  assert.doesNotMatch(manifest, /\[features\]|\bbuild\s*=/);
});

test("the tests that caught the review findings are still in place", () => {
  const exhaustive = read("packages/core-rs/harness/tests/exhaustive.rs");
  assert.match(exhaustive, /0u32\.\.=0x00ff_ffff/, "every clear group is tried");
  assert.match(exhaustive, /0u32\.\.=0xffff/, "every block identifier is tried");
  assert.match(exhaustive, /assert_eq!\(accepted, 1\)/, "exactly one clear group passes");
  assert.match(read("packages/core-rs/harness/Cargo.toml"), /float_roundtrip/, "without it a clock one step before expiry reads as the expiry");
  assert.match(read("packages/core-rs/harness/tests/reasons.rs"), /ceiling\.ts/, "the reason list is read from the TypeScript");
  const check = read("scripts/rs-wasm-check.ts");
  assert.match(check, /security 258/, "the boundary cases are still checked");
  assert.match(check, /exhaustive clear groups/);
  const rec = read("scripts/rs-record.ts");
  for (const g of ["clock-edge", "long-frames", "clear-bytes"]) assert.match(rec, new RegExp(`group = "${g}"`), `${g} frames are still recorded`);
});
