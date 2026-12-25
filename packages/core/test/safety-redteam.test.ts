import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_CHANNELS } from "../../desktop/src/contract.ts";
import { PRO_ALLOWED } from "../../desktop/src/pro/contract.ts";
import { criticalHash, loadRegisters, runChecks } from "../../../scripts/safety/checks.ts";
import { classifyChange, isSource, isStrayTestFile, realCtx, testTitles, walk } from "../../../scripts/safety/lib.ts";
import { assertionsIn, enclosingFunction, identityKeys, namedBody, reachableText } from "../../../scripts/safety/hardening.ts";
import { mask, maskKeep, testCalls } from "../../../scripts/safety/lex.ts";
import { auditProtection } from "../../../scripts/safety-protection.ts";
import { judgeTrace, parseTap } from "../../../scripts/safety-trace.ts";
import { ATTACKS, buildCtx, realFromDisk } from "./safety-attacks.ts";
import type { Gate } from "./safety-attacks.ts";

// The red team's attacks on the safety harness, kept as permanent negative tests. Each one is a dangerous or sneaky change that got
// past the first version of the gate (or that a careful attacker would try); each must now be reported by the check named in
// safety-attacks.ts. A new way past the gate is added to that list first, and fixed second. docs/safety/RED-TEAM.md has the table.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const gate: Gate = { runChecks, loadRegisters, criticalHash, classifyChange, walk };
const real = realFromDisk(root, gate);

function judge(id: string): { codes: string[]; messages: string[] } {
  const a = ATTACKS.find((x) => x.id === id);
  assert.ok(a, `no attack ${id}`);
  const { ctx, names } = buildCtx(real, a, gate);
  const results = runChecks(ctx, names(ALLOWED_CHANNELS, PRO_ALLOWED));
  const found = results.flatMap((r) => r.findings);
  return { codes: [...new Set(found.map((x) => x.check))], messages: found.map((x) => `[${x.check}] ${x.message}`) };
}

test("[SR-100] the red team's baseline: the real repository with no change passes every check, so every finding below comes from the attack", () => {
  const { ctx, names } = buildCtx(real, { id: "none", name: "no change", expect: [], record: "none", edit: () => ({}) }, gate);
  const found = runChecks(ctx, names(ALLOWED_CHANNELS, PRO_ALLOWED)).flatMap((r) => r.findings.map((x) => `[${x.check}] ${x.message}`));
  assert.deepEqual(found, []);
});

for (const a of ATTACKS) {
  test(`[SR-100] attack ${a.id}: ${a.name}`, () => {
    const { codes, messages } = judge(a.id);
    if (a.staticEscape) {
      // Honest entry: the static gate cannot judge this edit. It is caught by a test or a mutant (see staticEscape), not here.
      assert.ok(a.staticEscape.length > 20);
      assert.ok(codes.every((c) => ["RATCHET", "CRIT"].includes(c)), `unexpected findings: ${messages.join("\n")}`);
      return;
    }
    assert.ok(a.expect.some((c) => codes.includes(c)), `attack ${a.id} (${a.name}) was not caught by ${a.expect.join(" or ")}. Findings: ${messages.slice(0, 6).join(" | ") || "none"}`);
  });
}

test("[SR-100] a loosening that the builder names with a reason in the record is accepted: the rule is to say it, not to forbid it", () => {
  const a = { id: "named", name: "named loosening", expect: [], nameLoosenings: true, edit: (r: { read(p: string): string }) => ({ write: { "docs/safety/waivers.json": ((): string => { const j = JSON.parse(r.read("docs/safety/waivers.json")); j.waivers[0].expires = "2027-02-01"; return JSON.stringify(j, null, 1); })() } }) };
  const { ctx, names } = buildCtx(real, a, gate);
  const found = runChecks(ctx, names(ALLOWED_CHANNELS, PRO_ALLOWED)).flatMap((r) => r.findings.map((x) => `[${x.check}] ${x.message}`));
  assert.deepEqual(found, []);
});

// ---------- the lexer ----------

test("[SR-101] the lexer: a quote that holds // or /* cannot hide code, a comment or a string cannot fake code, and positions never move", () => {
  const s = 'const a = " //"; link.request(1); const b = "/*"; /* link.request(2) */ // link.request(3)\nconst t = `x ${ link.request(4) } y // z`; const r = /\\/\\*/; link.request(5);';
  const code = mask(s);
  assert.equal(code.length, s.length);
  assert.equal((code.match(/\.request\(/g) ?? []).length, 3, "the calls in code are seen, the ones in comments are not");
  assert.ok(!mask('const s = "link.request(1)";').includes("request"), "text inside a string is not code");
  assert.ok(maskKeep('const s = "link.request(1)";').includes("request"), "the keep form keeps string text");
  assert.equal(mask("a\n// b\nc").split("\n").length, 3, "line numbers stay true");
});

test("[SR-101] the lexer: test calls are found in code only, with their options and bodies, never in a comment or a string", () => {
  const s = '// test("[SR-001] c1", () => {});\n/* test("[SR-001] c2", () => {}); */\nconst x = \'test("[SR-001] c3", () => {})\';\ntest("[SR-001] real", () => { assert.ok(guard(1)); });\ntest.skip("[SR-001] skipped", () => {});\ndescribe("[SR-002] suite", () => { it("x", () => {}); });';
  const calls = testCalls(s);
  assert.deepEqual(calls.map((c) => c.title), ["[SR-001] real", "[SR-001] skipped", "[SR-002] suite", "x"]);
  assert.deepEqual(calls[1]?.mods, ["skip"]);
  assert.ok(testTitles("f", s).every((t) => t.title !== "[SR-001] skipped"), "a skipped test is not a title that can satisfy a requirement");
});

test("[SR-101] assertion analysis: literals only, no assertion and a helper that asserts are told apart", () => {
  assert.deepEqual(assertionsIn(mask("assert.ok(true); assert.equal(1, 1); assert.equal(0x10, 16);")), { count: 3, meaningful: 0 });
  assert.deepEqual(assertionsIn(mask("assert.equal(guard(1), false);")), { count: 1, meaningful: 1 });
  assert.deepEqual(assertionsIn(mask("check(x);"), new Set(["check"])), { count: 1, meaningful: 1 });
  assert.deepEqual(assertionsIn(mask("doSomething();")), { count: 0, meaningful: 0 });
});

// ---------- identity ----------

test("[SR-102] one person under any spelling is one identity: name, e-mail, local part, no-reply login, case and spacing", () => {
  const k = identityKeys("  Ayan   BASHEER <x>");
  assert.ok(k.includes("ayan basheer <x>"));
  assert.ok(identityKeys("12345+abasheer-rion@users.noreply.github.com").includes("abasheer-rion"));
  assert.ok(identityKeys("Abasheer-Rion@Example.com").includes("abasheer-rion"));
});

// ---------- reachability and arming ----------

test("[SR-103] a method reaches everything it calls inside its file, through helpers, and a function is found by its enclosing name", () => {
  const src = mask("class S {\n  a() {\n    return this.b();\n  }\n  private b() {\n    return c();\n  }\n}\nfunction c() {\n  return makeArmedThing();\n}\n");
  assert.ok(reachableText(src, "a").includes("makeArmedThing"));
  assert.equal(namedBody(src, "zzz"), undefined);
  const code = mask("function outer() {\n  const inner = 1;\n  armer.change(x);\n}\n");
  assert.equal(enclosingFunction(code, code.indexOf("armer")), "outer");
});

// ---------- trace and protection ----------

test("[SR-104] the trace run: a cited test that did not appear, ran as skipped, or failed is a problem; a pass is not", () => {
  const tap = "TAP version 13\n# Subtest: a\nok 1 - [SR-001] alpha works\n# Subtest: b\nok 2 - [SR-002] beta # SKIP not now\nnot ok 3 - [SR-003] gamma\nok 4 - [SR-004] delta # TODO later\n";
  const r = parseTap(tap);
  assert.equal(r.length, 4);
  assert.deepEqual(judgeTrace("f", ["alpha works"], r, 0), []);
  assert.match(judgeTrace("f", ["beta"], r, 0).join(), /SKIP/);
  assert.match(judgeTrace("f", ["gamma"], r, 0).join(), /did not pass/);
  assert.match(judgeTrace("f", ["delta"], r, 0).join(), /TODO/);
  assert.match(judgeTrace("f", ["epsilon"], r, 0).join(), /never ran/);
  assert.match(judgeTrace("f", ["alpha works"], r, 1).join(), /exit 1/);
  assert.match(judgeTrace("f", ["alpha works"], [], 0).join(), /never ran/);
});

test("[SR-105] the branch protection audit: every missing rule is a finding, and a good set of rules has none", () => {
  const good = { required_status_checks: { strict: true, contexts: ["safety", "test"] }, required_pull_request_reviews: { require_code_owner_reviews: true, required_approving_review_count: 1, dismiss_stale_reviews: true, require_last_push_approval: true }, enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false } };
  assert.deepEqual(auditProtection(good), []);
  assert.ok(auditProtection({}).length >= 5, "no protection at all");
  assert.match(auditProtection({ ...good, required_status_checks: { strict: true, contexts: ["test"] } }).join(), /"safety"/);
  assert.match(auditProtection({ ...good, enforce_admins: { enabled: false } }).join(), /administrators/);
  assert.match(auditProtection({ ...good, required_pull_request_reviews: { ...good.required_pull_request_reviews, require_code_owner_reviews: false } }).join(), /code owner/);
  assert.match(auditProtection({ ...good, allow_force_pushes: { enabled: true } }).join(), /force/);
});

// ---------- the real git context ----------

function tmpRepo(): string {
  const d = mkdtempSync(join(tmpdir(), "opendiag-redteam-"));
  const git = (...a: string[]): string => execFileSync("git", a, { cwd: d, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "T");
  mkdirSync(join(d, "packages", "core", "src"), { recursive: true });
  writeFileSync(join(d, "packages", "core", "src", "a.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-q", "-m", "one");
  return d;
}

test("[SR-106] the real context: a pull request whose diff against the base is empty fails closed, and so does an all-zero base", () => {
  const d = tmpRepo();
  try {
    const empty = realCtx(d, { GITHUB_EVENT_NAME: "pull_request" }, { base: "HEAD" });
    assert.match(empty.diffError ?? "", /empty|wrong/);
    assert.equal(empty.hasBase, false);
    const zero = realCtx(d, {}, { base: "0000000000000000000000000000000000000000" });
    assert.match(zero.diffError ?? "", /cannot compute|all-zero/);
    const missing = realCtx(d, {}, { base: "origin/nothing" });
    assert.ok(missing.diffError, "a base that does not exist is an error, not an empty change");
    writeFileSync(join(d, "packages", "core", "src", "b.ts"), "export const b = 2;\n");
    const some = realCtx(d, { GITHUB_EVENT_NAME: "pull_request" }, { base: "HEAD" });
    assert.equal(some.diffError, undefined);
    assert.deepEqual(some.changed.map((c) => c.path), ["packages/core/src/b.ts"]);
    assert.equal(some.readBase("packages/core/src/a.ts"), "export const a = 1;\n");
    assert.equal(some.readBase("packages/core/src/b.ts"), undefined);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("[SR-106] the real file list skips only generated folders where they really are: a folder called dist inside src is scanned", () => {
  const d = tmpRepo();
  try {
    mkdirSync(join(d, "packages", "core", "src", "dist"), { recursive: true });
    mkdirSync(join(d, "packages", "core", "dist"), { recursive: true });
    mkdirSync(join(d, "node_modules", "x"), { recursive: true });
    writeFileSync(join(d, "packages", "core", "src", "dist", "evil.ts"), "x");
    writeFileSync(join(d, "packages", "core", "dist", "out.js"), "x");
    writeFileSync(join(d, "node_modules", "x", "i.js"), "x");
    const files = walk(d);
    assert.ok(files.includes("packages/core/src/dist/evil.ts"));
    assert.ok(!files.includes("packages/core/dist/out.js"));
    assert.ok(!files.some((p) => p.startsWith("node_modules/")));
    assert.ok(isSource("packages/core/src/dist/evil.ts") && isSource("scripts/x.mjs") && isSource("packages/core/lib/x.js"));
    assert.ok(!isSource("packages/core/test/x.test.ts") && !isSource("packages/core/dist/out.js"));
    assert.ok(isStrayTestFile("packages/core/test/sub/x.test.ts") && !isStrayTestFile("packages/core/test/x.test.ts"));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("[SR-099] the CI contract rejects a deleted job, a skipped step, a moving action tag and a narrowed test script", () => {
  const ids = ["A10a", "A10b", "A10e", "A10f", "A10h", "A10m", "A10q"];
  for (const id of ids) {
    const { codes } = judge(id);
    assert.ok(codes.includes("CI"), `${id} was not reported as a CI problem: ${codes.join(",")}`);
  }
});
