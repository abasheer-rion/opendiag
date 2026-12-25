/**
 * Shared helpers for the safety gate, the golden-wire check and the mutation check.
 * Plain Node, no dependencies. Everything here fails closed: a thing that cannot be read is a finding, never a pass.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";

export type Cls = "A" | "B" | "C";
export interface Finding {
  /** Stable code of the check, e.g. TRACE, CRIT, SCAN-FRAME. */
  check: string;
  message: string;
}
export interface Changed {
  /** A added, M modified, D deleted, R renamed (path is the new name, oldPath the old one). */
  status: "A" | "M" | "D" | "R";
  path: string;
  oldPath?: string;
}

/** Everything a check may look at. A real run reads the disk and git; a test passes an in-memory fixture. */
export interface Ctx {
  /** Repository-relative file list, forward slashes. */
  files: readonly string[];
  read(path: string): string;
  exists(path: string): boolean;
  changed: readonly Changed[];
  env: Readonly<Record<string, string | undefined>>;
  /** YYYY-MM-DD. */
  today: string;
  /** Names a review record may carry: branch name, pull request number. */
  reviewNames: readonly string[];
  /** Commit authors (names and e-mails) in the range under review. */
  authors: readonly string[];
  /** Set when the diff could not be computed. A critical-path rule cannot be judged, so the gate fails. */
  diffError?: string;
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export function toRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

export interface CriticalPaths {
  paths: { class: "A" | "B"; glob: string; why: string }[];
  default_class: string;
}

/** The evidence directory is never a critical path itself: a review record cannot need a review record. */
export const REVIEW_DIR = "docs/safety/reviews/";

export function classify(cp: CriticalPaths, path: string): Cls {
  if (path.startsWith(REVIEW_DIR)) return "C";
  const hits = cp.paths.filter((p) => toRegExp(p.glob).test(path)).map((p) => p.class);
  if (hits.includes("A")) return "A";
  if (hits.includes("B")) return "B";
  return "C";
}

/** The class of a whole change: the highest class of any file. A delete or rename of an A or B file is class A. */
export function classifyChange(cp: CriticalPaths, changed: readonly Changed[]): { cls: Cls; files: { path: string; cls: Cls }[] } {
  const files: { path: string; cls: Cls }[] = [];
  let top: Cls = "C";
  const rank = { A: 3, B: 2, C: 1 } as const;
  for (const c of changed) {
    let cls = classify(cp, c.path);
    if (c.oldPath !== undefined) {
      const o = classify(cp, c.oldPath);
      if (rank[o] > rank[cls]) cls = o;
    }
    if ((c.status === "D" || c.status === "R") && cls !== "C") cls = "A";
    files.push({ path: c.path, cls });
    if (rank[cls] > rank[top]) top = cls;
  }
  return { cls: top, files };
}

export function parseJson<T>(ctx: Ctx, path: string, out: Finding[], check: string): T | undefined {
  if (!ctx.exists(path)) {
    out.push({ check, message: `${path} is missing` });
    return undefined;
  }
  try {
    return JSON.parse(ctx.read(path)) as T;
  } catch (e) {
    out.push({ check, message: `${path} is not valid JSON: ${(e as Error).message}` });
    return undefined;
  }
}

/** Where a test file lives: packages/<pkg>/test/*.test.ts. */
export const isTestFile = (p: string): boolean => /^packages\/[^/]+\/test\/.*\.test\.ts$/.test(p);
/** Production source: not a test, not generated output. */
export const isSource = (p: string): boolean => /^packages\/[^/]+\/(?:src|scripts)\/.*\.(?:ts|tsx|cts)$/.test(p) && !/\/(?:dist|dist-pro|node_modules)\//.test(p);

export interface TestTitle {
  file: string;
  title: string;
}

/** Every test("..."), it("..."), describe("...") title in a test file, as written (template text is kept raw). */
export function testTitles(file: string, text: string): TestTitle[] {
  const re = /\b(?:test|it|describe|suite)\s*(?:\.\s*\w+)*\s*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  const out: TestTitle[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ file, title: m[2] as string });
  return out;
}

export const tagsOf = (title: string): string[] => [...title.matchAll(/\[(SR-\d{3})\]/g)].map((m) => m[1] as string);

// ---------- real-disk context ----------

const SKIP_DIRS = new Set(["node_modules", ".git", "_to_delete", "dist", "dist-pro", ".claude"]);

export function walk(root: string, dir = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(root, dir))) {
    if (SKIP_DIRS.has(name)) continue;
    const rel = dir ? `${dir}/${name}` : name;
    const st = statSync(join(root, rel));
    if (st.isDirectory()) out.push(...walk(root, rel));
    else out.push(rel);
  }
  return out;
}

const git = (root: string, args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });

export function realCtx(root: string, env: Readonly<Record<string, string | undefined>> = process.env, opts: { base?: string; today?: string } = {}): Ctx {
  const files = walk(root).map((p) => p.split(sep).join("/")).sort();
  const base = opts.base ?? env.SAFETY_BASE ?? "origin/main";
  const changed: Changed[] = [];
  const authors: string[] = [];
  let diffError: string | undefined;
  let branch = "";
  try {
    branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    const mb = git(root, ["merge-base", base, "HEAD"]).trim();
    // Working tree against the merge base: committed, staged and unstaged changes all count.
    for (const line of git(root, ["diff", "--name-status", "-M", mb]).split("\n")) {
      if (!line.trim()) continue;
      const [st, a, b] = line.split("\t") as [string, string, string | undefined];
      if (st.startsWith("R") && b) changed.push({ status: "R", path: b, oldPath: a });
      else if (st.startsWith("D")) changed.push({ status: "D", path: a });
      else if (st.startsWith("A")) changed.push({ status: "A", path: a });
      else changed.push({ status: "M", path: a });
    }
    // New files that are not added yet.
    for (const p of git(root, ["ls-files", "--others", "--exclude-standard"]).split("\n")) {
      if (p.trim() && !p.startsWith("_to_delete/") && !p.startsWith(".claude/") && !changed.some((c) => c.path === p)) changed.push({ status: "A", path: p });
    }
    for (const a of git(root, ["log", "--format=%an%n%ae%n%cn%n%ce", `${mb}..HEAD`]).split("\n")) if (a.trim()) authors.push(a.trim());
  } catch (e) {
    diffError = `cannot compute the change against ${base}: ${(e as Error).message.split("\n")[0]}. Fetch it, or set SAFETY_BASE.`;
  }
  const reviewNames: string[] = [];
  const add = (n: string | undefined): void => {
    if (n && n !== "HEAD") reviewNames.push(n.replace(/[^A-Za-z0-9._-]+/g, "-"));
  };
  add(env.SAFETY_REVIEW);
  add(env.GITHUB_HEAD_REF);
  const pr = /^refs\/pull\/(\d+)\//.exec(env.GITHUB_REF ?? "");
  if (pr) add(`pr-${pr[1]}`);
  add(branch);
  return {
    files,
    read: (p) => readFileSync(join(root, p), "utf8"),
    exists: (p) => existsSync(join(root, p)),
    changed,
    env,
    today: opts.today ?? env.SAFETY_TODAY ?? new Date().toISOString().slice(0, 10),
    reviewNames,
    authors,
    ...(diffError ? { diffError } : {}),
  };
}

/** An in-memory repository, for the tests of the gate itself. */
export function memCtx(files: Record<string, string>, extra: Partial<Ctx> = {}): Ctx {
  return {
    files: Object.keys(files).sort(),
    read: (p) => {
      const v = files[p];
      if (v === undefined) throw new Error(`no such file: ${p}`);
      return v;
    },
    exists: (p) => p in files,
    changed: [],
    env: {},
    today: "2026-12-24",
    reviewNames: ["feature-x"],
    authors: ["Builder One"],
    ...extra,
  };
}

/** Day arithmetic on YYYY-MM-DD, with no time zone. NaN when the text is not a real date. */
export function dayNumber(s: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return Number.NaN;
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) return Number.NaN;
  return Math.round(t / 86_400_000);
}
