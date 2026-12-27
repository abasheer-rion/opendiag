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
  // Cargo picks up a build.rs with no line in the manifest, and takes dependencies from other tables too.
  assert.ok(!readdirSync(join(root, "packages/core-rs/job")).includes("build.rs"), "no build script");
  assert.deepEqual([...manifest.matchAll(/^\[(.*dependencies.*)\]/gm)].map((m) => m[1]), ["dependencies", "dev-dependencies"]);
  // No other crate takes it in: that is how it would reach the WASM or a native build.
  for (const f of readdirSync(join(root, "packages/core-rs"), { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/"))) {
    if (/(^|\/)Cargo\.toml$/.test(f) && !/(^|\/)target\/|^job\//.test(f)) assert.doesNotMatch(read(`packages/core-rs/${f}`), /opendiag-job/, `${f} depends on the shadow crate`);
  }
  for (const f of readdirSync(join(root, "packages/core-rs/job/src"))) assert.doesNotMatch(read(join("packages/core-rs/job/src", f)), /std::(\{[^;]*?\b)?(time|net|fs|thread|env|process)\b/, `${f} does IO`);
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

// The recording is read as plain JSON.
/** Rare paths, each one a rule of jobs.ts or assist.ts that no other scenario shows. A recording that misses one holds the Rust to nothing there. */
const JOB_PATHS: Record<string, (s: any) => boolean> = {
  "a write that put itself back, after an earlier step that must still be undone": (s) => {
    const i = s.ops.findIndex((o: any) => o.threw?.[0] === "AlreadyRolledBack" && o.call[0] === "run");
    return i >= 0 && s.ops.slice(i).some((o: any) => o.call[0] === "undo");
  },
  "a time limit whose seconds round up": (s) => s.ops.some((o: any) => o.timeout && o.call[2] % 1000 >= 500),
};

const fed = (s: any) => {
  const feeds = s.ops.filter((o: any) => o.call[0] === "review" || o.call[0] === "write").flatMap((o: any) => o.call[1]);
  const write = s.ops.find((o: any) => o.call[0] === "write");
  return {
    write,
    started: feeds.some((f: any) => f[0] === "step" && f[1] === "write" && f[2] === "write" && (f[3] === "running" || f[3] === "failed")),
    sent: feeds.some((f: any) => f[0] === "engine" && f[1] === "intent"),
    read: s.ops.find((o: any) => o.call[1] === "assist_read_after")?.call,
  };
};
const unsent = (state: string) => (s: any) => {
  const f = fed(s);
  return !f.started && !f.sent && f.read?.[2] === state && f.read[3] !== "original";
};
const asked = (s: any, blocked: boolean, canary: boolean) => {
  const f = fed(s);
  const post = f.write?.value?.checklist.find((c: any) => c.phase === "post");
  return s.canary === canary && f.read?.[2] === "done" && f.read[3] === "intended" && post?.blocked === blocked && post.offerRollback && post.results.some((r: any) => r.offerRollback && r.reason);
};
const RUN_PATHS: Record<string, (s: any) => boolean> = {
  "exactly one write left open before the automatic recovery": (s) => {
    const i = s.ops.findIndex((o: any) => o.call[1] === "assist_read_after");
    return i >= 0 && s.ops[i + 1]?.call[0] === "unfinished" && s.ops[i + 1].value === 1;
  },
  "a rollback that failed with no frame seen": unsent("rollback-failed"),
  "a change that stays with no frame seen": unsent("changed"),
  "a write job that threw after its write step started, with no frame journaled": (s) => {
    const f = fed(s);
    return !!f.write?.threw && f.started && !f.sent;
  },
  "a write job that threw after a journaled frame, with no write step seen": (s) => {
    const f = fed(s);
    return !!f.write?.threw && !f.started && f.sent;
  },
  "a blocked post-flight list asks nothing": (s) => asked(s, true, false),
  "a canary-only run never asks": (s) => asked(s, false, true),
};

test("[SR-310] the committed scenarios reach the rare paths", () => {
  const lines = read("packages/core-rs/job/testdata/scenarios.jsonl").trim().split("\n").map((l) => JSON.parse(l));
  const missing = [
    ...Object.entries(JOB_PATHS).filter(([, hit]) => !lines.some((s) => s.t === "job" && hit(s))),
    ...Object.entries(RUN_PATHS).filter(([, hit]) => !lines.some((s) => s.t === "run" && hit(s))),
  ].map(([name]) => name);
  assert.deepEqual(missing, []);
});
