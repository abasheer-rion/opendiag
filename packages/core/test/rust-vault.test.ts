import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMMITTED, record } from "./rs-vault-record.ts";

// Shadow guards for the Rust vault and backup checksum (packages/core-rs/vault). No Rust toolchain needed: the TypeScript is run again
// and compared with the committed scenarios the Rust test replays, and the Rust sources are read as text.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

test("[SR-320] the scenarios the Rust vault is held to are what the TypeScript does today", async () => {
  const committed = read("packages/core-rs/vault/testdata/scenarios.jsonl").split("\n");
  const now = (await record(COMMITTED)).split("\n");
  assert.equal(now.length, committed.length);
  for (let i = 0; i < now.length; i++) assert.ok(now[i] === committed[i], `scenario ${i + 1} differs: the TypeScript vault or backup checksum changed. Change the Rust too, then run node packages/core/test/rs-vault-record.ts --out packages/core-rs/vault/testdata/scenarios.jsonl`);
});

test("[SR-320] the committed vault scenarios reach every verdict and refusal", () => {
  const seen = new Set<string>();
  for (const l of read("packages/core-rs/vault/testdata/scenarios.jsonl").trim().split("\n").map((x) => JSON.parse(x))) {
    if (l.t === "vault") {
      for (const m of JSON.parse(l.list)) seen.add(`list ${m.problem ?? "ok"}`);
      seen.add(`health ${l.health.err ?? typeof JSON.parse(l.health.ok).newest}`);
      seen.add(`save ${l.save.out.err ? (l.save.out.message ?? l.save.out.err) : "ok"}`);
    } else {
      seen.add(`shape ${l.shape.message ?? l.shape.err ?? "ok"}`);
      if (l.verify) seen.add(`verify ${l.verify.ok ?? l.verify.err}`);
    }
  }
  const wanted = [
    "list ok", "list file cannot be read", "list file was changed after it was saved", "list does not follow the file before it", "list contents do not match their hash",
    "health string", "health undefined", "health number", "health object", "health TypeError",
    "save ok", "save TypeError", "save No saved backup with that id.",
    "save The backup folder has a damaged file, so no new copy can be trusted. Nothing was changed on the car. Move the damaged file out and try again.",
    "save A saved file with that number already exists. Nothing was changed on the car.",
    "save The saved backup did not read back the same. Nothing was changed on the car.",
    "save The saved backup failed its own check. Nothing was changed on the car.",
    "shape ok", "shape not an OpenDiag backup file", "shape odd number of hex digits", "shape index 0 out of range (length 0)", "shape TypeError",
    "verify true", "verify false", "verify Error", "verify TypeError",
  ];
  assert.deepEqual(wanted.filter((w) => !seen.has(w)), []);
});

test("[SR-321] the Rust vault crate has no other dependency, unsafe code, clock or file access, and nothing ships it", () => {
  assert.match(read("packages/core-rs/vault/src/lib.rs"), /#!\[forbid\(unsafe_code\)\]/);
  const manifest = read("packages/core-rs/vault/Cargo.toml");
  const deps = manifest.slice(manifest.indexOf("[dependencies]"), manifest.indexOf("[dev-dependencies]"));
  assert.deepEqual([...deps.matchAll(/^([\w-]+)\s*=/gm)].map((m) => m[1]), ["opendiag-link", "sha2"]);
  assert.doesNotMatch(manifest, /\[features\]|\bbuild\s*=/);
  assert.ok(!readdirSync(join(root, "packages/core-rs/vault")).includes("build.rs"), "no build script");
  assert.deepEqual([...manifest.matchAll(/^\[(.*dependencies.*)\]/gm)].map((m) => m[1]), ["dependencies", "dev-dependencies"]);
  for (const f of readdirSync(join(root, "packages/core-rs"), { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/"))) {
    if (/(^|\/)Cargo\.toml$/.test(f) && !/(^|\/)target\/|^vault\//.test(f)) assert.doesNotMatch(read(`packages/core-rs/${f}`), /opendiag-vault/, `${f} depends on the shadow crate`);
  }
  for (const f of readdirSync(join(root, "packages/core-rs/vault/src"))) assert.doesNotMatch(read(join("packages/core-rs/vault/src", f)), /std::(\{[^;]*?\b)?(time|net|fs|thread|env|process)\b/, `${f} does IO`);
  for (const pkg of ["core", "desktop", "site", "app"]) {
    let files: string[] = [];
    try {
      files = readdirSync(join(root, "packages", pkg, "src"), { recursive: true, encoding: "utf8" });
    } catch {
      continue;
    }
    for (const f of files.filter((f) => /\.tsx?$/.test(f))) assert.doesNotMatch(read(join("packages", pkg, "src", f)), /core-rs\/vault|(from |require\()["']opendiag[-_]vault/, `${pkg}/src/${f} uses the shadow crate`);
  }
});
