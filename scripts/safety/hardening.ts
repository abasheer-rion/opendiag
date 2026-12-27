/**
 * Checks that exist because the gate was attacked (docs/safety/RED-TEAM.md has the attack list). Each one closes a way a
 * dangerous change got past the first version of the gate. Same rules as checks.ts: pure functions of a `Ctx`, a missing or
 * malformed input is a finding, and a check that crashes is a failed check.
 *
 *   testQuality     a test that carries [SR-nnn] must run, must assert something about a guard, and must not be skippable
 *   loosening       nothing may get weaker unnamed: a removed test, a lowered status, a new waiver, a wider list
 *   workflows       the CI files (readable as YAML), the test script and the config files that decide what runs
 *   arming          who may call the code that arms a link
 *   reviewer        who may review: a registered identity that did not author a commit
 */
import { dirname, posix } from "node:path";
import { mask, maskKeep, matching, testCalls } from "./lex.ts";
import type { TestCall } from "./lex.ts";
import { classify, dayNumber, isSource, isStrayTestFile, isTestFile, parseJson, sha256, tagsOf } from "./lib.ts";
import type { Ctx, CriticalPaths, Finding } from "./lib.ts";

const f = (check: string, message: string): Finding => ({ check, message });
const lineOf = (text: string, idx: number): number => text.slice(0, idx).split("\n").length;
/** First match of a regular expression, or undefined. */
const first = (re: RegExp, text: string): RegExpExecArray | undefined => re.exec(text) ?? undefined;

export const HARDENING = {
  reviewers: "docs/safety/reviewers.json",
  ciContract: "docs/safety/ci-contract.json",
} as const;

// ---------- per-context cache ----------

const cache = new WeakMap<Ctx, Map<string, unknown>>();
function memo<T>(ctx: Ctx, key: string, make: () => T): T {
  let m = cache.get(ctx);
  if (!m) cache.set(ctx, (m = new Map()));
  if (!m.has(key)) m.set(key, make());
  return m.get(key) as T;
}

export const callsOf = (ctx: Ctx, file: string): TestCall[] => memo(ctx, `calls:${file}`, () => testCalls(ctx.read(file)));

/** Test files that carry a requirement tag in any test title. */
export const taggedTestFiles = (ctx: Ctx): string[] =>
  memo(ctx, "tagged", () => ctx.files.filter((p) => isTestFile(p) && callsOf(ctx, p).some((c) => tagsOf(c.title).length > 0)));

// ---------- who counts as a guard test ----------

const tryParse = (text: string | undefined): unknown => {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * Test files that prove a guard: every file a requirement or a mutant cites (at the base or in the change), and every file with
 * a tagged test. A change to one is class B at least, so a test cannot be weakened outside review. Base and head are both
 * read, so removing the citation in the same change does not hide the file.
 */
export function guardedTestFiles(ctx: Ctx): Set<string> {
  return memo(ctx, "guardedTests", () => {
    const out = new Set<string>(taggedTestFiles(ctx));
    const add = (text: string | undefined): void => {
      const rq = tryParse(text) as { requirements?: { tests?: unknown }[] } | undefined;
      for (const r of rq?.requirements ?? []) for (const t of Array.isArray(r.tests) ? r.tests : []) if (typeof t === "string") out.add(t.split("::")[0] as string);
    };
    const addM = (text: string | undefined): void => {
      const mf = tryParse(text) as { mutants?: { tests?: unknown }[] } | undefined;
      for (const m of mf?.mutants ?? []) for (const t of Array.isArray(m.tests) ? m.tests : []) if (typeof t === "string") out.add(t);
    };
    const rp = "docs/safety/requirements.json";
    const mp = "docs/safety/mutants.json";
    add(ctx.exists(rp) ? ctx.read(rp) : undefined);
    addM(ctx.exists(mp) ? ctx.read(mp) : undefined);
    if (ctx.hasBase) {
      add(ctx.readBase(rp));
      addM(ctx.readBase(mp));
      // A test file that carried a tag at the base stays guarded even if the tag was removed in this change.
      for (const p of ctx.baseFiles) {
        if (!isTestFile(p)) continue;
        const t = ctx.readBase(p);
        if (t !== undefined && testCalls(t).some((c) => tagsOf(c.title).length > 0)) out.add(p);
      }
    }
    return out;
  });
}

/** The critical paths plus one exact class B entry for every guard test file. */
export function withGuardedTests(ctx: Ctx, crit: CriticalPaths): CriticalPaths {
  const extra = [...guardedTestFiles(ctx)].sort().map((p) => ({ class: "B" as const, glob: p, why: "a test that proves a guard" }));
  return { ...crit, paths: [...crit.paths, ...extra] };
}

// ---------- test quality ----------

const ASSERT_CALL = /(?<![\w$.])(?:assert(?:\s*\.\s*\w+)*|expect|t\s*\.\s*assert\s*\.\s*\w+)\s*\(/g;
const LITERAL_WORDS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);

/** Every assertion call in masked code, and how many of them can fail (have something other than literals in their arguments). */
export function assertionsIn(masked: string, helpers: ReadonlySet<string> = new Set(), inert: ReadonlySet<string> = new Set()): { count: number; meaningful: number } {
  let count = 0;
  let meaningful = 0;
  const seen: number[] = [];
  const re = new RegExp(ASSERT_CALL.source, "g");
  for (let m = re.exec(masked); m; m = re.exec(masked)) seen.push(m.index + m[0].length - 1);
  for (const h of helpers) {
    const hre = new RegExp(`(?<![\\w$.])${h.replace(/\$/g, "\\$")}\\s*\\(`, "g");
    for (let m = hre.exec(masked); m; m = hre.exec(masked)) seen.push(m.index + m[0].length - 1);
  }
  for (const at of seen) {
    const close = matching(masked, at);
    if (close < 0) continue;
    count++;
    const args = masked.slice(at + 1, close).replace(/\b\d[\w.]*/g, " ");
    const ids = args.match(/[A-Za-z_$][\w$]*/g) ?? [];
    // A literal on one side of || (or ??) decides the answer before the other side is looked at: the assertion cannot fail.
    const shortCircuit = /(?:^|[\s(,!])(?:true|[1-9]\d*)\s*(?:\|\||\?\?)|(?:\|\||\?\?)\s*(?:true|[1-9]\d*)(?![\w$.])/.test(args.replace(/\b(\d)[\w.]*/g, "$1"));
    // Only the bare name of an imported guard (assert.ok(checkFrame)), or its typeof, is always true: the function is there, it was never called.
    const bareGuard = !args.includes(",") && /^\s*(?:!!)?(?:typeof\s+)?[A-Za-z_$][\w$]*\s*$/.test(args) && ids.every((w) => LITERAL_WORDS.has(w) || w === "typeof" || inert.has(w));
    if (!shortCircuit && !bareGuard && ids.some((w) => !LITERAL_WORDS.has(w))) meaningful++;
  }
  return { count, meaningful };
}

/** Bodies (masked) of top-level `function x(` and `const x = (...) =>` in a file. */
function topLevelBodies(masked: string): Map<string, string> {
  const bodies = new Map<string, string>();
  const re = /^(?:export\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)\s*(?:<[^>]*>)?\s*\(|^(?:export\s+)?(?:const|let)\s+([\w$]+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:function\b[^(]*)?\(/gm;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    const name = (m[1] ?? m[2]) as string;
    const open = masked.indexOf("(", m.index + m[0].length - 1);
    const close = open < 0 ? -1 : matching(masked, open);
    if (close < 0) continue;
    let j = close + 1;
    // Skip a return type: a brace that starts a type (after ":" or "|" or "&") is not the body.
    let sawColon = false;
    while (j < masked.length && masked[j] !== ";") {
      if (masked[j] === ":") sawColon = true;
      if (masked[j] === "{") {
        const before = masked.slice(close + 1, j).trimEnd();
        if (sawColon && /[:|&]$/.test(before)) {
          const tEnd = matching(masked, j);
          if (tEnd < 0) break;
          j = tEnd + 1;
          continue;
        }
        break;
      }
      if (masked[j] === "\n" && !sawColon) break;
      j++;
    }
    let end: number;
    if (masked[j] === "{") end = matching(masked, j);
    else {
      end = masked.indexOf(";", close);
      const blank = masked.indexOf("\n\n", close);
      if (end < 0 || (blank >= 0 && blank < end)) end = blank < 0 ? masked.length - 1 : blank;
    }
    bodies.set(name, masked.slice(close, (end < 0 ? masked.length - 1 : end) + 1));
  }
  return bodies;
}

/** Names a test file imports from code that can run in production (or from a test helper that does). */
export function guardImports(ctx: Ctx, file: string, depth = 0): Set<string> {
  const names = new Set<string>();
  const text = maskKeep(ctx.read(file));
  const re = /import\s+(type\s+)?([^"';]*?)\s*from\s*(["'])([^"']+)\3|import\s*\(\s*(["'])([^"']+)\5\s*\)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[1]) continue;
    const spec = (m[4] ?? m[6]) as string;
    let target: string | undefined;
    if (spec.startsWith(".")) target = posix.normalize(posix.join(dirname(file), spec));
    else if (/^@opendiag\/[\w-]+$/.test(spec)) target = `packages/${spec.slice(10)}/src/index.ts`;
    if (!target || !ctx.exists(target)) continue;
    const isHelper = /^packages\/[^/]+\/test\//.test(target) && !isTestFile(target);
    if (isHelper) {
      if (depth >= 2 || guardImports(ctx, target, depth + 1).size === 0) continue;
    } else if (!isSource(target)) continue;
    const clause = (m[2] ?? "").trim();
    if (!clause) {
      names.add("*dynamic*");
      continue;
    }
    for (const part of clause.replace(/\*\s+as\s+([\w$]+)/, "$1,").split(/[{},]/)) {
      const w = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (w && /^[\w$]+$/.test(w)) names.add(w);
    }
  }
  return names;
}

/** Does masked code use one of these names as a variable (not as a property of something else; a spread `...name` counts)? */
const refs = (masked: string, names: ReadonlySet<string>): boolean => {
  for (const n of names) {
    if (n === "*dynamic*") continue;
    const re = new RegExp(`(?<![\\w$])${n.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
    for (let m = re.exec(masked); m; m = re.exec(masked)) {
      const prev = masked[m.index - 1];
      if (prev !== "." || masked.slice(m.index - 3, m.index) === "...") return true;
    }
  }
  return false;
};

/** Word just before the "(" that opens at `open`, e.g. "for", "forEach", "if". */
const wordBefore = (masked: string, open: number): string => /([\w$]+)\s*$/.exec(masked.slice(Math.max(0, open - 40), open))?.[1] ?? "";

/**
 * Is this test call defined only under a condition or inside a function that may never run (an `if`, a function)? A `for` loop
 * or a forEach over a list always runs, so tests made in one are fine. Anything else open around the call is a finding.
 */
function conditionallyDefined(masked: string, calls: TestCall[], c: TestCall): boolean {
  // A one-line condition right before the call: `if (x) test(...)`, `x && test(...)`, `else test(...)`.
  const lead = masked.slice(0, c.start).trimEnd();
  if (/(?:&&|\|\||\?\?|\?|:)$/.test(lead) || /\belse$/.test(lead)) return true;
  if (lead.endsWith(")")) {
    let depth = 0;
    let k = lead.length - 1;
    for (; k >= 0; k--) {
      if (lead[k] === ")") depth++;
      else if (lead[k] === "(" && --depth === 0) break;
    }
    if (k > 0 && /\b(?:if|while)\s*$/.test(lead.slice(0, k))) return true;
  }
  const stack: number[] = [];
  for (let i = 0; i < c.start; i++) {
    const ch = masked[i];
    if (ch === "(" || ch === "{" || ch === "[") stack.push(i);
    else if (ch === ")" || ch === "}" || ch === "]") stack.pop();
  }
  const suites = calls.filter((x) => /^(?:describe|suite)/.test(x.head) && x.start < c.start && x.end > c.start);
  const okOpen = new Set<number>();
  for (const s of suites) {
    const open = masked.indexOf("(", s.start);
    okOpen.add(open);
    const brace = masked.indexOf("{", open);
    if (brace >= 0 && brace < c.start) okOpen.add(brace);
  }
  const loops = new Set(["for", "forEach", "map", "flatMap"]);
  for (const p of stack) {
    if (okOpen.has(p)) continue;
    if (masked[p] === "[") continue;
    if (masked[p] === "(") {
      if (loops.has(wordBefore(masked, p))) continue;
      return true;
    }
    // A brace: the body of a for loop, or the arrow body of a forEach callback.
    let q = p - 1;
    while (q >= 0 && /\s/.test(masked[q] as string)) q--;
    if (masked[q] === ")") {
      let depth = 0;
      let k = q;
      for (; k >= 0; k--) {
        if (masked[k] === ")") depth++;
        else if (masked[k] === "(" && --depth === 0) break;
      }
      if (k >= 0 && wordBefore(masked, k) === "for") continue;
      // (x) => { ... } inside forEach( ... ): the "(" of forEach is itself on the stack and accepted above.
      if (/=>\s*$/.test(masked.slice(Math.max(0, p - 4), p)) && stack.some((o) => o < p && masked[o] === "(" && loops.has(wordBefore(masked, o)))) continue;
      return true;
    }
    if (masked[q] === ">" && masked[q - 1] === "=") {
      if (stack.some((o) => o < p && masked[o] === "(" && loops.has(wordBefore(masked, o)))) continue;
      return true;
    }
    return true;
  }
  return false;
}

/** A bare `return` or `throw` before the first assertion at the top of the body: the assertions below it may never run. */
function earlyExit(masked: string): boolean {
  const open = masked.indexOf("{");
  if (open < 0) return false;
  const m = first(new RegExp(ASSERT_CALL.source), masked);
  const stop = m ? m.index : masked.length;
  let depth = 0;
  for (let i = open; i < stop; i++) {
    const ch = masked[i];
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if (depth === 1 && /^(?:return|throw)\b/.test(masked.slice(i, i + 7)) && /[^\w$]/.test(masked[i - 1] ?? " ")) return true;
  }
  return false;
}

const callsAny = (masked: string, names: Iterable<string>): boolean => {
  for (const g of names) if (new RegExp(`(?<![\\w$.])${g.replace(/\$/g, "\\$")}\\s*\\(`).test(masked)) return true;
  return false;
};

/** Local helpers of a test file: those that assert, and those that reach guard code (a few hops). */
function helperSets(code: string, guards: ReadonlySet<string>): { assertHelpers: Set<string>; guardHelpers: Set<string> } {
  const defs = topLevelBodies(code);
  const assertHelpers = new Set<string>();
  const guardHelpers = new Set<string>();
  for (let pass = 0; pass < 3; pass++)
    for (const [name, body] of defs) {
      if (assertionsIn(body, assertHelpers).count > 0) assertHelpers.add(name);
      if (refs(body, guards) || callsAny(body, guardHelpers) || /readFileSync|readdirSync/.test(body)) guardHelpers.add(name);
    }
  return { assertHelpers, guardHelpers };
}

/**
 * (v-a) Every test that claims a requirement is a real test: the file is one the runner finds, it imports the real runner, the
 * test is not skipped or conditional, it makes at least one assertion that can fail, and it uses code that can run in production.
 * These are rules about the shape of a test, not a proof that it is good. The mutation check is what proves a test bites.
 */
export function checkTestQuality(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  for (const p of ctx.files) if (isStrayTestFile(p)) out.push(f("TESTQ", `${p}: looks like a test but is not packages/<pkg>/test/<name>.test.ts, so the runner never runs it. Move it, or rename it`));
  for (const file of taggedTestFiles(ctx)) {
    const text = ctx.read(file);
    const code = mask(text);
    const keep = maskKeep(text);
    if (!/import\s*\{[^}]*\b(?:test|it|describe|suite)\b[^}]*\}\s*from\s*["']node:test["']/.test(keep)) out.push(f("TESTQ", `${file}: carries requirement tags but does not import its test functions from node:test`));
    if (/(?:^|\n)\s*(?:export\s+)?(?:function|const|let|var|class)\s+(?:test|it|describe|suite)\b/.test(code)) out.push(f("TESTQ", `${file}: defines its own test, it, describe or suite, which shadows the runner`));
    if (/(?:^|\n)\s*(?:export\s+)?(?:function|const|let|var|class)\s+assert\b/.test(code)) out.push(f("TESTQ", `${file}: defines its own assert, which shadows the real one`));
    if (/(?:^|\n)(?:process\s*\.\s*(?:exit|abort|kill)\s*\(|return\b|throw\b)/.test(code)) out.push(f("TESTQ", `${file}: top-level code that can end the file before its tests run`));
    const calls = callsOf(ctx, file);
    const guards = guardImports(ctx, file);
    const { assertHelpers, guardHelpers } = helperSets(code, guards);
    for (const c of calls) {
      const tags = tagsOf(c.title);
      if (tags.length === 0) continue;
      const who = `${file}: test "${c.title.slice(0, 80)}"`;
      if (c.mods.some((m) => m === "skip" || m === "todo" || m === "only")) out.push(f("TESTQ", `${who} is .${c.mods.join(".")}`));
      const cut = c.argsMasked.search(/=>|function\b/);
      const head = cut < 0 ? c.argsMasked : c.argsMasked.slice(0, cut);
      if (/(?:^|[^\w$.])(?:skip|todo|only)\s*:/.test(head) || /\b\w+\s*\.\s*(?:skip|todo)\s*\(/.test(c.argsMasked)) out.push(f("TESTQ", `${who} can be skipped from its options or its body`));
      if (conditionallyDefined(code, calls, c)) out.push(f("TESTQ", `${who} is defined under a condition or inside a function, so it may never be registered`));
      if (c.head === "test" || c.head === "it") {
        const a = assertionsIn(c.argsMasked, assertHelpers, guards);
        if (a.count === 0) out.push(f("TESTQ", `${who} makes no assertion`));
        else if (a.meaningful === 0) out.push(f("TESTQ", `${who} only asserts literals (nothing it asserts can fail)`));
        if (earlyExit(c.argsMasked)) out.push(f("TESTQ", `${who} returns or throws before its first assertion`));
        // A name the test declares for itself (const checkFrame = ...) hides the imported guard of that name: it is not production code.
        const shadowed = new Set([...guards].filter((g) => g !== "*dynamic*" && new RegExp(`\\b(?:const|let|var|function|class)\\s+${g.replace(/\$/g, "\\$")}\\b`).test(c.argsMasked)));
        const live = new Set([...guards].filter((g) => !shadowed.has(g)));
        const usesGuard = refs(c.argsMasked, live) || callsAny(c.argsMasked, guardHelpers) || /readFileSync|readdirSync/.test(c.argsMasked);
        if (!usesGuard) out.push(f("TESTQ", `${who} never calls anything imported from production code, so it cannot prove a guard`));
      }
    }
  }
  return out;
}

/** Number of assertions in each tagged test call, keyed "file::title". */
function taggedAssertionCounts(read: (p: string) => string | undefined, files: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of files) {
    const t = read(p);
    if (t === undefined) continue;
    const calls = testCalls(t);
    if (!calls.some((c) => tagsOf(c.title).length > 0)) continue;
    const code = mask(t);
    const defs = topLevelBodies(code);
    const helpers = new Set<string>();
    for (let pass = 0; pass < 2; pass++) for (const [n, b] of defs) if (assertionsIn(b, helpers).count > 0) helpers.add(n);
    for (const c of calls) if (tagsOf(c.title).length > 0) m.set(`${p}::${c.title}`, assertionsIn(c.argsMasked, helpers).count);
  }
  return m;
}

// ---------- ratchet: nothing loosens unnamed ----------

export interface Loosening {
  key: string;
  what: string;
}

const REQ_RANK: Record<string, number> = { tested: 4, partial: 3, manual: 2, untested: 1 };
const HAZ_RANK: Record<string, number> = { "mitigated-tested": 3, "mitigated-unproven": 2, accepted: 1, open: 0 };
const SEV_RANK: Record<string, number> = { S1: 3, S2: 2, S3: 1 };
const CLS_RANK: Record<string, number> = { A: 3, B: 2, C: 1 };

type J = Record<string, unknown>;
const arr = (v: unknown): J[] => (Array.isArray(v) ? (v as J[]) : []);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Flatten every allowance of the scan config into keys, and every rule into a fingerprint of its pattern. */
function scanKeys(c: J): { allow: Set<string>; rules: Map<string, string>; extra: Map<string, string> } {
  const allow = new Set<string>();
  const rules = new Map<string, string>();
  const extra = new Map<string, string>();
  for (const k of ["request_sites", "send_sites", "arm_sites", "env_allow"]) for (const a of arr(c[k])) allow.add(`${k}:${a.file}`);
  for (const k of ["frame_rules", "capability_rules"]) {
    for (const r of arr(c[k])) {
      rules.set(`${k}:${r.id}`, sha256(String(r.pattern)));
      for (const a of arr(r.allow)) allow.add(`${k}:${r.id}:${a.file}`);
    }
  }
  for (const r of arr(c.constructor_rules)) {
    rules.set(`constructor:${r.class}`, "x");
    for (const a of arr(r.allow)) allow.add(`constructor:${r.class}:${a.file}`);
  }
  for (const k of Object.keys(c)) if (k.endsWith("_pattern")) extra.set(k, sha256(JSON.stringify(c[k])));
  return { allow, rules, extra };
}

/** Every way the safety rules got looser between the merge base and this change, as stable keys. */
export function loosenings(ctx: Ctx): { items: Loosening[]; errors: Finding[] } {
  const items: Loosening[] = [];
  const errors: Finding[] = [];
  const add = (key: string, what: string): void => void items.push({ key, what });
  if (!ctx.hasBase) return { items, errors };
  const pair = (path: string): { base: J; head: J } | undefined => {
    const b = ctx.readBase(path);
    if (b === undefined) return undefined;
    const hd = ctx.exists(path) ? ctx.read(path) : undefined;
    if (hd === undefined) {
      add(`file-removed:${path}`, `${path} was deleted`);
      return undefined;
    }
    try {
      return { base: JSON.parse(b) as J, head: JSON.parse(hd) as J };
    } catch (e) {
      errors.push(f("RATCHET", `${path} cannot be compared with its base: ${(e as Error).message}`));
      return undefined;
    }
  };

  const req = pair("docs/safety/requirements.json");
  if (req) {
    const head = new Map(arr(req.head.requirements).map((r) => [String(r.id), r]));
    for (const b of arr(req.base.requirements)) {
      const id = String(b.id);
      const h = head.get(id);
      if (!h) {
        add(`requirement-removed:${id}`, `${id} was removed`);
        continue;
      }
      if ((REQ_RANK[String(h.status)] ?? 0) < (REQ_RANK[String(b.status)] ?? 0)) add(`requirement-downgraded:${id}`, `${id} went from ${b.status} to ${h.status}`);
      for (const t of strs(b.tests)) if (!strs(h.tests).includes(t)) add(`requirement-test-removed:${id}:${t}`, `${id} no longer cites ${t}`);
      for (const c of strs(b.code)) if (!strs(h.code).includes(c)) add(`requirement-code-removed:${id}:${c}`, `${id} no longer names ${c} as its code`);
      for (const x of strs(b.hazards)) if (!strs(h.hazards).includes(x)) add(`requirement-hazard-removed:${id}:${x}`, `${id} no longer controls ${x}`);
    }
  }
  const haz = pair("docs/safety/hazards.json");
  if (haz) {
    const head = new Map(arr(haz.head.hazards).map((h) => [String(h.id), h]));
    for (const b of arr(haz.base.hazards)) {
      const id = String(b.id);
      const h = head.get(id);
      if (!h) {
        add(`hazard-removed:${id}`, `${id} was removed`);
        continue;
      }
      if ((SEV_RANK[String(h.severity)] ?? 0) < (SEV_RANK[String(b.severity)] ?? 0)) add(`hazard-severity-lowered:${id}`, `${id} went from ${b.severity} to ${h.severity}`);
      if ((HAZ_RANK[String(h.status)] ?? 0) < (HAZ_RANK[String(b.status)] ?? 0)) add(`hazard-status-worse:${id}`, `${id} went from ${b.status} to ${h.status}`);
      for (const c of strs(b.controls)) if (!strs(h.controls).includes(c)) add(`hazard-control-removed:${id}:${c}`, `${id} no longer lists ${c} as a control`);
    }
  }
  const wv = pair("docs/safety/waivers.json");
  if (wv) {
    const base = new Map(arr(wv.base.waivers).map((w) => [String(w.requirement), w]));
    for (const w of arr(wv.head.waivers)) {
      const id = String(w.requirement);
      const b = base.get(id);
      if (!b) add(`waiver-added:${id}`, `a new waiver for ${id}`);
      else if (String(w.created) !== String(b.created)) add(`waiver-renewed:${id}`, `the waiver for ${id} was renewed (created ${b.created} became ${w.created})`);
      else if (!(dayNumber(String(w.expires)) <= dayNumber(String(b.expires)))) add(`waiver-extended:${id}`, `the waiver for ${id} was extended from ${b.expires} to ${w.expires}`);
    }
  }
  const cp = pair("docs/safety/critical-paths.json");
  if (cp) {
    const head = new Map(arr(cp.head.paths).map((p) => [String(p.glob), p]));
    for (const b of arr(cp.base.paths)) {
      const h = head.get(String(b.glob));
      if (!h) add(`critical-path-removed:${b.glob}`, `${b.glob} is no longer a critical path`);
      else if ((CLS_RANK[String(h.class)] ?? 0) < (CLS_RANK[String(b.class)] ?? 0)) add(`critical-path-downgraded:${b.glob}`, `${b.glob} went from class ${b.class} to ${h.class}`);
    }
    if (cp.head.default_class !== cp.base.default_class) add("critical-default-class", "the default class changed");
  }
  const sc = pair("docs/safety/static-scan.json");
  if (sc) {
    const b = scanKeys(sc.base);
    const h = scanKeys(sc.head);
    for (const k of h.allow) if (!b.allow.has(k)) add(`scan-allow-added:${k}`, `a new reviewed exception: ${k}`);
    for (const [k, v] of b.rules) {
      if (!h.rules.has(k)) add(`scan-rule-removed:${k}`, `the scan rule ${k} was removed`);
      else if (h.rules.get(k) !== v) add(`scan-rule-changed:${k}`, `the pattern of ${k} changed`);
    }
    for (const [k, v] of b.extra) if (h.extra.get(k) !== v) add(`scan-config-changed:${k}`, `${k} changed`);
  }
  const ch = pair("docs/safety/channels.json");
  if (ch) {
    const base = new Map(arr(ch.base.channels).map((c) => [String(c.name), c]));
    for (const c of arr(ch.head.channels)) {
      const b = base.get(String(c.name));
      if (!b) add(`channel-added:${c.name}`, `a new channel ${c.name} (${c.class})`);
      else {
        if (c.class !== b.class) add(`channel-class-changed:${c.name}`, `${c.name} went from ${b.class} to ${c.class}`);
        if (JSON.stringify(c.armed_via ?? []) !== JSON.stringify(b.armed_via ?? [])) add(`channel-arming-changed:${c.name}`, `what arms for ${c.name} changed`);
      }
    }
  }
  const gw = pair("docs/safety/golden-wire.json");
  if (gw) {
    const bfc = (gw.base.frame_classes ?? {}) as J;
    for (const k of Object.keys((gw.head.frame_classes ?? {}) as J)) if (!(k in bfc)) add(`golden-class-added:${k}`, `a new kind of frame is allowed on the wire: ${k}`);
    const bs = (gw.base.scenarios ?? {}) as Record<string, string[]>;
    const hs = (gw.head.scenarios ?? {}) as Record<string, string[]>;
    for (const [name, list] of Object.entries(bs)) {
      if (!(name in hs)) add(`golden-scenario-removed:${name}`, `the scenario ${name} was removed`);
      else for (const c of hs[name] as string[]) if (!list.includes(c)) add(`golden-scenario-widened:${name}:${c}`, `${name} may now send ${c}`);
    }
    for (const [name, list] of Object.entries(hs)) if (!(name in bs)) for (const c of list) add(`golden-scenario-added:${name}:${c}`, `a new scenario ${name} may send ${c}`);
    for (const s of strs(gw.base.silent_scenarios)) if (!strs(gw.head.silent_scenarios).includes(s)) add(`golden-silent-removed:${s}`, `${s} is no longer a silent scenario`);
  }
  const mu = pair("docs/safety/mutants.json");
  if (mu) {
    const head = new Map(arr(mu.head.mutants).map((m) => [String(m.id), m]));
    for (const b of arr(mu.base.mutants)) {
      const h = head.get(String(b.id));
      if (!h) add(`mutant-removed:${b.id}`, `mutant ${b.id} was removed`);
      else if (h.file !== b.file || h.find !== b.find || h.replace !== b.replace || (b.tier === "quick" && h.tier !== "quick")) add(`mutant-changed:${b.id}`, `mutant ${b.id} was changed`);
    }
    for (const k of ["min_total", "min_quick"]) if (Number(mu.head[k]) < Number(mu.base[k])) add(`mutant-${k}-lowered`, `${k} was lowered`);
    for (const g of strs(mu.base.must_cover)) if (!strs(mu.head.must_cover).includes(g)) add(`mutant-cover-removed:${g}`, `${g} no longer has to be covered by a mutant`);
  }
  const rv = pair(HARDENING.reviewers);
  if (rv) {
    const base = new Set(arr(rv.base.reviewers).map((r) => String(r.id)));
    for (const r of arr(rv.head.reviewers)) if (!base.has(String(r.id))) add(`reviewer-added:${r.id}`, `a new registered reviewer ${r.id}`);
  }
  const cc = pair(HARDENING.ciContract);
  if (cc && sha256(JSON.stringify(cc.base)) !== sha256(JSON.stringify(cc.head))) add("ci-contract-changed", "the CI contract changed");
  // Attack classes of the review protocol.
  const pb = ctx.readBase("docs/safety/PROTOCOLS.md");
  if (pb !== undefined && ctx.exists("docs/safety/PROTOCOLS.md")) {
    const ids = (t: string): string[] => [...t.matchAll(/^\|\s*(AC-\d{2})\s*\|/gm)].map((m) => m[1] as string);
    const head = new Set(ids(ctx.read("docs/safety/PROTOCOLS.md")));
    for (const id of ids(pb)) if (!head.has(id)) add(`attack-class-removed:${id}`, `attack class ${id} was removed`);
  }
  // Files that decide what runs, changed at all.
  const watched = (p: string): string | undefined => {
    if (/^\.github\/workflows\/[^/]+$/.test(p)) return `workflow-changed:${p}`;
    if (p === ".github/CODEOWNERS") return "codeowners-changed";
    if (p === "package.json" || /^packages\/[^/]+\/package\.json$/.test(p)) return `package-json-changed:${p}`;
    if (/(?:^|\/)tsconfig[^/]*\.json$/.test(p)) return `tsconfig-changed:${p}`;
    if (p === "pnpm-workspace.yaml" || p === ".npmrc") return `build-config-changed:${p}`;
    return undefined;
  };
  for (const c of ctx.changed) {
    const k = watched(c.path) ?? (c.oldPath ? watched(c.oldPath) : undefined);
    if (!k) continue;
    if (k.startsWith("package-json-changed")) {
      // Only the parts that decide what runs. A dependency bump is not a loosening of the rules, but a script is.
      const pick = (t: string | undefined): string => {
        const j = tryParse(t) as J | undefined;
        return JSON.stringify({ scripts: j?.scripts ?? null, workspaces: j?.workspaces ?? null, packageManager: j?.packageManager ?? null, engines: j?.engines ?? null, pnpm: j?.pnpm ?? null });
      };
      if (pick(ctx.readBase(c.path)) === pick(ctx.exists(c.path) ? ctx.read(c.path) : undefined)) continue;
    }
    add(k, `${k.split(":")[0]!.replace(/-/g, " ")}: ${c.path}`);
  }
  // Tagged tests: removed, renamed, or with fewer assertions.
  const before = taggedAssertionCounts((p) => ctx.readBase(p), ctx.baseFiles.filter(isTestFile));
  const after = taggedAssertionCounts((p) => (ctx.exists(p) ? ctx.read(p) : undefined), ctx.files.filter(isTestFile));
  const byTitle = new Map<string, number>();
  for (const [k, n] of after) {
    const t = k.split("::").slice(1).join("::");
    byTitle.set(t, Math.max(n, byTitle.get(t) ?? 0));
  }
  for (const [k, n] of before) {
    const title = k.split("::").slice(1).join("::");
    const here = after.get(k);
    if (here === undefined) {
      if (!byTitle.has(title)) add(`test-removed:${k}`, `the tagged test was removed or renamed: ${k}`);
      else if ((byTitle.get(title) as number) < n) add(`test-weakened:${k}`, `the tagged test moved and has fewer assertions: ${k}`);
      else add(`test-moved:${k}`, `the tagged test moved to another file: ${k}`);
    } else if (here < n) add(`test-weakened:${k}`, `the tagged test has fewer assertions (${n} became ${here}): ${k}`);
  }
  return { items: items.sort((a, b) => a.key.localeCompare(b.key)), errors };
}

/** (v-b) Every loosening is named, with a reason, in the review record. */
export function checkLoosening(ctx: Ctx, record: { path: string; rec: J } | undefined): Finding[] {
  const { items, errors } = loosenings(ctx);
  const out = [...errors];
  const raw = record?.rec.loosenings;
  const where = record?.path ?? "docs/safety/reviews/<branch>.json";
  if (record && raw !== undefined && (typeof raw !== "object" || raw === null || Array.isArray(raw))) {
    out.push(f("RATCHET", `${where}: "loosenings" must be an object of key to reason`));
    return out;
  }
  const named = (raw ?? {}) as Record<string, unknown>;
  for (const x of items) {
    const why = named[x.key];
    if (typeof why !== "string" || why.trim().length < 15) out.push(f("RATCHET", `${x.what}. Name "${x.key}" under "loosenings" in ${where} with a reason of at least 15 characters, or undo it`));
  }
  const keys = new Set(items.map((x) => x.key));
  if (record) for (const k of Object.keys(named)) if (!keys.has(k)) out.push(f("RATCHET", `${where}: names the loosening "${k}", which is not in this change. Remove it so the record says only what is true`));
  return out;
}

// ---------- reviewers ----------

export interface Reviewer { id: string; kind: string; names: string[]; emails?: string[]; logins?: string[] }
/** One spelling per identity: compatibility forms folded (full-width letters), zero-width and other invisible characters and accents dropped, case and spacing ignored. Letters from another alphabet that only look alike are not folded (LIMITS.md). */
const norm = (s: string): string => s.normalize("NFKD").replace(/[\p{Cf}\p{Mn}]/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Every spelling a person or agent can appear under: name, e-mail, the part before the @, a GitHub login inside a no-reply address. */
export function identityKeys(s: string): string[] {
  const n = norm(s);
  const keys = new Set<string>([n]);
  const at = n.indexOf("@");
  if (at > 0) {
    const local = n.slice(0, at);
    keys.add(local);
    if (/users\.noreply\.github\.com$/.test(n)) keys.add(local.replace(/^\d+\+/, ""));
  }
  return [...keys];
}

export function reviewerKeys(r: Reviewer): Set<string> {
  const keys = new Set<string>();
  for (const s of [r.id, ...(r.names ?? []), ...(r.emails ?? []), ...(r.logins ?? [])]) for (const k of identityKeys(s)) keys.add(k);
  return keys;
}

export function loadReviewers(ctx: Ctx, out: Finding[]): Reviewer[] {
  const doc = parseJson<{ reviewers: Reviewer[] }>(ctx, HARDENING.reviewers, out, "REVIEWER");
  if (!doc) return [];
  if (!Array.isArray(doc.reviewers) || doc.reviewers.length === 0) {
    out.push(f("REVIEWER", `${HARDENING.reviewers} needs a non-empty "reviewers" list`));
    return [];
  }
  const seen = new Set<string>();
  const good: Reviewer[] = [];
  for (const r of doc.reviewers) {
    if (typeof r?.id !== "string" || !/^[a-z0-9][a-z0-9._-]{1,40}$/.test(r.id)) out.push(f("REVIEWER", `a reviewer has a bad id: ${JSON.stringify(r?.id)}`));
    else if (seen.has(r.id)) out.push(f("REVIEWER", `duplicate reviewer ${r.id}`));
    else {
      seen.add(r.id);
      if (!["human", "agent"].includes(r.kind)) out.push(f("REVIEWER", `${r.id}: kind must be human or agent`));
      if (!Array.isArray(r.names) || r.names.length === 0) out.push(f("REVIEWER", `${r.id}: needs at least one name`));
      good.push(r);
    }
  }
  return good;
}

/** The reviewer named in a record must be a registered identity, and no commit author or committer may be that identity. */
export function checkReviewer(ctx: Ctx, builder: string, reviewer: string, bad: (m: string) => void): void {
  const sink: Finding[] = [];
  const reviewers = loadReviewers(ctx, sink);
  for (const s of sink) bad(s.message);
  if (reviewers.length === 0) return;
  const rk = new Set(identityKeys(reviewer));
  const found = reviewers.find((r) => {
    const keys = reviewerKeys(r);
    return [...rk].some((k) => keys.has(k));
  });
  if (!found) {
    bad(`the reviewer "${reviewer}" is not in ${HARDENING.reviewers}. Only a registered reviewer can approve, and adding one is itself a named loosening`);
    return;
  }
  const keys = reviewerKeys(found);
  for (const a of ctx.authors) if (identityKeys(a).some((k) => keys.has(k))) bad(`the reviewer ${found.id} also authored or committed a commit in this change (${a})`);
  if (identityKeys(builder).some((k) => keys.has(k))) bad(`the builder "${builder}" and the reviewer ${found.id} are the same identity`);
}

// ---------- workflow files must be readable ----------

/** A value on one line that YAML reads one way only. Undefined when it is fine, else what is wrong with it. */
function badValue(v: string): string | undefined {
  if (v.startsWith('"')) return /^"(?:[^"\\]|\\["\\ntr/])*"(?: +#.*)?$/.test(v) ? undefined : "the double-quoted value is not closed, has text after it or has an unusual escape";
  if (v.startsWith("'")) return /^'(?:[^']|'')*'(?: +#.*)?$/.test(v) ? undefined : "the single-quoted value is not closed or has text after it";
  if (v.startsWith("[")) return /^\[ *(?:\w[\w./-]*(?: *, *\w[\w./-]*)*)? *\](?: +#.*)?$/.test(v) ? undefined : "only a one-line list of plain words may be written in [ ]";
  const plain = v.replace(/(?:^| +)#.*$/, "");
  if (/^(?:[`@&*!%,[\]{}|>]|[-?:](?: |$))/.test(plain)) return "the value starts with a character YAML reserves. Put it in quotes";
  if (/:(?: |$)/.test(plain)) return 'the value holds ": ", which YAML reads as a second key. Put the whole value in quotes';
  return undefined;
}

/**
 * Is a workflow file one GitHub can read? There is no YAML library here (no new dependency), so this accepts only the small part of
 * YAML the workflows are written in (block maps and lists, one-line values, | and > blocks, comments) and refuses everything else.
 * A file GitHub cannot read runs no job at all, so it cannot report on itself: this has to fail before the push.
 */
export function yamlProblems(text: string): { line: number; message: string }[] {
  const out: { line: number; message: string }[] = [];
  const levels: { at: number; list: boolean; keys: Set<string> }[] = [];
  let opens = true; // the line before may have something nested under it
  let block: { parent: number; at?: number; blank: number } | undefined;
  const lines = text.split(/\r\n|\r|\n/); // a lone carriage return ends a line in YAML too
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] as string;
    const bad = (message: string): void => void out.push({ line: n + 1, message });
    const indent = line.length - line.replace(/^ +/, "").length;
    let rest = line.slice(indent);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\ufffe\uffff]/.test(line)) bad("a control character or an unusual line break");
    if (block) {
      if (rest === "") {
        if (block.at === undefined) block.blank = Math.max(block.blank, indent);
        continue;
      }
      if (indent > block.parent) {
        if (block.at === undefined && indent < block.blank) bad("a blank line at the top of a | or > block is indented more than its first line");
        block.at ??= indent;
        if (indent < block.at) bad("this line of a | or > block is indented less than the block's first line");
        continue;
      }
      block = undefined;
    }
    if (rest === "" || rest.startsWith("#")) continue;
    if (rest.includes("\t")) {
      bad("a tab outside a comment or a | or > block");
      continue;
    }
    /** Moves to the map or list that starts at this column. */
    const enter = (at: number, list: boolean): Set<string> => {
      const top = levels.at(-1);
      if (!top || at > top.at) {
        if (!opens) bad("indented under a line that already has a value");
        levels.push({ at, list, keys: new Set() });
      } else {
        while ((levels.at(-1)?.at ?? -1) > at) levels.pop();
        const here = levels.at(-1);
        if (here?.at !== at) bad("the indentation matches no line above");
        else if (here.list !== list) bad("list items and keys are mixed at one indentation");
      }
      return levels.at(-1)?.keys ?? new Set(); // nothing left when a line is indented less than the first one
    };
    let at = indent;
    const item = /^-(?: |$)/.test(rest);
    if (item) {
      enter(at, true);
      rest = rest.slice(2);
      at += 2;
      opens = true;
      if (rest === "") continue;
      if (/^[ \t-]/.test(rest)) {
        bad("write one list dash, one space, then the value");
        continue;
      }
    }
    const entry = /^([A-Za-z_][\w.-]*|"[^"\\]*"|'[^']*'):(?: +(.*))?$/.exec(rest);
    let value: string;
    if (entry) {
      const keys = enter(at, false);
      const key = (entry[1] as string).replace(/^["']|["']$/g, "");
      if (keys.has(key)) bad(`the key "${key}" is written twice`);
      keys.add(key);
      value = (entry[2] ?? "").trim();
    } else if (item) value = rest.trim();
    else {
      bad('not a "key: value" line or a list item (a value may not run onto a second line)');
      continue;
    }
    opens = entry !== null && (value === "" || value.startsWith("#"));
    if (/^[|>][+-]?(?: +#.*)?$/.test(value)) block = { parent: at, blank: 0 };
    else if (value !== "") {
      const why = badValue(value);
      if (why) bad(why);
    }
  }
  return out;
}

// ---------- workflows and build config ----------

interface JobContract { name: string; run: string[]; env?: Record<string, string>; needs?: string[]; aggregate?: boolean }
export interface CiContract {
  required_scripts: Record<string, string>;
  forbidden_in_workflows: string[];
  forbidden_env_names: string[];
  action_owners: string[];
  workflows: Record<string, { jobs: JobContract[]; triggers: string[]; permissions: string; secrets: "forbidden" | "allowed" }>;
  lifecycle_scripts_forbidden: string[];
  tsconfig_flags_required: Record<string, boolean>;
}

/** Text of one job of a workflow, from "  name:" to the next job or the end. */
function jobText(text: string, name: string): string | undefined {
  const jobsAt = text.search(/^jobs:\s*$/m);
  if (jobsAt < 0) return undefined;
  const heads = [...text.matchAll(/^ {2}([\w-]+):\s*$/gm)].filter((m) => (m.index as number) > jobsAt);
  const i = heads.findIndex((m) => m[1] === name);
  if (i < 0) return undefined;
  return text.slice(heads[i]!.index, heads[i + 1]?.index ?? text.length);
}

/** (v-c) The files that decide what runs: workflows, scripts, test discovery and type settings. */
export function checkWorkflows(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  for (const p of ctx.files.filter((x) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(x)))
    for (const x of yamlProblems(ctx.read(p))) out.push(f("CI", `${p}:${x.line}: GitHub may not be able to read this file, and then no job runs: ${x.message}`));
  const c = parseJson<CiContract>(ctx, HARDENING.ciContract, out, "CI");
  if (!c) return out;
  const pkg = parseJson<{ scripts?: Record<string, string> }>(ctx, "package.json", out, "CI");
  if (pkg) for (const [k, v] of Object.entries(c.required_scripts)) if (pkg.scripts?.[k] !== v) out.push(f("CI", `package.json: script "${k}" must be exactly ${JSON.stringify(v)}, it is ${JSON.stringify(pkg.scripts?.[k])}`));
  const bad = c.forbidden_in_workflows.map((s) => new RegExp(s, "im"));
  for (const p of ctx.files.filter((x) => x === "package.json" || /^packages\/[^/]+\/package\.json$/.test(x))) {
    const j = tryParse(ctx.read(p)) as { scripts?: Record<string, string> } | undefined;
    if (!j) {
      out.push(f("CI", `${p} is not valid JSON`));
      continue;
    }
    for (const [k, v] of Object.entries(j.scripts ?? {})) {
      if (c.lifecycle_scripts_forbidden.includes(k)) out.push(f("CI", `${p}: the lifecycle script "${k}" runs code on install. It is not allowed`));
      // npm runs "pre<name>" and "post<name>" around "<name>" by itself, and pnpm does when enable-pre-post-scripts is on: a hidden extra step.
      const around = /^(?:pre|post)(.+)$/.exec(k);
      if (around && j.scripts && Object.hasOwn(j.scripts, around[1] as string)) out.push(f("CI", `${p}: the script "${k}" runs by itself around "${around[1]}": a hidden extra step in the gate or the tests. It is not allowed`));
      for (const re of bad) if (re.test(String(v))) out.push(f("CI", `${p}: script "${k}" matches the forbidden pattern ${re.source}`));
      if (/--test-(?:skip-pattern|only|name-pattern)|--test-rerun/.test(String(v))) out.push(f("CI", `${p}: script "${k}" narrows or retries the tests`));
    }
  }
  for (const [file, spec] of Object.entries(c.workflows)) {
    const path = `.github/workflows/${file}`;
    if (!ctx.exists(path)) {
      out.push(f("CI", `${path} is missing`));
      continue;
    }
    const code = ctx.read(path).split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    for (const re of bad) {
      const m = first(re, code);
      if (m) out.push(f("CI", `${path}:${lineOf(code, m.index)}: "${m[0].trim()}" can hide a failure or skip a job`));
    }
    for (const name of c.forbidden_env_names) {
      const allowedHere = spec.jobs.some((j) => j.env && name in j.env);
      if (!allowedHere && new RegExp(`\\b${name}\\b`).test(code)) out.push(f("CI", `${path}: sets ${name}, which can change what the gate judges`));
    }
    for (const t of spec.triggers) if (!new RegExp(`^\\s{2}${t}:`, "m").test(code)) out.push(f("CI", `${path}: trigger "${t}" is missing`));
    if (!new RegExp(`^permissions:\\s*\\n\\s+contents:\\s*${spec.permissions}\\s*$`, "m").test(code)) out.push(f("CI", `${path}: the top-level permissions must be exactly "contents: ${spec.permissions}"`));
    if (/^\s+(?:[\w-]+):\s*write\s*$/m.test(code)) out.push(f("CI", `${path}: something asks for write permission`));
    if (spec.secrets !== "allowed" && /\bsecrets\./.test(code)) out.push(f("CI", `${path}: uses a secret, which a pull request could read`));
    for (const m of code.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)) {
      const [repo, ref] = (m[1] as string).split("@");
      const owner = (repo as string).split("/")[0] as string;
      if (!c.action_owners.includes(owner)) out.push(f("CI", `${path}: the action ${m[1]} is not from an allowed owner (${c.action_owners.join(", ")})`));
      if (!/^[0-9a-f]{40}$/.test(ref ?? "")) out.push(f("CI", `${path}: the action ${m[1]} is not pinned to a commit id. A tag can be moved`));
    }
    for (const j of spec.jobs) {
      const body = jobText(code, j.name);
      if (!body) {
        out.push(f("CI", `${path}: the job "${j.name}" is missing`));
        continue;
      }
      const runs = [...body.matchAll(/^\s*-?\s*run:\s*(.+?)\s*$/gm)].map((m) => (m[1] as string).replace(/^["']|["']$/g, ""));
      for (const want of j.run) if (!runs.includes(want)) out.push(f("CI", `${path}: job "${j.name}" must run exactly "${want}"`));
      // Nothing extra may run in the gate's jobs: a step that edits the gate, the record or the base before the gate looks would pass every check above.
      for (const r of runs) if (!j.run.includes(r)) out.push(f("CI", `${path}: job "${j.name}" runs "${r}", which the CI contract does not list. An extra step can change what the gate judges`));
      // The job's id is the name of the required check. A "name:" on the job itself changes that name, so the required check would never report.
      if (/^ {4}name\s*:/m.test(body)) out.push(f("CI", `${path}: job "${j.name}" has its own name:, which renames the check that branch protection waits for`));
      // A step can also change directory, pick another shell or run under another environment.
      if (/^\s+(?:working-directory|shell)\s*:/m.test(body)) out.push(f("CI", `${path}: job "${j.name}" changes the directory or shell of a step`));
      // A group's last job (an aggregate) must run after the others fail, or a skipped required check would count as a pass. Only it may say "if: always()".
      const alwaysAt = [...body.matchAll(/^( *)if\s*:\s*always\(\)\s*$/gm)].map((m) => (m[1] as string).length);
      if (j.aggregate) {
        if (alwaysAt.length !== 1 || alwaysAt[0] !== 4) out.push(f("CI", `${path}: job "${j.name}" is the last job of a group and must have exactly one job-level "if: always()", or a failed job it waits for would leave it skipped, which branch protection counts as passing`));
      } else if (alwaysAt.length > 0) out.push(f("CI", `${path}: job "${j.name}" says "if: always()" but is not marked as an aggregate in the CI contract`));
      if (j.needs) {
        const m = /^ {4}needs:\s*\[([^\]]*)\]\s*$/m.exec(body);
        const got = (m?.[1] ?? "").split(",").map((x) => x.trim()).filter(Boolean).sort().join(",");
        if (got !== [...j.needs].sort().join(",")) out.push(f("CI", `${path}: job "${j.name}" must wait for exactly [${j.needs.join(", ")}], it waits for [${got}]`));
      }
      for (const [k, v] of Object.entries(j.env ?? {})) {
        const m = new RegExp(`^\\s+${k}:\\s*(.+?)\\s*$`, "m").exec(body);
        if (!m || m[1] !== v) out.push(f("CI", `${path}: job "${j.name}" must set ${k}: ${v}, it has ${m ? m[1] : "nothing"}`));
      }
    }
  }
  for (const p of ctx.files.filter((x) => /(?:^|\/)tsconfig[^/]*\.json$/.test(x))) for (const m of ctx.read(p).matchAll(/"(strict|noImplicitAny|strictNullChecks|noUncheckedIndexedAccess)"\s*:\s*false/g)) out.push(f("CI", `${p}: "${m[1]}" is false`));
  if (ctx.exists("tsconfig.json")) {
    const t = ctx.read("tsconfig.json");
    for (const [k, v] of Object.entries(c.tsconfig_flags_required)) if (!new RegExp(`"${k}"\\s*:\\s*${v}`).test(t)) out.push(f("CI", `tsconfig.json: "${k}" must be ${v}`));
  }
  return out;
}

/**
 * The file walk skips every folder named node_modules (untracked installs live there). A committed file under such a folder would be
 * code that no scan reads, so git is asked and any tracked file under one is a finding.
 */
export function checkTracked(ctx: Ctx): Finding[] {
  const hidden = (ctx.tracked ?? ctx.files).filter((p) => /(?:^|\/)node_modules\//.test(p));
  return hidden.length ? [f("TRACKED", `${hidden.length} file(s) are committed under a node_modules folder, where no scan looks (first: ${hidden[0]}). Remove them`)] : [];
}

// ---------- code owners ----------

/** A CODEOWNERS pattern as a test on a path: leading slash anchors, trailing slash means a folder, * stays in one folder, ** crosses folders. */
export function ownersPattern(raw: string): RegExp {
  let pat = raw;
  const anchored = pat.startsWith("/") || pat.slice(0, -1).includes("/");
  pat = pat.replace(/^\//, "");
  const dir = pat.endsWith("/");
  if (dir) pat = pat.slice(0, -1);
  let out = "";
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i] as string;
    if (c === "*" && pat[i + 1] === "*") {
      out += ".*";
      i++;
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${anchored ? "" : "(?:.*/)?"}${out}${dir ? "/.*" : "(?:/.*)?"}$`);
}

/**
 * (v-d) GitHub only asks a code owner to approve a change to a file some CODEOWNERS line covers. Every class A and B file has to be
 * covered, or "a code owner must approve" quietly does not apply to it.
 */
export function checkOwners(ctx: Ctx, base: CriticalPaths): Finding[] {
  const out: Finding[] = [];
  const path = ".github/CODEOWNERS";
  if (!ctx.exists(path)) return [f("OWNERS", `${path} is missing`)];
  const rules: RegExp[] = [];
  for (const line of ctx.read(path).split("\n")) {
    const t = line.replace(/#.*$/, "").trim();
    if (!t) continue;
    const [pat, ...owners] = t.split(/\s+/);
    if (owners.length === 0) {
      // A line with no owner switches ownership off for what it matches. Refuse it.
      out.push(f("OWNERS", `${path}: the line "${t}" names no owner, which removes the owner for what it matches`));
      continue;
    }
    rules.push(ownersPattern(pat as string));
  }
  const crit = withGuardedTests(ctx, base);
  const gaps = ctx.files.filter((p) => !p.startsWith("docs/safety/reviews/") && classify(crit, p) !== "C" && !rules.some((r) => r.test(p)));
  if (gaps.length) out.push(f("OWNERS", `${gaps.length} class A or B file(s) are covered by no CODEOWNERS line, so no code owner is asked to approve changes to them (first: ${gaps[0]}). Add a line for them to ${path}`));
  return out;
}

// ---------- arming ----------

/** The function a character offset sits in: nearest enclosing `function name(`, class method or `const name = (` before it. */
export function enclosingFunction(masked: string, idx: number): string | undefined {
  const before = masked.slice(0, idx);
  // Top-level functions and arrow constants start in column 0. Class methods start at two spaces and end their signature with "{".
  const re = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s+([\w$]+)|^(?:export\s+)?(?:const|let)\s+([\w$]+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\([^\n]*\)|[\w$]+)\s*(?::[^=\n]+)?=>|^ {2}(?:(?:private|public|protected|static|readonly|override)\s+)*(?:async\s+)?([\w$]+)\s*(?:<[^>\n]*>)?\s*\([^;\n]*\)\s*(?::[^{\n]+)?\{\s*$/gm;
  let last: string | undefined;
  for (let m = re.exec(before); m; m = re.exec(before)) {
    const name = (m[1] ?? m[2] ?? m[3]) as string;
    if (!["if", "for", "while", "switch", "catch", "return", "function"].includes(name)) last = name;
  }
  return last;
}

/**
 * (v-d) The only functions that call the session's armer are the ones a write channel names in armed_via. A new function that arms,
 * even one a read channel could reach by a helper, is a finding until it is a reviewed write channel's step.
 */
export function checkArming(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const doc = parseJson<{ channels: { name: string; class: string; armed_via?: string[] }[] }>(ctx, "docs/safety/channels.json", out, "ARMING");
  if (!doc || !Array.isArray(doc.channels)) return out;
  const allowed = new Set(doc.channels.flatMap((c) => (c.class === "write" ? c.armed_via ?? [] : [])));
  for (const p of ctx.files.filter(isSource)) {
    const code = mask(ctx.read(p));
    const re = /\b(?:armer|clearArmer)\s*\.\s*(?:change|restore|clear)\s*\(/g;
    for (let m = re.exec(code); m; m = re.exec(code)) {
      const fn = enclosingFunction(code, m.index);
      if (!fn || !allowed.has(fn)) out.push(f("ARMING", `${p}:${lineOf(code, m.index)}: arms a link inside ${fn ?? "code that is not a named function"}(), which no write channel names in armed_via of docs/safety/channels.json. A new way to arm is a new write path: review it and list it`));
    }
  }
  return out;
}

// ---------- reachability inside one file ----------

/** Body (masked) of a class method or top-level function called `name`, declaration to closing brace, or undefined. */
export function namedBody(masked: string, name: string): string | undefined {
  const re = new RegExp(`^ {0,2}(?:export\\s+)?(?:(?:private|public|protected|static|readonly|async)\\s+)*(?:function\\s*\\*?\\s+)?${name.replace(/\$/g, "\\$")}\\s*(?:<[^>\\n]*>)?\\s*\\(`, "m");
  const m = re.exec(masked);
  if (!m) return undefined;
  const open = masked.indexOf("(", m.index + m[0].length - 1);
  const close = matching(masked, open);
  if (close < 0) return undefined;
  let j = close + 1;
  while (j < masked.length && masked[j] !== "{" && masked[j] !== ";") j++;
  if (masked[j] !== "{") return undefined;
  const end = matching(masked, j);
  return end < 0 ? undefined : masked.slice(m.index, end + 1);
}

/** Everything a method can reach inside its own file by calling `this.x(` or a plain `x(` that is defined there: the method, then what it calls, and so on. */
export function reachableText(masked: string, start: string): string {
  const seen = new Set<string>();
  const queue = [start];
  const parts: string[] = [];
  while (queue.length > 0) {
    const name = queue.pop() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const body = namedBody(masked, name);
    if (!body) continue;
    parts.push(body);
    for (const m of body.matchAll(/(?:\bthis\s*\.\s*|(?<![\w$.]))([A-Za-z_$][\w$]*)\s*\(/g)) {
      const n = m[1] as string;
      if (!seen.has(n) && !["if", "for", "while", "switch", "catch", "function", "return", "typeof", "await", "super"].includes(n)) queue.push(n);
    }
  }
  return parts.join("\n");
}
