/**
 * Shared helpers for the safety gate, the golden-wire check and the mutation check.
 * Plain Node, no dependencies. Everything here fails closed: a thing that cannot be read is a finding, never a pass.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { testCalls } from "./lex.ts";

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
  /** True when the files at the merge base can be read. The ratchet checks (nothing may loosen unnamed) need it. */
  hasBase: boolean;
  /** The file as it was at the merge base, or undefined when it did not exist there. */
  readBase(path: string): string | undefined;
  /** Repository-relative file list at the merge base. */
  baseFiles: readonly string[];
  /** Every file git tracks, node_modules included (the walk skips those folders). Falls back to `files` when absent. */
  tracked?: readonly string[];
  /** Set only for a push to main: the pushed range as one view per first-parent commit, oldest first. Empty when the range cannot be split that way. */
  pushSteps?(): PushStep[];
}

/** One first-parent commit of a push to main (usually one merged pull request), seen against its first parent. */
export interface PushStep {
  commit: string;
  /** reviewNames are the review records this commit added or changed. */
  ctx: Ctx;
  /** The critical_files_sha256 of every review record in the history before this commit, deleted and overwritten ones included. */
  usedHashes: readonly string[];
  /** How many parents the commit has. */
  parents: number;
  /** For a merge of two parents: the changed paths whose content is not what git's own merge of those parents gives. */
  handMerged: readonly string[];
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

/**
 * The first key written twice inside one JSON object, or undefined. Small recursive reader over text already known to be valid JSON,
 * so it never has to deal with bad input.
 */
export function duplicateKey(text: string): string | undefined {
  let i = 0;
  const ws = (): void => {
    while (i < text.length && /\s/.test(text[i] as string)) i++;
  };
  const str = (): string => {
    const start = i++;
    while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const value = (): string | undefined => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const seen = new Set<string>();
      ws();
      if (text[i] === "}") return void i++;
      for (;;) {
        ws();
        const k = str();
        if (seen.has(k)) return k;
        seen.add(k);
        ws();
        i++; // the colon
        const d = value();
        if (d) return d;
        ws();
        if (text[i++] === "}") return undefined;
      }
    }
    if (c === "[") {
      i++;
      ws();
      if (text[i] === "]") return void i++;
      for (;;) {
        const d = value();
        if (d) return d;
        ws();
        if (text[i++] === "]") return undefined;
      }
    }
    if (c === '"') return void str();
    while (i < text.length && !/[,\]}\s]/.test(text[i] as string)) i++;
    return undefined;
  };
  return value();
}

export function parseJson<T>(ctx: Ctx, path: string, out: Finding[], check: string): T | undefined {
  if (!ctx.exists(path)) {
    out.push({ check, message: `${path} is missing` });
    return undefined;
  }
  try {
    const text = ctx.read(path);
    const parsed = JSON.parse(text) as T;
    // JSON.parse keeps the last copy of a repeated key; a person reading the file sees the first. Refuse the file rather than pick one.
    const dup = duplicateKey(text);
    if (dup) {
      out.push({ check, message: `${path} has the key ${JSON.stringify(dup)} written twice in one object. A reader and the gate could see different values` });
      return undefined;
    }
    return parsed;
  } catch (e) {
    out.push({ check, message: `${path} is not valid JSON: ${(e as Error).message}` });
    return undefined;
  }
}

/**
 * Where a test file lives, exactly as far as the test runner looks: packages/<pkg>/test/<name>.test.ts, one level only
 * (node --test "packages/STAR/test/STAR.test.ts"). A test file anywhere else is never run, so it can prove nothing: see isStrayTestFile.
 */
export const isTestFile = (p: string): boolean => /^packages\/[^/]+\/test\/[^/]+\.test\.ts$/.test(p);
/** A file that looks like a test but sits where the runner does not look. It would never run. */
export const isStrayTestFile = (p: string): boolean => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(p) && !isTestFile(p);
const CODE_EXT = /\.(?:ts|tsx|cts|mts|js|jsx|mjs|cjs)$/;
const NOT_SOURCE_DIR = /(?:^|\/)node_modules\/|^packages\/[^/]+\/(?:dist|dist-pro|public|test)\//;
/** Production code, anywhere in the repository that can run: every package and the root scripts. Not tests, not generated output. */
export const isSource = (p: string): boolean => (p.startsWith("packages/") || p.startsWith("scripts/")) && CODE_EXT.test(p) && !NOT_SOURCE_DIR.test(p) && !isStrayTestFile(p);

export interface TestTitle {
  file: string;
  title: string;
}

/**
 * Every test("..."), it("..."), describe("...") title in a test file, as written (template text is kept raw). Found by the lexer,
 * so a call inside a comment or a string is not a test, and a skipped or to-do test (test.skip, test.todo) is not a title either.
 */
export function testTitles(file: string, text: string): TestTitle[] {
  return testCalls(text)
    .filter((c) => !c.mods.some((m) => m === "skip" || m === "todo"))
    .map((c) => ({ file, title: c.title }));
}

export const tagsOf = (title: string): string[] => [...title.matchAll(/\[(SR-\d{3})\]/g)].map((m) => m[1] as string);

// ---------- real-disk context ----------

/** Only generated or local-only folders are skipped, and only where they really are: a folder named "dist" inside src is source. */
const skipPath = (rel: string): boolean => /(?:^|\/)(?:node_modules|\.git)$/.test(rel) || rel === "_to_delete" || rel === ".claude" || /^packages\/[^/]+\/(?:dist|dist-pro)$/.test(rel);

export function walk(root: string, dir = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(root, dir))) {
    const rel = dir ? `${dir}/${name}` : name;
    if (skipPath(rel)) continue;
    const st = statSync(join(root, rel));
    if (st.isDirectory()) out.push(...walk(root, rel));
    else out.push(rel);
  }
  return out;
}

const git = (root: string, args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });

export function realCtx(root: string, env: Readonly<Record<string, string | undefined>> = process.env, opts: { base?: string; today?: string } = {}): Ctx {
  const files = walk(root).map((p) => p.split(sep).join("/")).sort();
  let baseFiles: string[] = [];
  let baseSha = "";
  const base = opts.base ?? env.SAFETY_BASE ?? "origin/main";
  const changed: Changed[] = [];
  const authors: string[] = [];
  let diffError: string | undefined;
  let branch = "";
  try {
    branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    if (/^0+$/.test(base)) throw new Error("the base is the all-zero commit id (a first push): there is nothing to compare with");
    const mb = git(root, ["merge-base", base, "HEAD"]).trim();
    baseSha = mb;
    baseFiles = git(root, ["ls-tree", "-r", "--name-only", mb]).split("\n").filter((x) => x.trim());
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
    // On a pull request an empty change means the base is wrong (the base is the head), not that nothing changed.
    if (env.GITHUB_EVENT_NAME === "pull_request" && changed.length === 0) throw new Error("this is a pull request and the change against the base is empty, so the base ref is wrong");
  } catch (e) {
    diffError = `cannot compute the change against ${base}: ${(e as Error).message.split("\n")[0]}. Fetch it, or set SAFETY_BASE.`;
  }
  const readBase = (p: string): string | undefined => {
    if (!baseSha || !baseFiles.includes(p)) return undefined;
    return git(root, ["show", `${baseSha}:${p}`]);
  };
  const reviewNames: string[] = [];
  const add = (n: string | undefined): void => {
    if (n && n !== "HEAD") reviewNames.push(n.replace(/[^A-Za-z0-9._-]+/g, "-"));
  };
  add(env.SAFETY_REVIEW);
  add(env.GITHUB_HEAD_REF);
  const pr = /^refs\/pull\/(\d+)\//.exec(env.GITHUB_REF ?? "");
  if (pr) add(`pr-${pr[1]}`);
  add(branch);
  // A push to main carries merged pull requests, whose records are named after their branches, not after main.
  const pushed = !diffError && env.GITHUB_EVENT_NAME === "push" && env.GITHUB_REF === "refs/heads/main" && /^[0-9a-f]{40}$/.test(base);
  const today = opts.today ?? env.SAFETY_TODAY ?? new Date().toISOString().slice(0, 10);
  return {
    ...(pushed ? { pushSteps: (): PushStep[] => pushSteps(root, base, env, today) } : {}),
    files,
    read: (p) => readFileSync(join(root, p), "utf8"),
    exists: (p) => existsSync(join(root, p)),
    changed,
    env,
    today,
    reviewNames,
    authors,
    tracked: ((): string[] | undefined => {
      try {
        return git(root, ["ls-files"]).split("\n").filter((x) => x.trim());
      } catch {
        return undefined;
      }
    })(),
    hasBase: !diffError && baseSha !== "",
    readBase,
    baseFiles,
    ...(diffError ? { diffError } : {}),
  };
}

/** The hash a record carries, read as JSON so that an escaped key counts too. Empty when the text is not a record. */
function recordHash(text: string): string {
  try {
    const v = (JSON.parse(text) as { critical_files_sha256?: unknown } | null)?.critical_files_sha256;
    return typeof v === "string" ? v : "";
  } catch {
    return "";
  }
}

/**
 * The pushed range `before..HEAD` split into its first-parent commits, everything read from git objects. Gives nothing, so no step
 * can pass, unless the working tree is clean and the first-parent line of HEAD goes back exactly to `before` (not after a forced push,
 * and not when the old main was merged in as a second parent).
 */
function pushSteps(root: string, before: string, env: Readonly<Record<string, string | undefined>>, today: string): PushStep[] {
  const z = (args: string[]): string[] => git(root, args).split("\0").filter((x) => x.length > 0);
  if (git(root, ["status", "--porcelain"]).trim()) return [];
  const chain = git(root, ["rev-list", "--first-parent", "--reverse", "--parents", `${before}..HEAD`]).split("\n").filter((x) => x).map((l) => l.split(" "));
  if (chain.length === 0 || chain[0]?.[1] !== before || chain.some((c, i) => i > 0 && c[1] !== chain[i - 1]?.[0])) return [];
  const cache = new Map<string, string>();
  const show = (sha: string, p: string): string => {
    const key = `${sha}:${p}`;
    let v = cache.get(key);
    if (v === undefined) cache.set(key, (v = git(root, ["show", key])));
    return v;
  };
  const list = (sha: string): string[] => z(["ls-tree", "-r", "-z", "--name-only", sha]);
  const isRecord = (p: string): boolean => p.startsWith(REVIEW_DIR) && /^[A-Za-z0-9._-]+\.json$/.test(p.slice(REVIEW_DIR.length)) && p !== `${REVIEW_DIR}_template.json`;
  // Every version of every record that was ever there, so that deleting or overwriting one does not make its hash new again.
  const blobHash = new Map<string, string>();
  const hashesBefore = (up: string): string[] => {
    const raw = git(root, ["log", "--full-history", "-m", "--no-renames", "--no-abbrev", "--raw", "--format=", up, "--", REVIEW_DIR]);
    return [...raw.matchAll(/^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AMT]\t(.+)$/gm)].filter((m) => isRecord(m[2] as string)).map((m) => {
      const id = m[1] as string;
      let v = blobHash.get(id);
      if (v === undefined) blobHash.set(id, (v = recordHash(git(root, ["cat-file", "blob", id]))));
      return v;
    });
  };
  // Git's own merge of the two parents, as a tree. It exits 1 on a conflict and still names the tree (with the conflict marks in it).
  const autoMerge = (a: string, b: string): string => {
    try {
      return git(root, ["merge-tree", "--write-tree", "--no-messages", a, b]).split("\n")[0] as string;
    } catch (e) {
      const x = e as { status?: number; stdout?: string };
      if (x.status !== 1 || !x.stdout) throw e;
      return x.stdout.split("\n")[0] as string;
    }
  };
  return chain.map(([commit, parent, second, ...more]) => {
    const sha = commit as string;
    const up = parent as string;
    const files = list(sha);
    const baseFiles = list(up);
    const present = new Set(files);
    const atBase = new Set(baseFiles);
    const changed: Changed[] = [];
    const parts = z(["diff", "--name-status", "-z", "-M", up, sha]);
    for (let i = 0; i < parts.length; ) {
      const st = (parts[i++] as string)[0];
      const a = parts[i++] as string;
      if (st === "R") changed.push({ status: "R", path: parts[i++] as string, oldPath: a });
      else changed.push({ status: st === "D" || st === "A" ? st : "M", path: a });
    }
    const usedHashes = hashesBefore(up);
    const parents = second === undefined ? 1 : 2 + more.length;
    let handMerged: string[] = [];
    if (parents === 2) {
      const differs = new Set(z(["diff", "--name-only", "--no-renames", "-z", autoMerge(up, second as string), sha]));
      handMerged = changed.flatMap((c) => (c.oldPath === undefined ? [c.path] : [c.oldPath, c.path])).filter((p) => differs.has(p));
    }
    const ctx: Ctx = {
      files,
      read: (p) => {
        if (!present.has(p)) throw new Error(`no such file in ${sha}: ${p}`);
        return show(sha, p);
      },
      exists: (p) => present.has(p),
      changed,
      env,
      today,
      reviewNames: changed.filter((c) => c.status !== "D" && isRecord(c.path)).map((c) => c.path.slice(REVIEW_DIR.length, -".json".length)),
      authors: git(root, ["log", "--format=%an%n%ae%n%cn%n%ce", `${up}..${sha}`]).split("\n").map((a) => a.trim()).filter((a) => a),
      hasBase: true,
      readBase: (p) => (atBase.has(p) ? show(up, p) : undefined),
      baseFiles,
    };
    return { commit: sha, ctx, usedHashes, parents, handMerged };
  });
}

/** A base repository for the tests of the gate: what main looked like. With it, the ratchet checks run. */
export function withBase(ctx: Ctx, base: Record<string, string>): Ctx {
  return { ...ctx, hasBase: true, readBase: (p) => base[p], baseFiles: Object.keys(base).sort() };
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
    hasBase: false,
    readBase: () => undefined,
    baseFiles: [],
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
