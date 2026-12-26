import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkMoves, effectiveMoves, execute, expand, listFiles, main, makePlan, MOVES, rewriteText, tableHash } from "../../../scripts/repo-restructure.ts";

// The restructure script is only ever run here against a throw-away repository in the temp folder. It is never run for real on this repository.

const sh = (cwd: string, ...args: string[]): string => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "restructure-"));
  const put = (p: string, text: string): void => {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), text);
  };
  put("docs/safety/critical-paths.json", JSON.stringify({ version: 1, paths: [{ class: "B", glob: "packages/core/**", why: "x" }, { class: "A", glob: "docs/safety/**", why: "x" }], default_class: "C" }));
  put("docs/README.md", "[kpis](plan/kpis.md) [roadmap](design/roadmap.md) [mock](design/ui/mock/index.html) [home](../README.md)\n");
  put("docs/plan/kpis.md", "see [roadmap](../design/roadmap.md) and [home](../../README.md) and docs/plan/kpis.md and docs/plan/kpis.md.bak\n");
  put("docs/design/roadmap.md", "roadmap\n");
  put("docs/design/architecture.md", "arch, see [kpis](../plan/kpis.md)\n");
  put("docs/design/ui/mock/index.html", "<p>mock</p>\n");
  put("docs/design/ui/spec.md", "spec [mock](mock/index.html)\n");
  // A class B source file that names a document in a comment: that document must not move by default.
  put("packages/core/src/x.ts", '// See docs/design/roadmap.md\nimport { y } from "./y.ts";\nexport const x = y;\n');
  put("packages/core/src/y.ts", "export const y = 1;\n");
  put("README.md", "root\n");
  sh(root, "init", "-q", "-b", "main");
  sh(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "add", "-A");
  sh(root, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "start");
  return root;
}

test("the move table is well formed and names only files that exist in this repository", () => {
  assert.deepEqual(checkMoves(MOVES), []);
  const here = listFiles(join(dirname(new URL(import.meta.url).pathname), "..", "..", ".."));
  // A move is either still to do (the old path exists) or already done (the new path exists).
  const has = (path: string) => here.some((f) => (path.endsWith("/") ? f.startsWith(path) : f === path));
  for (const m of MOVES) assert.ok(has(m.from) || has(m.to), `neither ${m.from} nor ${m.to} exists, so the table is out of date`);
  assert.ok(checkMoves([{ from: "a/", to: "b", why: "x", phase: 1 }]).length > 0, "a folder must go to a folder");
  assert.ok(checkMoves([{ from: "a/", to: "b/", why: "x", phase: 1 }, { from: "a/c.md", to: "d.md", why: "x", phase: 1 }]).length > 0, "overlap is refused");
  assert.ok(checkMoves([{ from: "../a.md", to: "b.md", why: "x", phase: 1 }]).length > 0);
});

test("a dry run reads everything and changes nothing, and it defers a document named in code", () => {
  const root = fixture();
  try {
    const before = sh(root, "status", "--porcelain");
    const out = join(mkdtempSync(join(tmpdir(), "report-")), "r.md");
    assert.equal(main(["--dry-run", "--out", out], root), 0);
    assert.equal(sh(root, "status", "--porcelain"), before, "the working tree is untouched");
    assert.equal(sh(root, "log", "--oneline").trim().split("\n").length, 1);
    const report = readFileSync(out, "utf8");
    assert.match(report, /docs\/design\/roadmap\.md.*stays for now/);
    assert.match(report, /packages\/core\/src\/x\.ts/);
    const plan = makePlan(root);
    assert.ok(plan.moves.some((m) => m.from === "docs/plan/kpis.md" && m.to === "docs/archive/plan/kpis.md"));
    assert.ok(plan.deferred.some((m) => m.from === "docs/design/roadmap.md" && m.referencedFrom.includes("packages/core/src/x.ts")));
    const withRef = makePlan(root, { includeReferenced: true });
    assert.ok(withRef.touched.some((t) => t.path === "packages/core/src/x.ts" && t.cls === "B"), "a class B file edited is listed: its hash changes");
    assert.equal(tableHash(plan.moves), plan.hash);
    assert.notEqual(plan.hash, withRef.hash, "a different table has a different hash");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a folder moves whole or not at all", () => {
  const files = ["docs/design/ui/a.md", "docs/design/ui/b.md"];
  const fm = expand([{ from: "docs/design/ui/", to: "docs/archive/design/ui/", why: "x", phase: 1 }], files);
  assert.equal(fm.length, 2);
  assert.deepEqual(effectiveMoves(MOVES.filter((m) => m.from === "docs/design/ui/"), []), [], "nothing moving means no move");
});

test("the real move refuses without the exact hash, on main, or on a dirty tree", () => {
  const root = fixture();
  try {
    const hash = makePlan(root).hash;
    assert.throws(() => execute(root, { confirm: undefined }), /--confirm must be/);
    assert.throws(() => execute(root, { confirm: "0000" }), /--confirm must be/);
    assert.throws(() => execute(root, { confirm: hash }), /refusing to move files on "main"/);
    sh(root, "checkout", "-q", "-b", "restructure");
    writeFileSync(join(root, "README.md"), "dirty\n");
    assert.throws(() => execute(root, { confirm: hash }), /not clean/);
    assert.equal(main(["--execute"], root), 1, "no hash, no move");
    assert.equal(existsSync(join(root, "docs/archive")), false, "nothing moved");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the real move, on a throw-away repository: files move, links and written paths follow, deferred files stay", () => {
  const root = fixture();
  try {
    sh(root, "checkout", "-q", "-b", "restructure");
    const plan = makePlan(root);
    const log = execute(root, { confirm: plan.hash });
    assert.ok(log.some((l) => l.startsWith("moved docs/plan/kpis.md")));
    assert.ok(existsSync(join(root, "docs/archive/plan/kpis.md")));
    assert.ok(!existsSync(join(root, "docs/plan/kpis.md")));
    assert.ok(existsSync(join(root, "docs/design/roadmap.md")), "the deferred document stays");
    const kpis = readFileSync(join(root, "docs/archive/plan/kpis.md"), "utf8");
    assert.match(kpis, /\]\(\.\.\/\.\.\/design\/roadmap\.md\)/, "a link from the moved file to a file that stayed is recomputed");
    assert.match(kpis, /\]\(\.\.\/\.\.\/\.\.\/README\.md\)/);
    assert.match(kpis, /docs\/archive\/plan\/kpis\.md and docs\/plan\/kpis\.md\.bak/, "a longer name that merely starts the same is left alone");
    assert.match(readFileSync(join(root, "docs/README.md"), "utf8"), /\]\(archive\/plan\/kpis\.md\)/);
    assert.match(readFileSync(join(root, "docs/archive/design/architecture.md"), "utf8"), /\]\(\.\.\/\.\.\/archive\/plan\/kpis\.md\)|\]\(\.\.\/plan\/kpis\.md\)/);
    assert.equal(readFileSync(join(root, "packages/core/src/x.ts"), "utf8").includes("docs/design/roadmap.md"), true, "class B source untouched");
    assert.match(readFileSync(join(root, "docs/README.md"), "utf8"), /\]\(archive\/design\/ui\/mock\/index\.html\)/, "a folder moved whole");
    assert.equal(sh(root, "log", "--oneline").trim().split("\n").length, 1, "nothing is committed by the script");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("relative imports are recomputed when the importer or the target moves", () => {
  const fm = [{ from: "a/x.ts", to: "b/c/x.ts", why: "t", phase: 1, cls: "C" as const, referencedFrom: [] }];
  const moves = [{ from: "a/x.ts", to: "b/c/x.ts", why: "t", phase: 1 as const }];
  const map = (p: string): string => (p === "a/x.ts" ? "b/c/x.ts" : p);
  // x.ts moves and imports a file that stays
  assert.equal(rewriteText("b/c/x.ts", "a/x.ts", 'import { y } from "./y.ts";\n', map, fm, moves), 'import { y } from "../../a/y.ts";\n');
  // y.ts stays and imports x.ts, which moves
  assert.equal(rewriteText("a/y.ts", "a/y.ts", 'export * from "./x.ts";\nconst u = new URL("./x.ts", import.meta.url);\n', map, fm, moves), 'export * from "../b/c/x.ts";\nconst u = new URL("../b/c/x.ts", import.meta.url);\n');
  assert.equal(rewriteText("a/y.ts", "a/y.ts", 'import "node:fs";\nimport z from "zod";\n', map, fm, moves), 'import "node:fs";\nimport z from "zod";\n');
});

test("it does not touch review records or the changelog, and never reads the environment", () => {
  const src = readFileSync(join(dirname(new URL(import.meta.url).pathname), "..", "..", "..", "scripts", "repo-restructure.ts"), "utf8");
  assert.match(src, /docs\/safety\/reviews\//);
  assert.match(src, /CHANGELOG\.md/);
  assert.doesNotMatch(src, /process\.env/);
  assert.equal(main([], ""), 2, "no flag, no action");
  assert.equal(main(["--dry-run", "--phase", "9"], ""), 2);
});

test("the plan's own files do not defer the plan: the table, its test and its write-up name every old path on purpose", () => {
  const root = fixture();
  try {
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "scripts/repo-restructure.ts"), 'const x = "docs/plan/kpis.md";\n');
    sh(root, "add", "-A");
    sh(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "self");
    const plan = makePlan(root);
    assert.ok(plan.moves.some((m) => m.from === "docs/plan/kpis.md"), "a class B script that names the path is the plan itself, so it must not block the move");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("on this repository the dry run finds notes to move, or they are already archived (a plan whose own files defer everything is a plan that does nothing)", () => {
  const here = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const p = makePlan(here, { phase: 1 });
  const archived = existsSync(join(here, "docs/archive/plan/kpis.md"));
  assert.ok(p.moves.length > 0 || archived, "phase 1 has files that can move, or has already moved them");
  assert.equal(p.touched.length, 0, "phase 1 edits no class A or B file");
});

test("a dry run refuses to write its report inside the repository", () => {
  const root = fixture();
  try {
    const before = sh(root, "status", "--porcelain");
    assert.equal(main(["--dry-run", "--out", join(root, "docs/README.md")], root), 2);
    assert.equal(main(["--dry-run", "--out", join(root, "new-report.md")], root), 2);
    assert.equal(sh(root, "status", "--porcelain"), before);
    assert.equal(existsSync(join(root, "new-report.md")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
