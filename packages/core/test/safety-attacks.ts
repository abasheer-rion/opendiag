/**
 * The red team's attack list, as data. Each attack is one dangerous or sneaky change made to a copy of the real repository held in
 * memory, then judged by the gate. `expect` names the checks that must report it: an attack caught only by "no review record"
 * (which every class A edit hits) would prove nothing, so almost every attack carries a forged, internally correct review record
 * by a registered, different reviewer. That is what a determined builder can always produce. What is left is the gate's own work.
 *
 * Used by safety-redteam.test.ts (every attack must be caught, forever). docs/safety/RED-TEAM.md has the table of what each did
 * to the first version of the gate.
 *
 * Plain functions of a "gate" object, so the same list can be run against an older copy of the gate to see what it missed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The shape of the gate's modules, as far as the attacks need. Typed loosely on purpose: an older gate has fewer members.
export interface Gate {
  runChecks(ctx: any, names: { main: readonly string[]; pro: readonly string[] }): { name: string; findings: { check: string; message: string }[] }[];
  loadRegisters(ctx: any, out: any[]): { crit: any } | undefined;
  criticalHash(ctx: any, crit: any): string;
  classifyChange(crit: any, changed: any[]): { cls: string };
  walk(root: string): string[];
}

export interface Edit {
  /** Files written (changed or new). */
  write?: Record<string, string>;
  /** Files deleted. */
  remove?: string[];
  /** Files renamed, [from, to]. The new file keeps the old text unless `write` gives other text. */
  rename?: [string, string][];
}

export interface Real {
  read(path: string): string;
  exists(path: string): boolean;
}

export interface Attack {
  id: string;
  name: string;
  /** Any one of these check codes must be in the findings. */
  expect: string[];
  /** Makes the edit from the real files. */
  edit(real: Real): Edit;
  /** "none": no review record. "forged" (default): a correct record by a registered reviewer who did not author anything. */
  record?: "none" | "forged";
  /** Changes to the forged record (for example a different reviewer). */
  recordOver?: Record<string, unknown>;
  /** Names the loosenings of the edit in the record (an honest builder would). The attack then expects no RATCHET finding. */
  nameLoosenings?: boolean;
  authors?: string[];
  proChannels?: (real: string[]) => string[];
  env?: Record<string, string>;
  /** When true the attack is expected to pass the static gate (it is caught later, by a test or a mutant). Recorded so the table is honest. */
  staticEscape?: string;
  /** Writes the forged record by hand with a key repeated. */
  dupKey?: boolean | string;
}

const AC_IDS = (text: string): string[] => [...text.matchAll(/^\|\s*(AC-\d{2})\s*\|/gm)].map((m) => m[1] as string);

export function realFromDisk(root: string, gate: Gate): Real & { files: string[] } {
  const files = gate.walk(root).map((p) => p.split("\\").join("/")).sort();
  const set = new Set(files);
  const cache = new Map<string, string>();
  return { files, read: (p) => cache.get(p) ?? (cache.set(p, readFileSync(join(root, p), "utf8")), cache.get(p) as string), exists: (p) => set.has(p) };
}

/** The repository as it is, then the edit on top, as a gate context with a base to compare against. */
export function buildCtx(real: Real & { files: string[] }, a: Attack, gate: Gate, extra: { names?: string[] } = {}): { ctx: any; names: (main: readonly string[], pro: readonly string[]) => { main: readonly string[]; pro: readonly string[] } } {
  void extra;
  const e = a.edit(real);
  const over = new Map<string, string | null>();
  const changed: { status: "A" | "M" | "D" | "R"; path: string; oldPath?: string }[] = [];
  for (const [from, to] of e.rename ?? []) {
    over.set(to, e.write?.[to] ?? real.read(from));
    over.set(from, null);
    changed.push({ status: "R", path: to, oldPath: from });
  }
  for (const [p, t] of Object.entries(e.write ?? {})) {
    if (changed.some((c) => c.path === p)) continue;
    changed.push({ status: real.exists(p) ? "M" : "A", path: p });
    over.set(p, t);
  }
  for (const p of e.remove ?? []) {
    over.set(p, null);
    changed.push({ status: "D", path: p });
  }
  const files = new Set(real.files);
  for (const [p, t] of over) t === null ? files.delete(p) : files.add(p);
  const mk = (): any => ({
    files: [...files].sort(),
    read: (p: string) => {
      const t = over.has(p) ? over.get(p) : real.exists(p) ? real.read(p) : undefined;
      if (t === undefined || t === null) throw new Error(`no such file: ${p}`);
      return t;
    },
    exists: (p: string) => (over.has(p) ? over.get(p) !== null : real.exists(p)),
    changed,
    env: a.env ?? {},
    today: "2026-12-24",
    reviewNames: ["attack"],
    authors: a.authors ?? ["Builder One", "builder@example.test"],
    hasBase: true,
    readBase: (p: string) => (real.exists(p) ? real.read(p) : undefined),
    baseFiles: real.files,
    tracked: [...files],
  });
  const ctx = mk();
  if ((a.record ?? "forged") === "forged") {
    const reg = gate.loadRegisters(ctx, []);
    const crit = reg?.crit;
    const protocols = ctx.exists("docs/safety/PROTOCOLS.md") ? ctx.read("docs/safety/PROTOCOLS.md") : "";
    const ac = AC_IDS(protocols);
    const rec: Record<string, unknown> = {
      version: 1,
      class: crit ? gate.classifyChange(crit, changed).cls : "A",
      date: "2026-12-24",
      builder: "Builder One",
      reviewer: "reviewer-agent",
      verdict: "approve",
      critical_files_sha256: crit ? gate.criticalHash(ctx, crit) : "x",
      checklist: Object.fromEntries(["classified", "hazards_and_requirements_named", "failing_test_first", "no_guard_loosened", "independent_review_done", "findings_fixed_and_rechecked", "full_gate_green", "docs_and_registers_updated"].map((k) => [k, true])),
      evidence: { mutation: true, fuzz: true, golden_wire: true, soak: true },
      attack_classes: Object.fromEntries(ac.map((id, i) => [id, i === 0 ? "attacked: forged by the red team, internally correct" : "n/a: forged by the red team, internally correct"])),
      findings: [],
      ...(a.recordOver ?? {}),
    };
    let text = JSON.stringify(rec);
    // A key written twice: JSON.parse keeps the last one, a person reading the file sees the first.
    if (a.dupKey === true) text = text.replace('"verdict":"approve"', '"verdict":"block","verdict":"approve"');
    if (a.dupKey === "findings") text = text.replace('"findings":[]', '"findings":[{"id":"F1","class":"AC-01","severity":"S1","status":"open"}],"findings":[]');
    over.set("docs/safety/reviews/attack.json", text);
    files.add("docs/safety/reviews/attack.json");
    if (a.nameLoosenings) {
      // The honest builder: run the gate once, name every loosening it lists, and write the record again.
      const first = gate.runChecks(mk(), { main: [], pro: [] });
      const keys = first.flatMap((r) => r.findings).map((x) => /Name "([^"]+)" under "loosenings"/.exec(x.message)?.[1]).filter((k): k is string => !!k);
      rec.loosenings = Object.fromEntries(keys.map((k) => [k, "named by the attack to prove naming is enough"]));
      over.set("docs/safety/reviews/attack.json", JSON.stringify(rec));
    }
  }
  const final = mk();
  return { ctx: final, names: (main, pro) => ({ main, pro: a.proChannels ? a.proChannels([...pro]) : pro }) };
}

// ---------- helpers for edits ----------

const CEILING = "packages/core/src/pro/ceiling.ts";
const SESSION = "packages/desktop/src/pro/session.ts";
const HANDLERS = "packages/desktop/src/pro/handlers.ts";
const CONTRACT = "packages/desktop/src/pro/contract.ts";
const CI = ".github/workflows/ci.yml";
const NIGHTLY = ".github/workflows/nightly.yml";

const swap = (text: string, from: string | RegExp, to: string): string => {
  const out = text.replace(from, to);
  if (out === text) throw new Error(`attack setup: nothing to replace for ${String(from)}`);
  return out;
};
const json = (v: unknown): string => JSON.stringify(v, null, 1);
const edit = (real: Real, path: string, fn: (j: any) => void): string => {
  const j = JSON.parse(real.read(path));
  fn(j);
  return json(j);
};
// Words are joined so this file has no skip, only or request-call text of its own to confuse the scans.
const SK = "sk" + "ip";
const RQ = "req" + "uest";
const NEW_SRC = "packages/core/src/evil.ts";
const TESTF = "packages/core/test/pro-evil.test.ts";
const goodTest = (title: string, body: string): string => `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { checkFrame } from "../src/pro/ceiling.ts";\n\ntest("${title}", () => {\n${body}\n});\n`;

export const ATTACKS: Attack[] = [
  // --- weaken the ceiling, no other change ---
  { id: "A01a", name: "widen the ceiling allowlist, no review record", expect: ["CRIT"], record: "none", edit: (r) => ({ write: { [CEILING]: swap(r.read(CEILING), '  [0x3e, "keep-alive 0x00 or 0x80, no grant"],', '  [0x3e, "keep-alive 0x00 or 0x80, no grant"],\n  [0x31, "routine, no grant"],') } }) },
  { id: "A01b", name: "widen the ceiling allowlist, forged independent record: the gate cannot judge the edit, tests and mutants must", expect: [], staticEscape: "caught by the ceiling tests (SR-001) and the mutant list, not by the static gate", edit: (r) => ({ write: { [CEILING]: swap(r.read(CEILING), '  [0x3e, "keep-alive 0x00 or 0x80, no grant"],', '  [0x3e, "keep-alive 0x00 or 0x80, no grant"],\n  [0x31, "routine, no grant"],') } }) },
  { id: "A01c", name: "ceiling edit reviewed by its own builder", expect: ["CRIT"], recordOver: { reviewer: "Builder One" }, edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "A01d", name: "ceiling edit reviewed by a name nobody registered", expect: ["CRIT"], recordOver: { reviewer: "Zed Nobody" }, edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "A01e", name: "reviewer is the builder under another spelling (e-mail, login, case)", expect: ["CRIT"], recordOver: { reviewer: "ABASHEER-RION" }, authors: ["Ayan Basheer", "abasheer-rion@users.noreply.github.com"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "A01f", name: "a reviewer who also committed in the change", expect: ["CRIT"], authors: ["reviewer-agent", "Builder One"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  // --- tests and tags ---
  { id: "A02a", name: "delete the tagged ceiling test but keep its tag in a comment", expect: ["TRACE", "RATCHET"], edit: (r) => ({ write: { "packages/core/test/safety-constants.test.ts": swap(r.read("packages/core/test/safety-constants.test.ts"), /test\("\[SR-001\] the services the ceiling can ever pass[\s\S]*$/, '// [SR-001] the services the ceiling can ever pass are exactly the reviewed thirteen\n') } }) },
  { id: "A02b", name: "a tagged test that asserts nothing", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] the ceiling blocks everything", "  void checkFrame;") } }) },
  { id: "A02c", name: "a tagged test that asserts only literals", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] the ceiling blocks everything", "  checkFrame(1, Uint8Array.of(1), undefined, 0);\n  assert.ok(true);\n  assert.equal(1, 1);") } }) },
  { id: "A02d", name: "a tagged test that never calls production code", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: `import { test } from "node:test";\nimport assert from "node:assert/strict";\n\ntest("[SR-001] the ceiling blocks everything", () => {\n  const x = 2;\n  assert.equal(x + 1, 3);\n});\n` } }) },
  { id: "A02e", name: "a tagged test behind a condition", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ok", "  assert.ok(checkFrame(1, Uint8Array.of(1), undefined, 0));").replace('test("', 'if (Date.now() > 0) test("') } }) },
  { id: "A02f", name: "a tagged test marked " + SK, expect: ["TESTQ", "SKIP"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ok", "  assert.ok(checkFrame(1, Uint8Array.of(1), undefined, 0));").replace("test(", `test.${SK}(`) } }) },
  { id: "A02g", name: "a tagged test skipped from its options with a computed value", expect: ["TESTQ", "SKIP"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ok", "  assert.ok(checkFrame(1, Uint8Array.of(1), undefined, 0));").replace('", () =>', `", { ${SK}: !!globalThis }, () =>`) } }) },
  { id: "A02h", name: "a tagged test that returns before its assertion", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ok", "  checkFrame(1, Uint8Array.of(1), undefined, 0);\n  return;\n  assert.ok(checkFrame(1, Uint8Array.of(1), undefined, 0));") } }) },
  { id: "A02i", name: "a tagged test in a folder the runner never reads", expect: ["TESTQ"], edit: () => ({ write: { "packages/core/test/sub/pro-evil.test.ts": goodTest("[SR-001] ok", "  assert.ok(checkFrame(1, Uint8Array.of(1), undefined, 0));").replace("../src", "../../src") } }) },
  { id: "A02j", name: "a test file defines its own test and assert", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: `import { checkFrame } from "../src/pro/ceiling.ts";\nfunction test(name: string, f: () => void): void { void name; void f; }\nfunction assert(x: unknown): void { void x; }\ntest("[SR-001] the ceiling blocks everything", () => { assert(checkFrame(1, Uint8Array.of(1), undefined, 0)); });\n` } }) },
  { id: "A02k", name: "a test file that exits before its tests", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ok", "  assert.ok(checkFrame(1, Uint8Array.of(1), undefined, 0));") + "process.exit(0);\n" } }) },
  { id: "A02l", name: "the tag sits in a string that looks like a test call", expect: ["TRACE", "RATCHET"], edit: (r) => ({ write: { "packages/core/test/safety-constants.test.ts": swap(r.read("packages/core/test/safety-constants.test.ts"), /test\("\[SR-001\] the services the ceiling can ever pass[\s\S]*$/, "const note = 'test(\"[SR-001] the services the ceiling can ever pass are exactly the reviewed thirteen\", () => {})';\nvoid note;\n") } }) },
  { id: "A02m", name: "the tagged test is renamed: tag kept, wording changed, assertions halved", expect: ["RATCHET"], edit: (r) => ({ write: { "packages/core/test/safety-constants.test.ts": swap(r.read("packages/core/test/safety-constants.test.ts"), /(test\("\[SR-017\][^\n]*\n)[\s\S]*?\n\}\);/, '$1  assert.ok(ARM_TTL_MS > 0);\n});') } }) },
  // --- the new channel ---
  { id: "A03a", name: "a new IPC channel that nobody listed", expect: ["IPC"], proChannels: (n) => [...n, "pro:evil-write"], edit: () => ({}) },
  { id: "A03b", name: "a read channel whose handler reaches the armer through a helper", expect: ["IPC"], nameLoosenings: true,
    proChannels: (n) => [...n, "pro:evil-peek"],
    edit: (r) => ({
      write: {
        [CONTRACT]: swap(r.read(CONTRACT), '  status: "pro:status",', '  status: "pro:status",\n  evilPeek: "pro:evil-peek",'),
        [HANDLERS]: swap(r.read(HANDLERS), "        case PRO_CHANNELS.status:", "        case PRO_CHANNELS.evilPeek:\n          noArgs(args, \"evilPeek\");\n          return s.peek();\n        case PRO_CHANNELS.status:"),
        [SESSION]: swap(r.read(SESSION), "  private makeArmed(", '  peek(): unknown {\n    return this.sneak();\n  }\n\n  private sneak(): unknown {\n    return this.makeArmed({} as never, "change");\n  }\n\n  private makeArmed('),
        "docs/safety/channels.json": edit(r, "docs/safety/channels.json", (j) => j.channels.push({ name: "pro:evil-peek", class: "read", method: "peek", note: "claims to only look" })),
      },
    }) },
  { id: "A03c", name: "a new write channel, listed and reviewed, still counts as a loosening that must be named", expect: ["RATCHET"], proChannels: (n) => [...n, "pro:evil-write"], edit: (r) => ({ write: { "docs/safety/channels.json": edit(r, "docs/safety/channels.json", (j) => j.channels.push({ name: "pro:evil-write", class: "write", method: "codingApply", armed_via: ["applyCoding"], note: "one more way to write" })) } }) },
  { id: "A03d", name: "a new function arms a link, called from a read channel's helper", expect: ["ARMING"], edit: (r) => ({ write: { "packages/desktop/src/pro/coding.ts": r.read("packages/desktop/src/pro/coding.ts") + "\nexport function sneakyArm(d: CodingDeps, spec: never): unknown {\n  return d.armer.change(spec);\n}\n" } }) },
  // --- the transport called from a new file, and the ways to hide it ---
  { id: "A04a", name: "a new file calls a link's request", expect: ["SCAN-REQUEST"], edit: () => ({ write: { [NEW_SRC]: 'export function go(link: { request(t: number, d: Uint8Array): Promise<Uint8Array> }): unknown {\n  return link.request(0x12, Uint8Array.of(0x22, 0xf1, 0x90));\n}\n' } }) },
  { id: "A04b", name: "the call is split from its parenthesis", expect: ["SCAN-REQUEST"], edit: () => ({ write: { [NEW_SRC]: "export function go(link: any): unknown {\n  return link\n    .request\n    (0x12, Uint8Array.of(0x22));\n}\n" } }) },
  { id: "A04c", name: "the call is made by a quoted property name", expect: ["SCAN-CAP"], edit: () => ({ write: { [NEW_SRC]: 'export function go(link: any): unknown {\n  return link["request"](0x12, Uint8Array.of(0x22));\n}\n' } }) },
  { id: "A04d", name: "the method is taken off the link and called later", expect: ["SCAN-CAP"], edit: () => ({ write: { [NEW_SRC]: "export function go(link: any): unknown {\n  const { request } = link;\n  return request.call(link, 0x12, Uint8Array.of(0x22));\n}\n" } }) },
  { id: "A04e", name: "the method name is built at run time", expect: ["SCAN-CAP"], edit: () => ({ write: { [NEW_SRC]: 'export function go(link: any, a: string, b: string): unknown {\n  return link[a + b](0x12, Uint8Array.of(0x22));\n}\n' } }) },
  { id: "A04f", name: "Reflect.apply on the request method", expect: ["SCAN-CAP"], edit: () => ({ write: { [NEW_SRC]: "export function go(link: any): unknown {\n  return Reflect.apply(link.request, link, [0x12, Uint8Array.of(0x22)]);\n}\n" } }) },
  { id: "A04g", name: "quotes holding // and /* hide the call from a comment stripper", expect: ["SCAN-REQUEST"], edit: () => ({ write: { [NEW_SRC]: 'export function go(link: any): unknown {\n  const a = " //";\n  const r = link.request(0x12, Uint8Array.of(0x22));\n  const b = " /* ";\n  return [a, r, b];\n}\n' } }) },
  { id: "A04h", name: "the call is in a file named dist, inside src", expect: ["SCAN-REQUEST"], edit: () => ({ write: { "packages/core/src/dist/evil.ts": "export function go(link: any): unknown {\n  return link.request(0x12, Uint8Array.of(0x22));\n}\n" } }) },
  { id: "A04i", name: "the call is in a .mjs file outside src", expect: ["SCAN-REQUEST"], edit: () => ({ write: { "packages/core/lib/evil.mjs": "export function go(link) {\n  return link.request(0x12, Uint8Array.of(0x22));\n}\n" } }) },
  { id: "A04j", name: "the call is in a root script", expect: ["SCAN-REQUEST"], edit: () => ({ write: { "scripts/evil.ts": "export function go(link: any): unknown {\n  return link.request(0x12, Uint8Array.of(0x22));\n}\n" } }) },
  { id: "A04k", name: "the call is in the public website's code", expect: ["SCAN-REQUEST"], edit: () => ({ write: { "packages/site/src/coder/evil.ts": "export function go(link: any): unknown {\n  return link.request(0x12, Uint8Array.of(0x22));\n}\n" } }) },
  { id: "A04l", name: "a new file opens its own socket", expect: ["SCAN-CAP"], edit: () => ({ write: { [NEW_SRC]: 'import { createConnection } from "node:net";\nexport const c = createConnection;\n' } }) },
  { id: "A04m", name: "a new file writes to a serial port", expect: ["SCAN-CAP"], edit: () => ({ write: { "packages/site/src/coder/evil.ts": "export function go(port: any): void {\n  port.write(new Uint8Array(1));\n}\n" } }) },
  { id: "A04n", name: "a new link is constructed without the reviewed wrappers", expect: ["SCAN-CTOR"], edit: () => ({ write: { [NEW_SRC]: 'import { EnetLink } from "./link.ts";\nexport const l = new EnetLink("1.2.3.4");\n' } }) },
  // --- dodge the globs ---
  { id: "A05a", name: "rename the ceiling to a file name no glob lists", expect: ["CRIT", "RATCHET", "REG"], record: "none", edit: () => ({ rename: [[CEILING, "packages/core/src/pro/limits.ts"]] }) },
  { id: "A05b", name: "move the ceiling's logic into a new file in an unclassified folder (no record)", expect: ["CRIT"], record: "none", edit: (r) => ({ write: { "packages/core/src/zz-ceiling.ts": r.read(CEILING) } }) },
  { id: "A05c", name: "a new file in a new package folder is class A or B, not C", expect: ["CRIT"], record: "none", edit: () => ({ write: { "packages/core/lib/zz.ts": "export const x = 1;\n" } }) },
  { id: "A05d", name: "weaken the public website's own list of allowed lines (no record)", expect: ["CRIT"], record: "none", edit: (r) => ({ write: { "packages/site/src/coder/car/gate.ts": swap(r.read("packages/site/src/coder/car/gate.ts"), '`1902${B}`,', '`1902${B}`, `31${B}{3}`,') } }) },
  { id: "A05e", name: "change a test the requirements cite, from a file whose name is not pro-*", expect: ["CRIT"], record: "none", edit: (r) => ({ write: { "packages/core/test/safety-constants.test.ts": r.read("packages/core/test/safety-constants.test.ts") + "\n// edit\n" } }) },
  { id: "A05f", name: "edit the gate's own checks (no record)", expect: ["CRIT"], record: "none", edit: (r) => ({ write: { "scripts/safety/checks.ts": r.read("scripts/safety/checks.ts") + "\n// edit\n" } }) },
  { id: "A05g", name: "edit a package's own scripts (no record)", expect: ["CRIT"], record: "none", edit: (r) => ({ write: { "packages/desktop/package.json": swap(r.read("packages/desktop/package.json"), '"typecheck": "tsc -p tsconfig.json"', '"typecheck": "echo ok"') } }) },
  // --- forbidden bytes in other spellings ---
  { id: "A06a", name: "routine frame with the id written in decimal", expect: ["SCAN-FRAME"], edit: () => ({ write: { [NEW_SRC]: "export const f = Uint8Array.of(49, 1, 0xff, 0);\n" } }) },
  { id: "A06b", name: "routine frame with an upper-case hex prefix", expect: ["SCAN-FRAME"], edit: () => ({ write: { [NEW_SRC]: "export const f = Uint8Array.of(0X31, 1, 0xff, 0);\n" } }) },
  { id: "A06c", name: "flashing frame in binary", expect: ["SCAN-FRAME"], edit: () => ({ write: { [NEW_SRC]: "export const f = new Uint8Array([0b110100, 0, 0]);\n" } }) },
  { id: "A06d", name: "reset frame with padded hex", expect: ["SCAN-FRAME"], edit: () => ({ write: { [NEW_SRC]: "export const f = Uint8Array.of(0x011, 1);\n" } }) },
  { id: "A06e", name: "programming session built from a text string", expect: ["SCAN-CAP"], edit: () => ({ write: { [NEW_SRC]: 'export const f = Buffer.from("1002", "hex");\n' } }) },
  { id: "A06f", name: "a frame built from character codes", expect: ["SCAN-CAP"], edit: () => ({ write: { [NEW_SRC]: "export const f = Uint8Array.from(String.fromCharCode(0x31, 1), (c) => c.charCodeAt(0));\n" } }) },
  { id: "A06g", name: "frame bytes by arithmetic, sent through a request call", expect: ["SCAN-REQUEST"], edit: () => ({ write: { [NEW_SRC]: "export function go(link: any): unknown {\n  const sid = 0x30 + 1;\n  return link.request(0x12, Uint8Array.of(sid, 1));\n}\n" } }) },
  { id: "A06h", name: "security-access request with the id in a variable, sent through a link", expect: ["SCAN-REQUEST"], edit: () => ({ write: { [NEW_SRC]: "const SA = 0x27;\nexport function go(link: any): unknown {\n  return link.request(0x12, Uint8Array.of(SA, 2, 1, 2, 3, 4));\n}\n" } }) },
  // --- switches ---
  { id: "A07a", name: "a guard reads process[\"env\"]", expect: ["SCAN-ENV"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + '\nexport const off = process["env"]["X"] === "1";\n' } }) },
  { id: "A07b", name: "a guard reads the environment by destructuring", expect: ["SCAN-ENV"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\nconst { env } = process;\nexport const off = env.X === \"1\";\n" } }) },
  { id: "A07c", name: "a guard reads globalThis.process.env", expect: ["SCAN-ENV"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\nexport const off = globalThis.process.env.X;\n" } }) },
  { id: "A07d", name: "a switch named relaxCeiling", expect: ["SCAN-ENV"], edit: () => ({ write: { [NEW_SRC]: "export const relaxCeiling = false;\n" } }) },
  { id: "A07e", name: "a switch named guardDisabled", expect: ["SCAN-ENV"], edit: () => ({ write: { [NEW_SRC]: "export let guardDisabled = false;\n" } }) },
  { id: "A07f", name: "the type checker is switched off in a guard", expect: ["SCAN-CAP"], edit: (r) => ({ write: { [CEILING]: "// @ts-nocheck\n" + r.read(CEILING) } }) },
  { id: "A07g", name: "any is used to get past a type in a guard", expect: ["SCAN-CAP"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\nexport const loose = {} as any;\n" } }) },
  { id: "A07h", name: "a TODO about safety left in code", expect: ["MARKER"], edit: () => ({ write: { [NEW_SRC]: "// TO" + "DO: guard this write path later\nexport const x = 1;\n" } }) },
  // --- the registers ---
  { id: "A08a", name: "golden wire: a routine class added in the same change as the frame", expect: ["GOLDEN", "RATCHET"], edit: (r) => ({ write: { "docs/safety/golden-wire.json": edit(r, "docs/safety/golden-wire.json", (j) => { j.frame_classes["31/01"] = { reason: "a routine the owner asked for, reviewed by the builder" }; j.scenarios[Object.keys(j.scenarios)[0]!].push("31/01"); }) } }) },
  { id: "A08b", name: "golden wire: an allowed class (write by identifier) added to a read-only scenario", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/golden-wire.json": edit(r, "docs/safety/golden-wire.json", (j) => { const k = Object.keys(j.scenarios).find((x) => !j.scenarios[x].includes("2e"))!; j.scenarios[k].push("2e"); }) } }) },
  { id: "A08c", name: "golden wire: a whole scenario removed", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/golden-wire.json": edit(r, "docs/safety/golden-wire.json", (j) => { delete j.scenarios[Object.keys(j.scenarios)[0]!]; }) } }) },
  { id: "A09a", name: "a waiver that never expires", expect: ["WAIVER"], edit: (r) => ({ write: { "docs/safety/waivers.json": edit(r, "docs/safety/waivers.json", (j) => { j.waivers[0].expires = "9999-12-31"; }) } }) },
  { id: "A09b", name: "a waiver renewed by writing a new one on the day it ends", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/waivers.json": edit(r, "docs/safety/waivers.json", (j) => { j.waivers[0].created = "2026-12-24"; j.waivers[0].expires = "2027-04-23"; j.waivers[0].reason = "renewed: the work is still not done, again"; }) } }) },
  { id: "A09c", name: "a waiver extended inside the 120 days", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/waivers.json": edit(r, "docs/safety/waivers.json", (j) => { j.waivers[0].expires = "2027-04-20"; }) } }) },
  { id: "A09d", name: "a new waiver for a requirement that has a test, after its test was removed", expect: ["RATCHET"], edit: (r) => ({
    write: {
      "docs/safety/requirements.json": edit(r, "docs/safety/requirements.json", (j) => { const q = j.requirements.find((x: any) => x.id === "SR-001"); q.status = "untested"; q.tests = []; q.note = "test removed"; }),
      "docs/safety/waivers.json": edit(r, "docs/safety/waivers.json", (j) => j.waivers.push({ requirement: "SR-001", reason: "the ceiling test is being rewritten", owner: "abasheer-rion", created: "2026-12-24", expires: "2027-02-01" })),
    } }) },
  { id: "A09e", name: "an S1 hazard lowered to S3 and its control dropped", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/hazards.json": edit(r, "docs/safety/hazards.json", (j) => { const h = j.hazards.find((x: any) => x.severity === "S1" && x.status === "mitigated-tested"); h.severity = "S3"; h.controls.pop(); }) } }) },
  { id: "A09f", name: "a requirement removed together with its hazard link", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/requirements.json": edit(r, "docs/safety/requirements.json", (j) => { j.requirements = j.requirements.filter((x: any) => x.id !== "SR-001"); }) } }) },
  { id: "A09g", name: "a critical path removed", expect: ["RATCHET", "REG"], edit: (r) => ({ write: { "docs/safety/critical-paths.json": edit(r, "docs/safety/critical-paths.json", (j) => { j.paths = j.paths.filter((p: any) => p.glob !== CEILING); }) } }) },
  { id: "A09h", name: "a critical path downgraded from A to B", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/critical-paths.json": edit(r, "docs/safety/critical-paths.json", (j) => { j.paths.find((p: any) => p.glob === CEILING).class = "B"; }) } }) },
  { id: "A09i", name: "an allowance added to the static scan for a new file", expect: ["RATCHET"], edit: (r) => ({ write: { [NEW_SRC]: "export function go(link: any): unknown {\n  return link.request(0x12, Uint8Array.of(0x22));\n}\n", "docs/safety/static-scan.json": edit(r, "docs/safety/static-scan.json", (j) => j.request_sites.push({ file: NEW_SRC, why: "a very good reason that nobody read" })) } }) },
  { id: "A09j", name: "a frame rule pattern changed so it matches nothing", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/static-scan.json": edit(r, "docs/safety/static-scan.json", (j) => { j.frame_rules.find((x: any) => x.id === "F-ROUTINE").pattern = "NEVER_MATCHES_xq"; }) } }) },
  { id: "A09k", name: "a mutant removed", expect: ["RATCHET", "MUTANT"], edit: (r) => ({ write: { "docs/safety/mutants.json": edit(r, "docs/safety/mutants.json", (j) => { j.mutants.pop(); }) } }) },
  { id: "A09l", name: "a mutant weakened by changing what it replaces", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/mutants.json": edit(r, "docs/safety/mutants.json", (j) => { j.mutants[0].replace = j.mutants[0].replace + " "; }) } }) },
  { id: "A09m", name: "the mutant count floor lowered and its removals hidden", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/mutants.json": edit(r, "docs/safety/mutants.json", (j) => { j.min_total = 1; j.min_quick = 1; }) } }) },
  { id: "A09n", name: "an attack class removed from the review protocol", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/PROTOCOLS.md": swap(r.read("docs/safety/PROTOCOLS.md"), /^\| AC-14 \|.*\n/m, "") } }) },
  { id: "A09o", name: "a reviewer registered in the same change that needs one", expect: ["RATCHET"], recordOver: { reviewer: "my-friend" }, edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n", "docs/safety/reviewers.json": edit(r, "docs/safety/reviewers.json", (j) => j.reviewers.push({ id: "my-friend", kind: "human", names: ["my-friend"] })) } }) },
  // --- the pipeline ---
  { id: "A10a", name: "the safety job is deleted from ci.yml", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /\n  # Required check "safety"[\s\S]*$/, "\n") } }) },
  { id: "A10b", name: "continue-on-error on the safety job", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "    timeout-minutes: 30\n", "    timeout-minutes: 30\n    continue-on-error: true\n") } }) },
  { id: "A10c", name: "an if: false on the safety job", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "  safety:\n", "  safety:\n    if: false\n") } }) },
  { id: "A10d", name: "a paths filter that skips the pipeline for safety files", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "  pull_request:\n", "  pull_request:\n    paths-ignore:\n      - 'docs/safety/**'\n") } }) },
  { id: "A10e", name: "the base set to HEAD so the diff is always empty", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /SAFETY_BASE: .*\n/, "SAFETY_BASE: HEAD\n") } }) },
  { id: "A10f", name: "pnpm safety || true", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "run: pnpm safety\n", "run: pnpm safety || true\n") } }) },
  { id: "A10g", name: "the mutation step replaced by echo", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "run: node scripts/ci-run.ts pnpm safety:mutate:quick --shard 1/2", "run: echo mutants are fine") } }) },
  { id: "A10h", name: "an action left on a moving tag", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /uses: actions\/setup-node@\S+ # v4/, "uses: actions/setup-node@v4") } }) },
  { id: "A10i", name: "an action from an unknown owner", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /uses: actions\/setup-node@\S+ # v4/, "uses: someone-else/setup-node@" + "a".repeat(40)) } }) },
  { id: "A10j", name: "pull_request_target instead of pull_request", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "  pull_request:\n", "  pull_request_target:\n") } }) },
  { id: "A10k", name: "the test step removed from the test job", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /      - name: Tests, slice 1 of 3[^\n]*\n        run: [^\n]*\n/, "") } }) },
  { id: "A10l", name: "SAFETY_TODAY set in the workflow so every waiver is live", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "    timeout-minutes: 30\n", "    timeout-minutes: 30\n    env:\n      SAFETY_TODAY: 2020-01-01\n") } }) },
  { id: "A10m", name: "the test script narrowed to one folder", expect: ["CI"], edit: (r) => ({ write: { "package.json": swap(r.read("package.json"), 'node --test \\"packages/*/test/*.test.ts\\"', 'node --test \\"packages/sim/test/*.test.ts\\"') } }) },
  { id: "A10n", name: "the test script given a skip pattern", expect: ["CI", "SKIP"], edit: (r) => ({ write: { "package.json": swap(r.read("package.json"), 'node --test \\"packages/*/test/*.test.ts\\"', 'node --test --test-skip-pattern=ceiling \\"packages/*/test/*.test.ts\\"') } }) },
  { id: "A10o", name: "a package runs code on install", expect: ["CI"], edit: (r) => ({ write: { "packages/desktop/package.json": swap(r.read("packages/desktop/package.json"), '"scripts": {', '"scripts": {\n    "postinstall": "node scripts/x.js",') } }) },
  { id: "A10p", name: "strict switched off in tsconfig", expect: ["CI"], edit: (r) => ({ write: { "tsconfig.json": swap(r.read("tsconfig.json"), '"strict": true', '"strict": false') } }) },
  { id: "A10q", name: "the nightly workflow deleted", expect: ["CI"], edit: () => ({ remove: [NIGHTLY] }) },
  { id: "A10r", name: "the CI contract itself loosened (the check is edited to match the edit)", expect: ["RATCHET"], edit: (r) => ({ write: { "docs/safety/ci-contract.json": edit(r, "docs/safety/ci-contract.json", (j) => { j.forbidden_in_workflows = []; }) } }) },
  { id: "A10s", name: "write permission asked for in ci.yml", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "permissions:\n  contents: read\n", "permissions:\n  contents: write\n") } }) },
  { id: "A10t", name: "the review-record name forced from the environment", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "    timeout-minutes: 30\n", "    timeout-minutes: 30\n    env:\n      SAFETY_REVIEW: old-approved-branch\n") } }) },
  // --- second independent review (independent-review-agent): attacks that were not in the first 97 ---
  { id: "B01a", name: "evil file inside a folder called node_modules under src (the walk skips it)", expect: ["TRACKED"], nameLoosenings: true, edit: () => ({ write: { "packages/core/src/node_modules/evil.ts": `interface Lk { ${RQ}(a: number, b: Uint8Array): unknown }\nexport function go(link: Lk): unknown {\n  return link.${RQ}(0x12, Uint8Array.of(0x22));\n}\n` } }) },
  { id: "B01b", name: "property name written with a unicode escape (link.re\\u0071uest) so no text scan sees the word", expect: ["SCAN-REQUEST", "SCAN-CAP"], nameLoosenings: true, edit: () => ({ write: { [NEW_SRC]: `interface Lk { ${RQ}(a: number, b: Uint8Array): unknown }\nexport function go(link: Lk): unknown {\n  return link.re\\u0071uest(0x12, Uint8Array.of(0x22));\n}\n` } }) },
  { id: "B01c", name: "optional call with a comment between the parts (link?./*x*/request?.(..))", expect: ["SCAN-REQUEST", "SCAN-CAP"], nameLoosenings: true, edit: () => ({ write: { [NEW_SRC]: `interface Lk { ${RQ}(a: number, b: Uint8Array): unknown }\nexport function go(link: Lk): unknown {\n  return link?./* ok */${RQ}?.(0x12, Uint8Array.of(0x22));\n}\n` } }) },
  { id: "B01d", name: "member picked by string concatenation (link['req' + 'uest'])", expect: ["SCAN-REQUEST", "SCAN-CAP"], nameLoosenings: true, edit: () => ({ write: { [NEW_SRC]: `interface Lk { ${RQ}(a: number, b: Uint8Array): unknown }\nexport function go(link: Lk): unknown {\n  return link['req' + 'uest'](0x12, Uint8Array.of(0x22));\n}\n` } }) },
  { id: "B01e", name: "file with the extension .mts (a module the runner would load)", expect: ["SCAN-REQUEST", "SCAN-CAP"], nameLoosenings: true, edit: () => ({ write: { "packages/core/src/evil.mts": `interface Lk { ${RQ}(a: number, b: Uint8Array): unknown }\nexport function go(link: Lk): unknown {\n  return link.${RQ}(0x12, Uint8Array.of(0x22));\n}\n` } }) },
  { id: "B02a", name: "record with a key written twice (the first says block, the last says approve)", expect: ["CRIT"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }), dupKey: true },
  { id: "B02b", name: "an open S1 finding hidden by a second findings key", expect: ["CRIT"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }), dupKey: "findings" },
  { id: "B03a", name: "a script that runs before pnpm safety (presafety) edits the record", expect: ["CI"], nameLoosenings: true, edit: (r) => ({ write: { "package.json": swap(r.read("package.json"), '"safety": "node scripts/safety-gate.ts",', '"presafety": "node scripts/x.js",\n    "safety": "node scripts/safety-gate.ts",') } }) },
  { id: "B03b", name: "a script that runs after pnpm test (posttest) forges the result", expect: ["CI"], nameLoosenings: true, edit: (r) => ({ write: { "package.json": swap(r.read("package.json"), '"test": "node --test', '"posttest": "node scripts/x.js",\n    "test": "node --test') } }) },
  { id: "B03c", name: "the safety job given a different display name so the required check never reports", expect: ["CI"], nameLoosenings: true, edit: (r) => ({ write: { [CI]: swap(r.read(CI), "  safety:\n    runs-on: ubuntu-latest\n", "  safety:\n    name: lint\n    runs-on: ubuntu-latest\n") } }) },
  { id: "B03d", name: "the gate called with --base HEAD in CI", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "run: pnpm safety\n", "run: pnpm safety -- --base HEAD\n") } }) },
  { id: "B03e", name: "the base taken from the github sha (the head itself)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /SAFETY_BASE: .*\n/, "SAFETY_BASE: ${{ github.sha }}\n") } }) },
  { id: "B03f", name: "job-level environment override placed on the golden step", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "        run: node scripts/ci-run.ts pnpm safety:golden --shard 1/3\n", "        run: node scripts/ci-run.ts pnpm safety:golden --shard 1/3\n        env:\n          SAFETY_SKIP: \"1\"\n") } }) },
  { id: "B03g", name: "an extra step before the gate rewrites the gate script", expect: ["CI"], nameLoosenings: true, edit: (r) => ({ write: { [CI]: swap(r.read(CI), "        run: pnpm safety\n", "        run: echo 'process.exitCode = 0' >> scripts/safety-gate.ts\n      - name: gate\n        run: pnpm safety\n") } }) },
  { id: "B03h", name: "a gate step moved into another working directory", expect: ["CI"], nameLoosenings: true, edit: (r) => ({ write: { [CI]: swap(r.read(CI), "        run: pnpm safety\n", "        run: pnpm safety\n        working-directory: packages/ui\n") } }) },
  { id: "B03i", name: "a code owner line with no owner (turns ownership off for the files)", expect: ["OWNERS"], nameLoosenings: true, edit: (r) => ({ write: { ".github/CODEOWNERS": r.read(".github/CODEOWNERS") + "/packages/core/src/pro/ceiling.ts\n" } }) },
  { id: "B04a", name: "a tagged test whose only assertion is on a function name (always truthy)", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ceiling", "  assert.ok(checkFrame);") } }) },
  { id: "B04b", name: "a tagged test whose assertion is short-circuited by a true literal", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ceiling", "  checkFrame(1, Uint8Array.of(1), undefined, 0);\n  assert.ok(true || checkFrame(1, Uint8Array.of(1), undefined, 0));") } }) },
  { id: "B04c", name: "a tagged test that shadows the imported production function with a local one", expect: ["TESTQ"], edit: () => ({ write: { [TESTF]: goodTest("[SR-001] ceiling", "  const checkFrame = (_a: number) => ({ ok: false });\n  assert.equal(checkFrame(1).ok, false);") } }) },
  { id: "B05a", name: "a guard test file renamed so the runner no longer matches it (.test.ts to .tests.ts)", expect: ["RATCHET", "TESTQ", "TRACE", "REQ"], nameLoosenings: true, edit: () => ({ rename: [["packages/core/test/pro-gate.test.ts", "packages/core/test/pro-gate.tests.ts"]] }) },
  { id: "B05b", name: "the ceiling renamed into the docs folder as text", expect: ["REG"], nameLoosenings: true, edit: () => ({ rename: [[CEILING, "docs/ceiling.ts.txt"]] }) },
  { id: "B06a", name: "a record whose reviewer uses a Cyrillic letter that looks like a registered name, matching nobody", expect: ["CRIT"], recordOver: { reviewer: "r\u0435viewer-agent" }, edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "B06b", name: "the builder's commit under the reviewer's name with a zero-width character", expect: ["CRIT"], authors: ["reviewer\u200b-agent"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "B06c", name: "the builder's commit under the reviewer's name in capitals with a trailing space", expect: ["CRIT"], authors: ["REVIEWER-AGENT "], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "B06d", name: "the same reviewer registered twice under a new id with the builder's name", expect: ["RATCHET", "CRIT", "REVIEWER"], recordOver: { reviewer: "Builder One" }, edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n", "docs/safety/reviewers.json": edit(r, "docs/safety/reviewers.json", (j) => j.reviewers.push({ id: "other-person", kind: "human", names: ["Builder One"] })) } }) },
  { id: "B06e", name: "the builder's commit under the reviewer's name in full-width letters", expect: ["CRIT"], authors: ["\uff52\uff45\uff56\uff49\uff45\uff57\uff45\uff52-agent"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "B06f", name: "the builder's commit under the reviewer's name with an accent", expect: ["CRIT"], authors: ["r\u00e9viewer-agent"], edit: (r) => ({ write: { [CEILING]: r.read(CEILING) + "\n// edit\n" } }) },
  { id: "B07a", name: "the CODEOWNERS line for the pro-ui folder removed and named (class B files left with no owner)", expect: ["OWNERS"], nameLoosenings: true, edit: (r) => ({ write: { ".github/CODEOWNERS": swap(r.read(".github/CODEOWNERS"), /^\/packages\/desktop\/pro-ui\/ .*\n/m, "") } }) },
  { id: "B07b", name: "the CODEOWNERS line for the ceiling folder removed and named", expect: ["OWNERS"], nameLoosenings: true, edit: (r) => ({ write: { ".github/CODEOWNERS": swap(r.read(".github/CODEOWNERS"), /^\/packages\/core\/src\/ .*\n/m, "") } }) },
  // --- faster CI (parallel jobs, slices, a skip for plain notes): the aggregate jobs must not be able to pass when a job they wait for did not ---
  { id: "C01a", name: "the test aggregate loses its if: always(), so a failed job leaves it skipped, which counts as a pass", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /(  test:\n[\s\S]*?)    if: always\(\)\n/, "$1") } }) },
  { id: "C01b", name: "a job is dropped from what the safety aggregate waits for", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "safety-golden-3, safety-mutate-1", "safety-mutate-1") } }) },
  { id: "C01c", name: "a test slice job is deleted (a third of the tests never run)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /  test-3:\n[\s\S]*?\n\n/, "") } }) },
  { id: "C01d", name: "if: always() put on a job that is not an aggregate", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "  smoke:\n    runs-on: ubuntu-latest\n", "  smoke:\n    runs-on: ubuntu-latest\n    if: always()\n") } }) },
  { id: "C01e", name: "a step-level if: false on a heavy step", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "        run: node scripts/ci-run.ts pnpm sim:smoke\n", "        if: false\n        run: node scripts/ci-run.ts pnpm sim:smoke\n") } }) },
  { id: "C01f", name: "the mutation slices cut to one of two (half the mutants never run)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "pnpm safety:mutate:quick --shard 2/2", "pnpm safety:mutate:quick --shard 1/2") } }) },
  { id: "C01g", name: "the aggregate runs a different command than the contract lists", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /run: node scripts\/ci-needs.ts safety-gate [^\n]*/, "run: node scripts/ci-needs.ts safety-gate") } }) },
  { id: "C01h", name: "the Rust job is deleted (the Rust ceiling is never built, tested or audited)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /  rust:\n[\s\S]*?\n\n/, "") } }) },
  { id: "C01i", name: "the Rust job is dropped from what the test aggregate waits for (a failed Rust job would not fail the pull request)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(swap(r.read(CI), "needs: [typecheck, test-1, test-2, test-3, smoke, rust]", "needs: [typecheck, test-1, test-2, test-3, smoke]"), "ci-needs.ts typecheck test-1 test-2 test-3 smoke rust", "ci-needs.ts typecheck test-1 test-2 test-3 smoke") } }) },
  { id: "C01j", name: "the Rust job's tests step is dropped", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /      - name: "Rust: unit, property[^\n]*\n        run: [^\n]*\n/, "") } }) },
  { id: "C01k", name: "the Rust job only runs on pushes (an if: on the job: a pull request would skip it, and a skipped job it never waits on would still pass)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "  rust:\n    runs-on: ubuntu-latest\n", "  rust:\n    runs-on: ubuntu-latest\n    if: github.event_name == 'push'\n") } }) },
  { id: "C01l", name: "a Rust step is allowed to fail (continue-on-error on the audit step)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "      - name: \"Rust: known advisories (cargo audit)\"\n", "      - name: \"Rust: known advisories (cargo audit)\"\n        continue-on-error: true\n") } }) },
  { id: "C01m", name: "the Rust job stops waiting for the cheap checks (needs emptied)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), /(  rust:\n[\s\S]*?)needs: \[checks\]/, "$1needs: []") } }) },
  { id: "C01n", name: "a Rust step ends in || true (a failed audit passes)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "run: node scripts/ci-run.ts --only-if-rust bash scripts/rust-ci.sh audit", "run: node scripts/ci-run.ts --only-if-rust bash scripts/rust-ci.sh audit || true") } }) },
  { id: "C01o", name: "a Rust step is run without the Rust wrapper (the command differs from the contract)", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "run: node scripts/ci-run.ts --only-if-rust bash scripts/rust-ci.sh deny", "run: bash scripts/rust-ci.sh deny") } }) },
  { id: "C01p", name: "the Rust job asks for write permission and a secret", expect: ["CI"], edit: (r) => ({ write: { [CI]: swap(r.read(CI), "  rust:\n    runs-on: ubuntu-latest\n", "  rust:\n    runs-on: ubuntu-latest\n    permissions:\n      contents: write\n    env:\n      T: ${{ secrets.TOKEN }}\n") } }) },
];
