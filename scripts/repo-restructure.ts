/**
 * Repo restructure: plan, dry-run and (later, in a quiet window) the real move.
 *
 *   node scripts/repo-restructure.ts --dry-run [--phase N] [--out report.md]   read-only: writes a report, changes nothing
 *   node scripts/repo-restructure.ts --table   [--phase N]                     prints the file-by-file move table (markdown)
 *   node scripts/repo-restructure.ts --execute --confirm <table-hash> [--phase N] [--include-referenced]
 *
 * The plan, the reasons and the order of work are in docs/design/repo-restructure-plan.md. READ IT FIRST.
 * Nothing in this repository has been moved by this script. The dry run is safe to run at any time.
 *
 * What --execute does, and only this: `git mv` each file in the table, then rewrite the references the move breaks
 * (relative markdown links, relative imports, and full repo paths written in text). It never commits, never pushes and
 * never touches review records (docs/safety/reviews/) or CHANGELOG.md, which are history. It refuses to run unless:
 *   - the working tree is clean,
 *   - the branch is not main or master,
 *   - --confirm carries the hash that --dry-run printed for this exact table (so what was reviewed is what moves).
 * Afterwards a human runs the checks in the plan (pnpm safety, typecheck, tests, link check) and gets a new review record.
 *
 * A move is DEFERRED, and not made by default, when its old path is written inside a class A or B file (a source file
 * comment, a safety register). Editing those changes the safety hash and needs a reviewed change of its own.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classify } from "./safety/lib.ts";
import type { Cls, CriticalPaths } from "./safety/lib.ts";

export interface Move {
  /** A file, or a folder when it ends with a slash. */
  from: string;
  /** Where it goes. A folder move needs a folder here (ends with a slash). */
  to: string;
  why: string;
  /** 1 = notes only, no code or safety file edited. 2 = needs a review record. */
  phase: 1 | 2;
  /** Moves with the same group move together or not at all. */
  group?: string;
}

/**
 * The proposed moves. Everything else stays where it is, on purpose (see "Not worth it" in the plan).
 * Phase 1 only moves old or replaced notes into docs/archive/. Phase 2 groups the Pro design notes.
 */
export const MOVES: readonly Move[] = [
  // Phase 1: historical and superseded notes leave the working folders, so the working folders show only what is current.
  { phase: 1, from: "docs/plan/architecture-12wk.md", to: "docs/archive/plan/architecture-12wk.md", why: "superseded in part by architecture-v2" },
  { phase: 1, from: "docs/plan/proposals/", to: "docs/archive/plan/proposals/", why: "three proposals, one was chosen" },
  { phase: 1, from: "docs/plan/project-plan.md", to: "docs/archive/plan/project-plan.md", why: "the 12-week schedule of Nov 2026" },
  { phase: 1, from: "docs/plan/features.md", to: "docs/archive/plan/features.md", why: "ranked plan of Nov 2026" },
  { phase: 1, from: "docs/plan/direction.md", to: "docs/archive/plan/direction.md", why: "direction paper of Nov 2026" },
  { phase: 1, from: "docs/plan/kpis.md", to: "docs/archive/plan/kpis.md", why: "12-week scoreboard" },
  { phase: 1, from: "docs/plan/resources.md", to: "docs/archive/plan/resources.md", why: "3-month resource plan" },
  { phase: 1, from: "docs/plan/research-sprint.md", to: "docs/archive/plan/research-sprint.md", why: "the first 3 days, done" },
  { phase: 1, from: "docs/plan/next-steps.md", to: "docs/archive/plan/next-steps.md", why: "state of 2026-11-21" },
  { phase: 1, from: "docs/design/architecture.md", to: "docs/archive/design/architecture.md", why: "its Rust and Tauri choice was superseded" },
  { phase: 1, from: "docs/design/roadmap.md", to: "docs/archive/design/roadmap.md", why: "phase list of Nov 2026" },
  { phase: 1, from: "docs/design/product-matrix.md", to: "docs/archive/design/product-matrix.md", why: "comparison of Nov 2026" },
  { phase: 1, from: "docs/design/ui/", to: "docs/archive/design/ui/", why: "UI proposal of Nov 2026, the look has changed" },
  { phase: 1, from: "docs/research/bmw-ista-architecture.md", to: "docs/archive/research/bmw-ista-architecture.md", why: "first-pass research" },
  { phase: 1, from: "docs/research/mercedes-xentry-das.md", to: "docs/archive/research/mercedes-xentry-das.md", why: "first-pass research" },
  { phase: 1, from: "docs/research/toyota-lexus-techstream.md", to: "docs/archive/research/toyota-lexus-techstream.md", why: "first-pass research" },
  { phase: 1, from: "docs/research/bimmerlink-bimmercode-analysis.md", to: "docs/archive/research/bimmerlink-bimmercode-analysis.md", why: "first-pass research" },
  { phase: 1, from: "docs/research/deep/", to: "docs/archive/research/deep/", why: "24 deep notes of Nov 2026" },
  { phase: 1, from: "docs/research/deep2/", to: "docs/archive/research/deep2/", why: "second-pass notes of Nov 2026" },
  { phase: 1, from: "docs/research/sprint/", to: "docs/archive/research/sprint/", why: "research sprint notes" },
  { phase: 1, from: "docs/ops/dns-before-opendiag.txt", to: "docs/archive/ops/dns-before-opendiag.txt", why: "a saved record, not a guide" },
  // Phase 2: the Pro design notes get their own folder. Three of them are class A, so this needs a review record.
  { phase: 2, group: "pro-notes", from: "docs/design/pro-checks.md", to: "docs/design/pro/checks.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-coder-architecture.md", to: "docs/design/pro/coder-architecture.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-coder-features.md", to: "docs/design/pro/coder-features.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-expert-mode.md", to: "docs/design/pro/expert-mode.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-first-car-protocol.md", to: "docs/design/pro/first-car-protocol.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-history-and-backup.md", to: "docs/design/pro/history-and-backup.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-journey-v2.md", to: "docs/design/pro/journey-v2.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-packaging-and-updates.md", to: "docs/design/pro/packaging-and-updates.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/pro-safe-mode.md", to: "docs/design/pro/safe-mode.md", why: "Pro notes together" },
  { phase: 2, group: "pro-notes", from: "docs/design/car-history-and-logging.md", to: "docs/design/pro/car-history-and-logging.md", why: "Pro notes together" },
];

export interface FileMove {
  from: string;
  to: string;
  why: string;
  phase: number;
  /** Class of the old path and of the new one: the higher one counts, and a rename of a class A or B file is class A. */
  cls: Cls;
  /** Class A or B files that write this file's old path. Non-empty means the move is deferred. */
  referencedFrom: string[];
}

const TEXT_EXT = /\.(?:md|ts|tsx|mts|cts|json|yml|yaml|txt|html|css|mjs|py|toml|sh|plist|cff)$/;
/** The plan itself (table, test, write-up) names every old path on purpose. It is neither scanned for references nor rewritten: a move would make its own table say "new path to new path". */
export const SELF: readonly string[] = ["scripts/repo-restructure.ts", "packages/core/test/repo-restructure.test.ts", "docs/design/repo-restructure-plan.md"];
const NO_REWRITE = (p: string): boolean => p.startsWith("docs/safety/reviews/") || p === "CHANGELOG.md" || SELF.includes(p);

export function git(root: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

export function listFiles(root: string): string[] {
  return git(root, ["ls-files", "-z"]).split("\0").filter(Boolean).sort();
}

const isText = (p: string): boolean => TEXT_EXT.test(p) || p === ".github/CODEOWNERS" || p === ".gitignore";

/** Check the table itself: folder moves end in slashes on both sides, no two moves overlap, nothing moves onto itself. */
export function checkMoves(moves: readonly Move[]): string[] {
  const bad: string[] = [];
  for (const m of moves) {
    if (m.from.endsWith("/") !== m.to.endsWith("/")) bad.push(`${m.from}: a folder must move to a folder (both end in a slash)`);
    if (m.from === m.to) bad.push(`${m.from}: moves onto itself`);
    if (m.from.startsWith("/") || m.to.startsWith("/") || m.from.includes("..") || m.to.includes("..")) bad.push(`${m.from}: paths are relative to the repository root, with no ..`);
  }
  for (const a of moves) for (const b of moves) if (a !== b && (a.from === b.from || (a.from.endsWith("/") && b.from.startsWith(a.from)))) bad.push(`${b.from} is covered twice`);
  return bad;
}

export function expand(moves: readonly Move[], files: readonly string[]): FileMove[] {
  const out: FileMove[] = [];
  for (const m of moves) {
    const hit = m.from.endsWith("/") ? files.filter((f) => f.startsWith(m.from)) : files.filter((f) => f === m.from);
    for (const f of hit) out.push({ from: f, to: m.from.endsWith("/") ? m.to + f.slice(m.from.length) : m.to, why: m.why, phase: m.phase, cls: "C", referencedFrom: [] });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

/** One short hash of the exact table: --execute must be given the one the dry run printed. */
export function tableHash(fm: readonly FileMove[]): string {
  return createHash("sha256").update(fm.map((m) => `${m.from}\0${m.to}`).join("\n")).digest("hex").slice(0, 16);
}

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Not part of a longer path: the character before is not a path character, and a leading slash (as in CODEOWNERS) is fine at the start of a word.
const BOUND_BEFORE = "(?<![A-Za-z0-9_.@-])(?<![A-Za-z0-9_.@-]/)";
const BOUND_AFTER = "(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])";
/** A written repository path, as a whole path: not the tail of a longer path, not the head of a longer name. A folder (trailing slash) may be followed by anything. */
const pathRe = (p: string): RegExp => new RegExp(BOUND_BEFORE + esc(p) + (p.endsWith("/") ? "" : BOUND_AFTER), "g");

/** Where a path would be after the move. Exact files first, then folders. */
export function mapper(fm: readonly FileMove[], moves: readonly Move[]): (p: string) => string {
  const exact = new Map(fm.map((m) => [m.from, m.to]));
  const dirs = moves.filter((m) => m.from.endsWith("/")).map((m) => [m.from, m.to] as const).sort((a, b) => b[0].length - a[0].length);
  const dirHasMovedFiles = (d: string): boolean => fm.some((m) => m.from.startsWith(d));
  return (p: string): string => {
    const e = exact.get(p);
    if (e !== undefined) return e;
    for (const [f, t] of dirs) if (dirHasMovedFiles(f) && (p.startsWith(f) || p + "/" === f)) return p + "/" === f ? t.slice(0, -1) : t + p.slice(f.length);
    return p;
  };
}

interface Ref {
  file: string;
  line: number;
  kind: "path" | "link" | "import" | "split";
  target: string;
  text: string;
}

/** Every reference in a text to a path that moves. */
export function findRefs(file: string, text: string, fm: readonly FileMove[], moves: readonly Move[], movedFrom: (p: string) => string): Ref[] {
  const refs: Ref[] = [];
  const lines = text.split("\n");
  const prefixes = [...new Set([...fm.map((m) => m.from), ...moves.filter((m) => m.from.endsWith("/")).map((m) => m.from)])].sort((a, b) => b.length - a.length);
  lines.forEach((ln, i) => {
    const seen = new Set<string>();
    for (const p of prefixes) {
      if (!ln.includes(p.replace(/\/$/, ""))) continue;
      const re = pathRe(p);
      for (const m of ln.matchAll(re)) {
        if (seen.has(`${m.index}`)) continue;
        seen.add(`${m.index}`);
        refs.push({ file, line: i + 1, kind: "path", target: p, text: ln.trim().slice(0, 110) });
      }
    }
    // Quoted segments of a path (join(root, "docs", "safety")): cannot be rewritten safely, so they are listed for a person.
    for (const m of moves) {
      const segs = m.from.replace(/\/$/, "").split("/");
      if (segs.length < 2) continue;
      const re = new RegExp(segs.map((s) => `["'\`]${esc(s)}["'\`]`).join("\\s*,\\s*"));
      if (re.test(ln)) refs.push({ file, line: i + 1, kind: "split", target: m.from, text: ln.trim().slice(0, 110) });
    }
    if (file.endsWith(".md")) for (const m of ln.matchAll(/\]\(([^)#\s]+)/g)) rel(m[1] as string, "link");
    if (/\.(?:ts|tsx|mts|cts|mjs)$/.test(file)) for (const m of ln.matchAll(/(?:from\s+|import\s*\(\s*|import\s+|new URL\(\s*)["'](\.{1,2}\/[^"']*)["']/g)) rel(m[1] as string, "import");
    function rel(spec: string, kind: "link" | "import"): void {
      if (/^(?:https?:|mailto:)/.test(spec)) return;
      const target = posix.normalize(posix.join(posix.dirname(file), spec));
      const mapped = movedFrom(target);
      if (mapped !== target) refs.push({ file, line: i + 1, kind, target, text: ln.trim().slice(0, 110) });
    }
  });
  return refs;
}

export interface Plan {
  moves: FileMove[];
  /** The moves after deferral: a folder is kept whole only when none of its files is deferred, else it becomes one move per file. */
  effective: Move[];
  deferred: FileMove[];
  collisions: string[];
  tableProblems: string[];
  refs: Ref[];
  /** Files that move or are edited, by class. */
  touched: { path: string; cls: Cls; why: string }[];
  hash: string;
}

export function makePlan(root: string, opts: { phase?: number; includeReferenced?: boolean } = {}): Plan {
  const files = listFiles(root);
  const cp = JSON.parse(readFileSync(join(root, "docs/safety/critical-paths.json"), "utf8")) as CriticalPaths;
  const tableProblems = checkMoves(MOVES);
  const chosen = MOVES.filter((m) => opts.phase === undefined || m.phase === opts.phase);
  let fm = expand(chosen, files);
  for (const m of fm) m.cls = worst(classify(cp, m.from), classify(cp, m.to));
  // First pass: where would everything go, and who writes an old path?
  const map1 = mapper(fm, chosen);
  const wasMoving = new Set(fm.map((m) => m.from));
  const texts = new Map<string, string>();
  for (const f of files) if (isText(f) && !NO_REWRITE(f)) texts.set(f, readFileSync(join(root, f), "utf8"));
  const refs: Ref[] = [];
  for (const [f, t] of texts) refs.push(...findRefs(f, t, fm, chosen, map1));
  for (const m of fm) {
    m.referencedFrom = [...new Set(refs.filter((r) => r.kind !== "split" && (r.target === m.from || m.from.startsWith(r.target)) && r.file !== m.from && classify(cp, r.file) !== "C").map((r) => r.file))].sort();
  }
  let deferred: FileMove[] = [];
  if (!opts.includeReferenced) {
    const own = chosen.filter((m) => fm.some((f) => f.referencedFrom.length > 0 && (m.from.endsWith("/") ? f.from.startsWith(m.from) : f.from === m.from)));
    const groups = new Set(own.map((m) => m.group).filter(Boolean));
    const blocked = chosen.filter((m) => own.includes(m) || (m.group !== undefined && groups.has(m.group)));
    const inBlocked = (f: FileMove): boolean => blocked.some((m) => (m.from.endsWith("/") ? f.from.startsWith(m.from) : f.from === m.from));
    deferred = fm.filter(inBlocked);
    fm = fm.filter((f) => !inBlocked(f));
  }
  const effective = effectiveMoves(chosen, fm);
  const map2 = mapper(fm, effective);
  const finalRefs: Ref[] = [];
  for (const [f, t] of texts) finalRefs.push(...findRefs(f, t, fm, effective, map2));
  const collisions: string[] = [];
  const have = new Set(files);
  const moving = wasMoving;
  const targets = new Map<string, string>();
  for (const m of fm) {
    if (have.has(m.to) && !moving.has(m.to)) collisions.push(`${m.to} already exists (target of ${m.from})`);
    const prev = targets.get(m.to);
    if (prev) collisions.push(`${m.to} is the target of both ${prev} and ${m.from}`);
    targets.set(m.to, m.from);
  }
  const touched = new Map<string, { path: string; cls: Cls; why: string }>();
  for (const m of fm) if (m.cls !== "C") touched.set(m.from, { path: m.from, cls: "A", why: "renamed (a rename of a class A or B file is class A)" });
  for (const r of finalRefs) {
    if (r.kind === "split") continue;
    const c = classify(cp, r.file);
    if (c !== "C" && !touched.has(r.file)) touched.set(r.file, { path: r.file, cls: c, why: "text edited to follow a move" });
  }
  return { moves: fm, effective, deferred, collisions, tableProblems, refs: finalRefs, touched: [...touched.values()].sort((a, b) => a.path.localeCompare(b.path)), hash: tableHash(fm) };
}

/** A folder moves whole or not at all: if one file in it is deferred, the whole folder is. This keeps a folder from ending up split in two places. */
export function effectiveMoves(chosen: readonly Move[], moving: readonly FileMove[]): Move[] {
  return chosen.filter((m) => moving.some((f) => (m.from.endsWith("/") ? f.from.startsWith(m.from) : f.from === m.from)));
}

function worst(a: Cls, b: Cls): Cls {
  const rank = { A: 3, B: 2, C: 1 } as const;
  return rank[a] >= rank[b] ? a : b;
}

/** The file-by-file table, in markdown. */
export function renderTable(fm: readonly FileMove[], deferred: readonly FileMove[] = []): string {
  const rows = ["| Old path | New path | Class | Why |", "|---|---|---|---|"];
  for (const m of fm) rows.push(`| \`${m.from}\` | \`${m.to}\` | ${m.cls} | ${m.why} |`);
  for (const m of deferred) {
    const why = m.referencedFrom.length
      ? `written in ${m.referencedFrom.slice(0, 3).map((f) => `\`${f}\``).join(", ")}${m.referencedFrom.length > 3 ? ` and ${m.referencedFrom.length - 3} more` : ""}; a reviewed change must edit those first`
      : "stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all";
    rows.push(`| \`${m.from}\` | stays for now | ${m.cls} | ${why} |`);
  }
  return rows.join("\n");
}

export function renderReport(p: Plan, root: string, today: string): string {
  const byKind = (k: Ref["kind"]): Ref[] => p.refs.filter((r) => r.kind === k);
  const out: string[] = [];
  out.push(`# Repo restructure: dry-run report`, "", `Date: ${today}. Nothing was changed. Table hash: \`${p.hash}\`.`, "");
  out.push("## Summary", "");
  out.push(`- Files that would move: ${p.moves.length} (class A or B: ${p.moves.filter((m) => m.cls !== "C").length}).`);
  out.push(`- Deferred (an old path is written in a class A or B file): ${p.deferred.length}.`);
  out.push(`- References to rewrite: ${byKind("link").length} markdown links, ${byKind("import").length} relative imports, ${byKind("path").length} written paths.`);
  out.push(`- For a person to check (path split into quoted pieces): ${byKind("split").length}.`);
  out.push(`- Class A or B files that move or are edited, so the safety hash changes: ${p.touched.length}.`);
  out.push(`- Collisions: ${p.collisions.length}. Table problems: ${p.tableProblems.length}.`, "");
  if (p.tableProblems.length) out.push("## Table problems", "", ...p.tableProblems.map((x) => `- ${x}`), "");
  if (p.collisions.length) out.push("## Collisions", "", ...p.collisions.map((x) => `- ${x}`), "");
  out.push("## Move table", "", renderTable(p.moves, p.deferred), "");
  out.push("## Safety hash inputs that change", "", p.touched.length ? "The review record is bound to the exact files and contents of every changed class A or B file. These all change, so any record written before the move is void and a new one is needed." : "None.", "");
  for (const t of p.touched) out.push(`- ${t.cls} \`${t.path}\`: ${t.why}`);
  out.push("");
  const ref = (title: string, rs: Ref[]): void => {
    out.push(`## ${title} (${rs.length})`, "");
    for (const r of rs.slice(0, 400)) out.push(`- \`${r.file}:${r.line}\` -> \`${r.target}\``);
    if (rs.length > 400) out.push(`- and ${rs.length - 400} more`);
    out.push("");
  };
  ref("Markdown links that would be rewritten", byKind("link"));
  ref("Relative imports that would be rewritten", byKind("import"));
  ref("Written paths that would be rewritten", byKind("path"));
  ref("Paths split into pieces: a person must check these by hand", byKind("split"));
  void root;
  return out.join("\n");
}

// ---------- the real move (never run by CI or by tests on this repository) ----------

export function rewriteText(file: string, oldFile: string, text: string, map: (p: string) => string, fm: readonly FileMove[], moves: readonly Move[]): string {
  let t = text;
  const relNew = (spec: string): string => {
    const target = posix.normalize(posix.join(posix.dirname(oldFile), spec));
    const mapped = map(target);
    if (mapped === target && file === oldFile) return spec;
    let r = posix.relative(posix.dirname(file), mapped);
    if (!r.startsWith(".") && spec.startsWith(".")) r = "./" + r;
    if (spec.endsWith("/") && !r.endsWith("/")) r += "/";
    return r;
  };
  if (file.endsWith(".md")) t = t.replace(/\]\(([^)#\s]+)/g, (all, spec: string) => (/^(?:https?:|mailto:)/.test(spec) ? all : `](${relNew(spec)}`));
  if (/\.(?:ts|tsx|mts|cts|mjs)$/.test(file)) t = t.replace(/((?:from\s+|import\s*\(\s*|import\s+|new URL\(\s*)["'])(\.{1,2}\/[^"']*)(["'])/g, (_a, pre: string, spec: string, post: string) => `${pre}${relNew(spec)}${post}`);
  const prefixes = [...new Set([...fm.map((m) => m.from), ...moves.filter((m) => m.from.endsWith("/")).map((m) => m.from)])].sort((a, b) => b.length - a.length);
  for (const p of prefixes) {
    const to = map(p.endsWith("/") ? p.slice(0, -1) : p) + (p.endsWith("/") ? "/" : "");
    if (to === p) continue;
    t = t.replace(pathRe(p), to);
  }
  return t;
}

export function execute(root: string, opts: { phase?: number; includeReferenced?: boolean; confirm?: string }): string[] {
  const log: string[] = [];
  const plan = makePlan(root, opts);
  if (plan.tableProblems.length) throw new Error(`the table has problems: ${plan.tableProblems.join("; ")}`);
  if (plan.collisions.length) throw new Error(`collisions: ${plan.collisions.join("; ")}`);
  if (opts.confirm !== plan.hash) throw new Error(`--confirm must be ${plan.hash} (the hash the dry run printed for this table). Got ${opts.confirm ?? "nothing"}`);
  if (git(root, ["status", "--porcelain"]).trim() !== "") throw new Error("the working tree is not clean");
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  if (branch === "main" || branch === "master" || branch === "HEAD") throw new Error(`refusing to move files on "${branch}": make a branch first`);
  const chosen = plan.effective;
  const map = mapper(plan.moves, chosen);
  const oldOf = new Map(plan.moves.map((m) => [m.to, m.from]));
  for (const m of plan.moves) {
    mkdirSync(dirname(join(root, m.to)), { recursive: true });
    git(root, ["mv", m.from, m.to]);
    log.push(`moved ${m.from} -> ${m.to}`);
  }
  for (const f of listFiles(root)) {
    if (!isText(f) || NO_REWRITE(f) && !oldOf.has(f)) continue;
    if (f.startsWith("docs/safety/reviews/") || f === "CHANGELOG.md") continue;
    const old = oldOf.get(f) ?? f;
    const text = readFileSync(join(root, f), "utf8");
    const next = rewriteText(f, old, text, map, plan.moves, chosen);
    if (next !== text) {
      writeFileSync(join(root, f), next);
      log.push(`rewrote references in ${f}`);
    }
  }
  log.push("Done. Nothing is committed. Now run, in this order: pnpm typecheck, pnpm test, python3 scripts/check_links.py, pnpm safety, then ask for a new review record.");
  return log;
}

export function main(argv: string[], cwd: string, now: Date = new Date()): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const flag = (n: string): string | undefined => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const phaseText = flag("--phase");
  const phase = phaseText === undefined ? undefined : Number(phaseText);
  if (phaseText !== undefined && ![1, 2].includes(phase as number)) {
    console.log("--phase must be 1 or 2");
    return 2;
  }
  const target = cwd === "" ? root : resolve(cwd);
  const includeReferenced = argv.includes("--include-referenced");
  if (argv.includes("--table")) {
    const p = makePlan(target, { phase, includeReferenced });
    console.log(renderTable(p.moves, p.deferred));
    return 0;
  }
  if (argv.includes("--dry-run")) {
    const p = makePlan(target, { phase, includeReferenced });
    const report = renderReport(p, target, now.toISOString().slice(0, 10));
    const out = flag("--out");
    // The report goes outside the repository. Without this, --out could overwrite a tracked file, and a dry run must write nothing in the repository.
    if (out && (resolve(out) === target || resolve(out).startsWith(target + "/"))) {
      console.log("REFUSED: --out must name a file outside the repository (for example in the temp folder)");
      return 2;
    }
    if (out) {
      mkdirSync(dirname(resolve(out)), { recursive: true });
      writeFileSync(resolve(out), report);
    }
    console.log(`dry run: ${p.moves.length} file(s) would move, ${p.deferred.length} deferred, ${p.refs.length} reference(s) to follow, ${p.touched.length} class A or B file(s) change, ${p.collisions.length} collision(s)`);
    console.log(`table hash: ${p.hash}`);
    if (out) console.log(`report written to ${resolve(out)}`);
    return p.collisions.length || p.tableProblems.length ? 1 : 0;
  }
  if (argv.includes("--execute")) {
    try {
      for (const l of execute(target, { phase, includeReferenced, confirm: flag("--confirm") })) console.log(l);
      return 0;
    } catch (e) {
      console.log(`REFUSED: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
  }
  console.log("usage: node scripts/repo-restructure.ts --dry-run [--phase 1|2] [--out report.md] | --table [--phase N] | --execute --confirm <hash>\nRead docs/design/repo-restructure-plan.md first. --execute has not been run on this repository.");
  return 2;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = main(process.argv.slice(2), "");
