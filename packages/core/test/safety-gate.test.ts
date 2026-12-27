import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_CHANNELS } from "../../desktop/src/contract.ts";
import { PRO_ALLOWED } from "../../desktop/src/pro/contract.ts";
import { classifyChange, dayNumber, memCtx, realCtx, sha256, testTitles, toRegExp } from "../../../scripts/safety/lib.ts";
import type { Changed, Ctx } from "../../../scripts/safety/lib.ts";
import { checkChannels, checkCriticalChange, checkEnvAndFlags, checkGoldenFile, checkMarkers, checkMutantList, checkRegisters, checkSkips, checkStaticScans, checkTraceability, criticalHash, loadRegisters, methodBody, runChecks, stripComments } from "../../../scripts/safety/checks.ts";
import { applyMutant, judge, runMutants } from "../../../scripts/safety-mutate.ts";
import { compare, frameClass } from "../../../scripts/safety-golden.ts";

// Tests of the safety gate itself. The gate is a guard, so it gets what every guard gets: negative tests that must fail,
// and a check that the real repository passes. Every fixture below is a small made-up repository held in memory.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const json = (v: unknown): string => JSON.stringify(v, null, 1);
// The marker words are joined so this file does not contain the marker the gate looks for.
const MARK = "TO" + "DO";
// Fixture sources are written with @T and @D so this file itself holds no test call, skip or only for the gate to find.
const src = (x: string): string => x.replaceAll("@T", "te" + "st").replaceAll("@D", "des" + "cribe").replaceAll("@S", "sk" + "ip").replaceAll("@O", "to" + "do");

const AC = ["AC-01", "AC-02", "AC-03"];
const GUARD = "packages/core/src/pro/ceiling.ts";
const TESTFILE = "packages/core/test/pro-ceiling.test.ts";
// A test that is real by the gate's own rules: node:test, one assertion that can fail, on a name imported from the guard.
const PASSING = src('import { @T } from "node:test";\nimport assert from "node:assert/strict";\nimport { open } from "../src/pro/ceiling.ts";\n\n@T("[SR-001] the ceiling blocks everything", () => {\n  assert.equal(open, true);\n});\n');
const REVIEW = "docs/safety/reviews/feature-x.json";

function repo(extra: Record<string, string> = {}): Record<string, string> {
  const files: Record<string, string> = {
    "docs/safety/hazards.json": json({ hazards: [{ id: "H-001", title: "a bad write", severity: "S1", controls: ["SR-001"], status: "mitigated-tested" }] }),
    "docs/safety/requirements.json": json({ requirements: [{ id: "SR-001", text: "the ceiling refuses it", hazards: ["H-001"], code: [GUARD], tests: [`${TESTFILE}::the ceiling blocks`], status: "tested" }] }),
    "docs/safety/critical-paths.json": json({
      default_class: "C",
      paths: [
        { class: "A", glob: GUARD, why: "ceiling" },
        { class: "A", glob: "docs/safety/**", why: "the documents" },
        { class: "B", glob: "packages/core/src/pro/**", why: "pro core" },
      ],
    }),
    "docs/safety/waivers.json": json({ waivers: [] }),
    "docs/safety/PROTOCOLS.md": AC.map((a) => `| ${a} | name | question |`).join("\n"),
    "docs/safety/static-scan.json": json({ frame_rules: [], request_sites: [], send_sites: [], arm_sites: [], constructor_rules: [], env_allow: [], capability_rules: [], forbidden_flag_pattern: "NEVER_MATCHES_ANYTHING_xq" }),
    "docs/safety/channels.json": json({ channels: [] }),
    "docs/safety/golden-wire.json": json({ frame_classes: { "22": { reason: "reads one block of data" } }, scenarios: { one: ["22"] } }),
    "docs/safety/mutants.json": json({ min_total: 1, min_quick: 1, must_cover: [GUARD], mutants: [{ id: "M-001", tier: "quick", file: GUARD, find: "const open = true;", replace: "const open = false;", why: "flip the guard", requirements: ["SR-001"], tests: [TESTFILE] }] }),
    [GUARD]: "export const open = true;\nexport const closed = 1;\n",
    "docs/safety/ci-contract.json": json({ version: 1, required_scripts: {}, forbidden_in_workflows: [], forbidden_env_names: [], action_owners: [], lifecycle_scripts_forbidden: [], tsconfig_flags_required: [], workflows: {} }),
    "package.json": json({ scripts: {} }),
    ".github/CODEOWNERS": "/packages/ @owner\n/docs/ @owner\n",
    "docs/safety/reviewers.json": json({ reviewers: [{ id: "reviewer-two", kind: "human", names: ["Reviewer Two"] }] }),
    [TESTFILE]: PASSING,
    ...extra,
  };
  return files;
}

const builder = "Builder One";
function record(files: Record<string, string>, changed: Changed[], over: Record<string, unknown> = {}): string {
  const ctx = memCtx(files, { changed });
  const reg = loadRegisters(ctx, [])!;
  return json({
    version: 1,
    class: classifyChange(reg.crit, changed).cls,
    date: "2026-12-24",
    builder,
    reviewer: "Reviewer Two",
    verdict: "approve",
    critical_files_sha256: criticalHash(ctx, reg.crit),
    checklist: Object.fromEntries(["classified", "hazards_and_requirements_named", "failing_test_first", "no_guard_loosened", "independent_review_done", "findings_fixed_and_rechecked", "full_gate_green", "docs_and_registers_updated"].map((k) => [k, true])),
    evidence: { mutation: true, fuzz: true, golden_wire: true, soak: "n/a: no write, clear, job or lock code changed" },
    attack_classes: { "AC-01": "attacked: tried a new request call site, the scan caught it", "AC-02": "n/a: no service id or session type was touched", "AC-03": "n/a: no target handling was touched" },
    findings: [],
    ...over,
  });
}

const check = (f: (c: Ctx) => { message: string }[], ctx: Ctx): string[] => f(ctx).map((x) => x.message);
const changedGuard: Changed[] = [{ status: "M", path: GUARD }];

// ---------- the repository itself ----------

test("[SR-070] the real repository passes every static check of the gate (the change-dependent rule is run by pnpm safety)", () => {
  // The change against the base is the job of pnpm safety. A shallow clone (CI test job) has no base ref, so drop that one finding here.
  const { diffError: _noBase, ...rest } = realCtx(root, {});
  // No base either: the loosening ratchet compares against the base and is also pnpm safety's job. Without this a local run with origin/main present
  // fails on any branch that adds a channel, a reviewer or a scan exception, which the review record names and this test cannot see.
  const ctx: Ctx = { ...rest, changed: [], authors: [], hasBase: false };
  const results = runChecks(ctx, { main: ALLOWED_CHANNELS, pro: PRO_ALLOWED });
  const findings = results.flatMap((r) => r.findings.map((x) => `${r.name}: ${x.message}`));
  assert.deepEqual(findings, []);
});

test("[SR-070] the made-up repository used by these tests passes, so a failure below is caused by the one thing changed", () => {
  const ctx = memCtx(repo());
  const results = runChecks(ctx, { main: [], pro: [] });
  assert.deepEqual(results.flatMap((r) => r.findings), []);
});

// ---------- critical-path change rule ----------

test("[SR-070] a change to the ceiling with no review record fails closed", () => {
  const ctx = memCtx(repo(), { changed: changedGuard });
  const m = check(checkCriticalChange, ctx);
  assert.equal(m.length, 1);
  assert.match(m[0]!, /no review record/);
  assert.match(m[0]!, /docs\/safety\/reviews\/feature-x\.json/);
});

test("[SR-070] a change that cannot be compared with its base fails closed instead of passing", () => {
  const ctx = memCtx(repo(), { changed: [], diffError: "cannot compute the change against origin/main" });
  assert.match(check(checkCriticalChange, ctx)[0]!, /cannot compute/);
});

test("[SR-070] a change that touches no critical path needs no review record", () => {
  const ctx = memCtx(repo({ "README.md": "x" }), { changed: [{ status: "M", path: "README.md" }] });
  assert.deepEqual(check(checkCriticalChange, ctx), []);
});

test("[SR-070] a complete review record by someone else passes", () => {
  const files = repo();
  const changed = changedGuard;
  files[REVIEW] = record(files, changed);
  assert.deepEqual(check(checkCriticalChange, memCtx(files, { changed })), []);
});

const broken = (over: Record<string, unknown>, ctxOver: Partial<Ctx> = {}): string[] => {
  const files = repo();
  files[REVIEW] = record(files, changedGuard, over);
  return check(checkCriticalChange, memCtx(files, { changed: changedGuard, ...ctxOver }));
};

test("[SR-070] a review by the builder, or by the author of a commit in the change, is refused", () => {
  assert.match(broken({ reviewer: "builder one" })[0]!, /the reviewer is the builder/);
  assert.match(broken({ reviewer: "Reviewer Two" }, { authors: ["Reviewer Two"] })[0]!, /authored a commit/);
});

test("[SR-070] a review of different files than the ones in the change is refused: a change after the review means a new review", () => {
  const files = repo();
  files[REVIEW] = record(files, changedGuard);
  files[GUARD] += "export const sneaky = true;\n";
  const m = check(checkCriticalChange, memCtx(files, { changed: changedGuard }));
  assert.match(m.join("\n"), /"critical_files_sha256" does not match/);
});

test("[SR-070] an open or accepted S1 or S2 finding blocks, a fixed one needs a regression test that exists, S3 may stay", () => {
  assert.match(broken({ findings: [{ id: "F1", class: "AC-01", severity: "S2", status: "open" }] }).join(), /No S1 or S2 may be open/);
  assert.match(broken({ findings: [{ id: "F1", class: "AC-01", severity: "S1", status: "accepted" }] }).join(), /No S1 or S2 may be open or accepted/);
  assert.match(broken({ findings: [{ id: "F1", class: "AC-01", severity: "S2", status: "fixed" }] }).join(), /needs a regression_test/);
  assert.match(broken({ findings: [{ id: "F1", class: "AC-01", severity: "S2", status: "fixed", regression_test: `${TESTFILE}::no such test` }] }).join(), /needs a regression_test/);
  assert.deepEqual(broken({ findings: [{ id: "F1", class: "AC-01", severity: "S2", status: "fixed", regression_test: `${TESTFILE}::the ceiling blocks` }, { id: "F2", class: "AC-02", severity: "S3", status: "open" }] }), []);
});

test("[SR-070] every checklist item must be literally true, the verdict must be approve, and evidence cannot be skipped for class A", () => {
  assert.match(broken({ checklist: { classified: true } }).join(), /checklist\.hazards_and_requirements_named is not true/);
  assert.match(broken({ verdict: "block" }).join(), /not "approve"/);
  assert.match(broken({ evidence: { mutation: "n/a: no guard code changed here", fuzz: true, golden_wire: true, soak: true } }).join(), /evidence\.mutation cannot be n\/a for a class A change/);
  assert.match(broken({ evidence: { mutation: true, fuzz: true, golden_wire: false, soak: true } }).join(), /evidence\.golden_wire must be true/);
  assert.match(broken({ evidence: { mutation: true, fuzz: true, golden_wire: "n/a: short", soak: true } }).join(), /evidence\.golden_wire/);
});

test("[SR-070] an empty review is a failed review: every attack class answered, at least one actually attacked", () => {
  assert.match(broken({ attack_classes: { "AC-01": "attacked: tried a thing", "AC-02": "n/a: not reachable here" } }).join(), /attack class AC-03 needs/);
  assert.match(broken({ attack_classes: { "AC-01": "n/a: not reachable here ok", "AC-02": "n/a: not reachable here ok", "AC-03": "n/a: not reachable here ok" } }).join(), /every attack class is n\/a/);
  assert.match(broken({ attack_classes: { "AC-01": "attacked: x", "AC-02": "n/a: ok fine", "AC-03": "n/a: ok fine" } }).join(), /AC-01 needs/);
  assert.match(broken({ attack_classes: { "AC-01": "attacked: tried it, result noted", "AC-02": "n/a: no service touched", "AC-03": "n/a: no target touched", "AC-99": "n/a: not a real class here" } }).join(), /AC-99 is not in/);
});

test("[SR-070] a class wrong for the change, a missing field or a bad date is refused", () => {
  assert.match(broken({ class: "B" }).join(), /but the change is class A/);
  assert.match(broken({ builder: "" }).join(), /"builder" is missing/);
  assert.match(broken({ date: "2026-13-40" }).join(), /not YYYY-MM-DD/);
  assert.match(broken({ date: "2027-01-01" }).join(), /in the future/);
});

test("[SR-070] deleting or renaming a guard file is a class A change, an unmatched file is class C, and review records are never critical", () => {
  const cp = JSON.parse(repo()["docs/safety/critical-paths.json"]!);
  assert.equal(classifyChange(cp, [{ status: "M", path: "packages/core/src/pro/other.ts" }]).cls, "B");
  assert.equal(classifyChange(cp, [{ status: "D", path: "packages/core/src/pro/other.ts" }]).cls, "A");
  assert.equal(classifyChange(cp, [{ status: "R", path: "elsewhere/x.ts", oldPath: GUARD }]).cls, "A");
  assert.equal(classifyChange(cp, [{ status: "M", path: "README.md" }]).cls, "C");
  assert.equal(classifyChange(cp, [{ status: "M", path: REVIEW }]).cls, "C");
  assert.equal(classifyChange(cp, [{ status: "M", path: "README.md" }, { status: "M", path: GUARD }]).cls, "A");
  assert.ok(toRegExp("a/**/b.ts").test("a/b.ts") && toRegExp("a/**/b.ts").test("a/x/y/b.ts") && !toRegExp("a/*.ts").test("a/x/b.ts"));
});

// ---------- traceability and waivers ----------

test("[SR-070] a requirement whose test does not carry its id fails, and so does one that cites a test that does not exist", () => {
  const files = repo({ [TESTFILE]: src('@T("the ceiling blocks everything", () => {});\n') });
  assert.match(check(checkTraceability, memCtx(files)).join("\n"), /does not carry \[SR-001\]/);
  const gone = repo({ [TESTFILE]: src('@T("[SR-001] something else", () => {});\n') });
  assert.match(check(checkTraceability, memCtx(gone)).join("\n"), /no test in .* has a name containing "the ceiling blocks"/);
  const typo = repo({ [TESTFILE]: src('@T("[SR-001][SR-777] the ceiling blocks", () => {});\n') });
  assert.match(check(checkTraceability, memCtx(typo)).join("\n"), /tagged \[SR-777\], which is not a requirement/);
});

test("[SR-070] a requirement marked tested with no test, or with a test that carries the tag only in a comment, fails", () => {
  const rq = JSON.parse(repo()["docs/safety/requirements.json"]!);
  rq.requirements[0].tests = [];
  assert.match(check(checkTraceability, memCtx(repo({ "docs/safety/requirements.json": json(rq) }))).join("\n"), /marked tested and cites no test/);
  const comment = repo({ [TESTFILE]: src('// [SR-001]\n@T("the ceiling blocks", () => {});\n') });
  assert.match(check(checkTraceability, memCtx(comment)).join("\n"), /does not carry/);
});

const untested = (waivers: unknown[]): Record<string, string> => {
  const rq = JSON.parse(repo()["docs/safety/requirements.json"]!);
  rq.requirements[0].status = "untested";
  rq.requirements[0].tests = [];
  rq.requirements[0].note = "no test yet";
  return repo({ "docs/safety/requirements.json": json(rq), "docs/safety/waivers.json": json({ waivers }) });
};
const waiver = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ requirement: "SR-001", reason: "the test needs a real car, which does not exist yet", owner: "owner-handle", created: "2026-12-01", expires: "2027-01-31", ...over });

test("[SR-070] an untested requirement with no waiver fails; with a live waiver it passes", () => {
  assert.match(check(checkTraceability, memCtx(untested([]))).join("\n"), /SR-001 is untested and has no live waiver/);
  assert.deepEqual(check(checkTraceability, memCtx(untested([waiver()]))), []);
});

test("[SR-070] an expired waiver fails, and so does one without an owner or reason, one that runs too long, or one for a requirement that has a test", () => {
  assert.match(check(checkTraceability, memCtx(untested([waiver({ expires: "2026-12-23" })]))).join("\n"), /expired on 2026-12-23/);
  assert.deepEqual(check(checkTraceability, memCtx(untested([waiver({ expires: "2026-12-24" })]))), [], "it is live on its last day");
  assert.match(check(checkTraceability, memCtx(untested([waiver({ owner: "" })]))).join("\n"), /no owner/);
  assert.match(check(checkTraceability, memCtx(untested([waiver({ reason: "later" })]))).join("\n"), /no reason/);
  assert.match(check(checkTraceability, memCtx(untested([waiver({ created: "2026-01-01", expires: "2027-12-31" })]))).join("\n"), /more than the 120-day limit/);
  assert.match(check(checkTraceability, memCtx(untested([waiver({ expires: "soon" })]))).join("\n"), /expires is not a date/);
  assert.match(check(checkTraceability, memCtx(untested([waiver({ requirement: "SR-404" })]))).join("\n"), /not a requirement/);
  const files = repo({ "docs/safety/waivers.json": json({ waivers: [waiver()] }) });
  assert.match(check(checkTraceability, memCtx(files)).join("\n"), /has a waiver but is tested: remove the waiver/);
  assert.match(check(checkTraceability, memCtx({ ...untested([]), "docs/safety/waivers.json": "{" })).join("\n"), /not valid JSON/);
});

test("[SR-070] the dates in a waiver are real dates", () => {
  assert.ok(Number.isNaN(dayNumber("2026-02-30")));
  assert.ok(Number.isNaN(dayNumber("26-1-1")));
  assert.equal(dayNumber("2026-12-25") - dayNumber("2026-12-24"), 1);
});

test("[SR-070] the registers: a hazard with no control, a requirement for a missing hazard, a missing file and an S1 accepted are all refused", () => {
  const hz = JSON.parse(repo()["docs/safety/hazards.json"]!);
  hz.hazards[0].controls = [];
  assert.match(check(checkRegisters, memCtx(repo({ "docs/safety/hazards.json": json(hz) }))).join("\n"), /H-001 has no control/);
  hz.hazards[0].controls = ["SR-001"];
  hz.hazards[0].severity = "S1";
  hz.hazards[0].status = "accepted";
  assert.match(check(checkRegisters, memCtx(repo({ "docs/safety/hazards.json": json(hz) }))).join("\n"), /can never be accepted/);
  const rq = JSON.parse(repo()["docs/safety/requirements.json"]!);
  rq.requirements[0].hazards = ["H-009"];
  assert.match(check(checkRegisters, memCtx(repo({ "docs/safety/requirements.json": json(rq) }))).join("\n"), /cites hazard H-009, which does not exist/);
  rq.requirements[0].hazards = ["H-001"];
  rq.requirements[0].code = ["packages/core/src/pro/missing.ts"];
  assert.match(check(checkRegisters, memCtx(repo({ "docs/safety/requirements.json": json(rq) }))).join("\n"), /does not exist/);
  const files = repo();
  delete files["docs/safety/critical-paths.json"];
  assert.match(check(checkRegisters, memCtx(files)).join("\n"), /critical-paths\.json is missing/);
});

// ---------- static scans ----------

const scanCfg = (over: Record<string, unknown>): string => json({ frame_rules: [], request_sites: [], send_sites: [], arm_sites: [], constructor_rules: [], env_allow: [], capability_rules: [], forbidden_flag_pattern: "NEVER_MATCHES_ANYTHING_xq", ...over });
const FRAME = "(?:Uint8Array\\.of\\()\\s*0x31\\b";
const reviewedWhy = "reviewed, sends only on the armed link";

test("[SR-066] a new file that calls a link's request fails until it is reviewed, and a listed file that stopped doing it fails too", () => {
  const files = repo({ "packages/core/src/new-reader.ts": "export const go = (t: { request(a: number, b: Uint8Array): unknown }) => t.request(1, Uint8Array.of(1));\n" });
  assert.match(check(checkStaticScans, memCtx(files)).join("\n"), /new-reader\.ts:1: calls a link's \.request\(/);
  const listed = { ...files, "docs/safety/static-scan.json": scanCfg({ request_sites: [{ file: "packages/core/src/new-reader.ts", why: reviewedWhy }] }) };
  assert.deepEqual(check(checkStaticScans, memCtx(listed)), []);
  const stale = { ...listed, "packages/core/src/new-reader.ts": "export const go = 1;\n" };
  assert.match(check(checkStaticScans, memCtx(stale)).join("\n"), /no longer matches: remove it/);
  const noWhy = { ...listed, "docs/safety/static-scan.json": scanCfg({ request_sites: [{ file: "packages/core/src/new-reader.ts", why: "" }] }) };
  assert.match(check(checkStaticScans, memCtx(noWhy)).join("\n"), /needs a reason/);
});

test("[SR-066] a call in a comment does not count, and a call in code after a comment does", () => {
  assert.equal(stripComments("// a.request(1)\nconst x = 1; /* b.request(2) */\n").includes("request"), false);
  assert.ok(stripComments("const s = 'a//b'; t.request(1);").includes("t.request(1)"));
  assert.ok(stripComments('const g = "packages/*/src/**/*.ts"; t.request(1);').includes("t.request(1)"));
  const files = repo({ "packages/core/src/commented.ts": "// t.request(1)\nexport const a = 1;\n" });
  assert.deepEqual(check(checkStaticScans, memCtx(files)), []);
});

test("[SR-001] a new file that builds a forbidden frame (a routine, here) fails, and so does a new armed link or a new link construction", () => {
  const cfg = scanCfg({ frame_rules: [{ id: "F-ROUTINE", why: "builds a routine request", pattern: FRAME, allow: [] }], arm_sites: [], constructor_rules: [{ class: "WriteTransport", why: "can send writes", allow: [] }] });
  const files = repo({
    "docs/safety/static-scan.json": cfg,
    "packages/lab/src/sneaky.ts": "export const f = Uint8Array.of(0x31, 1, 0xff, 0);\n",
    "packages/desktop/src/other.ts": "const a = arm(link, spec);\nconst w = new WriteTransport(inner);\n",
  });
  const m = check(checkStaticScans, memCtx(files)).join("\n");
  assert.match(m, /sneaky\.ts:1: F-ROUTINE/);
  assert.match(m, /other\.ts:1: builds an armed link/);
  assert.match(m, /other\.ts:2: builds a WriteTransport/);
  const ok = repo({ "docs/safety/static-scan.json": cfg, "packages/lab/src/fine.ts": "export const f = Uint8Array.of(0x22, 1, 2);\nconst disarmed = disarm();\n" });
  assert.deepEqual(check(checkStaticScans, memCtx(ok)), [], "a read, and a call named disarm, are not hits");
});

test("[SR-001] an environment variable or a storage key read in a guard file fails, whatever the list says, and a flag name that turns a guard off fails anywhere", () => {
  const cfg = scanCfg({ env_allow: [{ file: GUARD, why: "this must never be honoured, even listed" }], forbidden_flag_pattern: "\\b(?:disable|skip|bypass)_?(?:ceiling|checkFrame|readBack)\\b" });
  const files = repo({ "docs/safety/static-scan.json": cfg, [GUARD]: "export const off = process.env.OPENDIAG_SKIP;\n" });
  assert.match(check(checkEnvAndFlags, memCtx(files)).join("\n"), /ceiling\.ts:1: a class A guard file reads the environment/);
  const free = repo({ "packages/core/src/pro/helper.ts": "export const x = process.env.HOME;\n" });
  assert.match(check(checkEnvAndFlags, memCtx(free)).join("\n"), /helper\.ts:1: reads process\.env/);
  const flag = repo({ "docs/safety/static-scan.json": cfg, "packages/core/src/pro/flag.ts": "export const disableCeiling = false;\nexport const skip_readBack = 1;\n" });
  assert.match(check(checkEnvAndFlags, memCtx(flag)).join("\n"), /flag\.ts:1: "disableCeiling" looks like a switch/);
});

test("[SR-072] an unresolved safety marker in code fails", () => {
  const files = repo({ "packages/desktop/src/x.ts": `// ${MARK} safety: check the voltage later\nexport const a = 1;\n`, "packages/desktop/src/y.ts": `// ${MARK}(safety) remove\n` });
  const m = check(checkMarkers, memCtx(files)).join("\n");
  assert.match(m, /x\.ts:1: an unresolved safety marker/);
  assert.match(m, /y\.ts:1/);
  assert.deepEqual(check(checkMarkers, memCtx(repo({ "packages/desktop/src/z.ts": `// ${MARK}: make the button blue\n` }))), []);
});

test("[SR-072] a skipped, to-do or only-ed safety test fails, and .only fails anywhere", () => {
  const safety = (body: string): Record<string, string> => repo({ [TESTFILE]: src(`${body}\n`) });
  assert.match(check(checkSkips, memCtx(safety('@T.@S("[SR-001] the ceiling blocks", () => {});'))).join(), /skip/);
  assert.match(check(checkSkips, memCtx(safety('@T("[SR-001] the ceiling blocks", { @S: true }, () => {});'))).join(), /skip/);
  assert.match(check(checkSkips, memCtx(safety('@T("[SR-001] the ceiling blocks", { @O: "later" }, () => {});'))).join(), /skip/);
  assert.match(check(checkSkips, memCtx(safety('@D.@S("x", () => {});'))).join(), /skipped/);
  assert.match(check(checkSkips, memCtx(safety('@T.only("[SR-001] the ceiling blocks", () => {});'))).join(), /turns every other test off/);
  const other = repo({ "packages/site/test/page.test.ts": src('@T.only("a page", () => {});\n') });
  assert.match(check(checkSkips, memCtx(other)).join(), /page\.test\.ts:1: .*turns every other test off/);
  const pkg = repo({ "package.json": '{"scripts":{"test":"node --test --test-skip-pattern=ceiling"}}' });
  assert.match(check(checkSkips, memCtx(pkg)).join(), /package\.json/);
  assert.deepEqual(check(checkSkips, memCtx(repo({ "packages/app/test/memory.test.ts": 'remember("A", { skip: [1] });\n' }))), []);
});

test("[SR-072] test titles are found in plain strings, template strings and nested describes", () => {
  const t = testTitles("x.test.ts", src('@T("a [SR-001] b", () => {});\n  it(`c ${1} [SR-002]`, () => {});\n@D("d", () => { @T.@S("e", () => {}); });\n'));
  assert.deepEqual(t.map((x) => x.title), ["a [SR-001] b", "c ${1} [SR-002]", "d"]);
  // A skipped test is not a title that can satisfy a requirement, so it is left out on purpose.
});

// ---------- channels ----------

const chan = (channels: unknown[]): string => json({ channels });
const e = (over: Record<string, unknown>): Record<string, unknown> => ({ name: "pro:status", class: "read", method: "statusFresh", note: "reads the checks", ...over });
const proFiles = (extra: Record<string, string> = {}): Record<string, string> => ({
  "packages/desktop/src/pro/contract.ts": 'export const PRO_CHANNELS = {\n  status: "pro:status",\n  apply: "pro:apply",\n} as const;\n',
  "packages/desktop/src/pro/handlers.ts": "export const d = (s) => {\n  switch (channel) {\n    case PRO_CHANNELS.status:\n      return s.statusFresh();\n    case PRO_CHANNELS.apply:\n      return s.applyIt();\n  }\n};\n",
  "packages/desktop/src/pro/session.ts": "class S {\n  statusFresh() {\n    return 1;\n  }\n  async applyIt() {\n    return applyCoding(this.codingDeps());\n  }\n}\n",
  "packages/desktop/src/pro/coding.ts": "export async function applyCoding(d) {\n  return d.armer.change(1);\n}\n",
  ...extra,
});
const names = { main: [] as string[], pro: ["pro:status", "pro:apply"] };
const applyEntry = e({ name: "pro:apply", class: "write", method: "applyIt", armed_via: ["applyCoding"] });

test("[SR-068][SR-070] a new channel that is not in the reviewed list fails, and a listed channel that is gone fails", () => {
  const files = repo({ ...proFiles(), "docs/safety/channels.json": chan([e({})]) });
  assert.match(checkChannels(memCtx(files), names).map((x) => x.message).join("\n"), /channel pro:apply exists in the code but is not in docs\/safety\/channels\.json/);
  const gone = repo({ ...proFiles(), "docs/safety/channels.json": chan([e({}), applyEntry, e({ name: "pro:old", method: "x" })]) });
  assert.match(checkChannels(memCtx(gone), names).map((x) => x.message).join("\n"), /pro:old is in docs\/safety\/channels\.json but not in the code/);
  const fine = repo({ ...proFiles(), "docs/safety/channels.json": chan([e({}), applyEntry]) });
  assert.deepEqual(checkChannels(memCtx(fine), names), []);
});

test("[SR-068] a read channel whose handler reaches arming code fails, and a write channel must reach it through the armer", () => {
  const sneaky = repo({ ...proFiles({ "packages/desktop/src/pro/session.ts": "class S {\n  statusFresh() {\n    return this.makeArmed();\n  }\n  async applyIt() {\n    return applyCoding(1);\n  }\n}\n" }), "docs/safety/channels.json": chan([e({}), applyEntry]) });
  assert.match(checkChannels(memCtx(sneaky), names).map((x) => x.message).join("\n"), /channel pro:status is class read but statusFresh\(\) reaches arming or writing code/);
  const noArmer = repo({ ...proFiles({ "packages/desktop/src/pro/coding.ts": "export async function applyCoding(d) {\n  return 1;\n}\n" }), "docs/safety/channels.json": chan([e({}), applyEntry]) });
  assert.match(checkChannels(memCtx(noArmer), names).map((x) => x.message).join("\n"), /never arms through the session's armer/);
  const wrong = repo({ ...proFiles({ "packages/desktop/src/pro/session.ts": "class S {\n  statusFresh() {\n    return 1;\n  }\n  async applyIt() {\n    return 2;\n  }\n}\n" }), "docs/safety/channels.json": chan([e({}), applyEntry]) });
  assert.match(checkChannels(memCtx(wrong), names).map((x) => x.message).join("\n"), /applyIt\(\) does not call applyCoding\(\)/);
  const unarmed = repo({ ...proFiles(), "docs/safety/channels.json": chan([e({}), e({ name: "pro:apply", class: "write", method: "applyIt" })]) });
  assert.match(checkChannels(memCtx(unarmed), names).map((x) => x.message).join("\n"), /must name what arms for it/);
  const lies = repo({ ...proFiles(), "docs/safety/channels.json": chan([e({}), { ...applyEntry, method: "somethingElse" }]) });
  assert.match(checkChannels(memCtx(lies), names).map((x) => x.message).join("\n"), /dispatcher calls applyIt\(\) but .* says somethingElse\(\)/);
  const direct = repo({ ...proFiles({ "packages/desktop/src/pro/handlers.ts": "export const d = (s) => {\n  switch (channel) {\n    case PRO_CHANNELS.status:\n      return s.statusFresh();\n    case PRO_CHANNELS.apply:\n      return s.applyIt();\n  }\n  arm(link, spec);\n};\n" }), "docs/safety/channels.json": chan([e({}), applyEntry]) });
  assert.match(checkChannels(memCtx(direct), names).map((x) => x.message).join("\n"), /dispatcher reaches arming/);
  const mainWrite = repo({ ...proFiles(), "docs/safety/channels.json": chan([e({}), applyEntry, e({ name: "x:write", class: "write", method: undefined })]) });
  assert.match(checkChannels(memCtx(mainWrite), { main: ["x:write"], pro: names.pro }).map((x) => x.message).join("\n"), /plain desktop list and is class write/);
});

test("[SR-068] a method body is found by name, one-line methods included", () => {
  const src = "class S {\n  a() {\n    one;\n  }\n  async b(x: number) {\n    two;\n  }\n  c() { return 3; }\n}\n";
  assert.equal(methodBody(src, "a"), "  a() {\n    one;\n  }");
  assert.match(methodBody(src, "b")!, /two/);
  assert.equal(methodBody(src, "c"), "  c() { return 3; }");
  assert.equal(methodBody(src, "d"), undefined);
});

// ---------- golden wire and mutants ----------

test("[SR-070] the golden file: a class with no reviewed reason, an UNREVIEWED one and a class that may never reach the wire all fail", () => {
  const g = (frame_classes: Record<string, unknown>, scenarios: Record<string, string[]>): Record<string, string> => repo({ "docs/safety/golden-wire.json": json({ frame_classes, scenarios }) });
  assert.match(check(checkGoldenFile, memCtx(g({}, { s: ["22"] }))).join(), /has no reviewed reason/);
  assert.match(check(checkGoldenFile, memCtx(g({ "22": { reason: "UNREVIEWED: say why a job sends this" } }, { s: ["22"] }))).join(), /has no reviewed reason/);
  assert.match(check(checkGoldenFile, memCtx(g({ "31": { reason: "a routine, for a long and good reason" } }, { s: ["31"] }))).join(), /may never appear on the wire/);
  assert.match(check(checkGoldenFile, memCtx(g({ "10/02": { reason: "programming session, said to be fine" } }, { s: ["10/02"] }))).join(), /may never appear/);
  assert.match(check(checkGoldenFile, memCtx(g({ "22": { reason: "reads one block of data" } }, { s: [] }))).join(), /empty record proves nothing/);
  assert.match(check(checkGoldenFile, memCtx(g({ "22": { reason: "reads one block of data" }, "2e": { reason: "writes a block of data" } }, { s: ["22"] }))).join(), /no scenario uses it/);
});

test("[SR-070] golden wire: a scenario that emits a frame class outside its stored set fails, a missing or renamed scenario fails, a shrunk one only warns", () => {
  const golden = { version: 1, frame_classes: { "22": { reason: "reads a block of data" }, "2e": { reason: "writes a listed block" } }, scenarios: { a: ["22"], b: ["22", "2e"] }, silent_scenarios: ["quiet"] };
  const seen = (o: Record<string, string[]>, ran: string[]) => ({ seen: new Map(Object.entries(o).map(([k, v]) => [k, new Map(v.map((c) => [c, 1]))])), ran });
  assert.deepEqual(compare(golden, seen({ a: ["22"], b: ["22", "2e"] }, ["a", "b", "quiet"]), true), { errors: [], warnings: [] });
  assert.match(compare(golden, seen({ a: ["22", "2e"], b: ["22", "2e"] }, ["a", "b", "quiet"]), false).errors.join(), /scenario a emitted frame class 2e, which is not in its golden set/);
  assert.match(compare(golden, seen({ a: ["22"], b: ["22", "2e"], c: ["22"] }, ["a", "b", "c", "quiet"]), false).errors.join(), /scenario c is not in the golden file/);
  assert.match(compare(golden, seen({ a: ["22"] }, ["a"]), false).errors.join(), /golden scenario b did not run/);
  assert.match(compare(golden, seen({ a: ["22"], b: ["22", "2e"], quiet: ["22"] }, ["a", "b", "quiet"]), false).errors.join(), /listed as silent but now emits/);
  assert.match(compare(golden, seen({ a: ["22"], b: ["22", "2e"] }, ["a", "b", "quiet", "newsilent"]), false).errors.join(), /newsilent ran and sent no frame/);
  assert.match(compare(golden, seen({ a: ["22"], b: ["22", "31"] }, ["a", "b", "quiet"]), false).errors.join(), /frame class 31, which may never reach the wire/);
  const shrunk = seen({ a: ["22"], b: ["22"] }, ["a", "b", "quiet"]);
  assert.equal(compare(golden, shrunk, false).errors.length, 0);
  assert.equal(compare(golden, shrunk, false).warnings.length, 1);
  assert.equal(compare(golden, shrunk, true).errors.length, 1);
  const noReason = { ...golden, frame_classes: { "22": { reason: "UNREVIEWED: why" }, "2e": { reason: "writes a listed block" } } };
  assert.match(compare(noReason, seen({ a: ["22"], b: ["22", "2e"] }, ["a", "b", "quiet"]), false).errors.join(), /frame class 22 has no reviewed reason/);
});

test("[SR-070] frame classes: the service id, and the sub-function where it changes the meaning", () => {
  assert.equal(frameClass(Uint8Array.of(0x22, 0xf1, 0x90)), "22");
  assert.equal(frameClass(Uint8Array.of(0x10, 0x03)), "10/03");
  assert.equal(frameClass(Uint8Array.of(0x10, 0x82)), "10/02", "the suppress-reply bit is not part of the class");
  assert.equal(frameClass(Uint8Array.of(0x27, 0x01)), "27/seed");
  assert.equal(frameClass(Uint8Array.of(0x27, 0x03)), "27/seed");
  assert.equal(frameClass(Uint8Array.of(0x27, 0x02, 1, 2)), "27/key");
  assert.equal(frameClass(Uint8Array.of(0x3e, 0x80)), "3e/00");
  assert.equal(frameClass(Uint8Array.of(0x2e, 0x30, 0x00, 1)), "2e");
  assert.equal(frameClass(new Uint8Array()), "empty");
});

test("[SR-069] the mutant list: a mutant whose text is gone or ambiguous, with too few mutants, or a guard file with none, fails", () => {
  const mf = (over: Record<string, unknown>, m: Record<string, unknown> = {}): Record<string, string> => repo({ "docs/safety/mutants.json": json({ min_total: 1, min_quick: 1, must_cover: [GUARD], mutants: [{ id: "M-001", tier: "quick", file: GUARD, find: "const open = true;", replace: "const open = false;", why: "flip the guard", requirements: ["SR-001"], tests: [TESTFILE], ...m }], ...over }) });
  assert.deepEqual(check(checkMutantList, memCtx(mf({}))), []);
  assert.match(check(checkMutantList, memCtx(mf({}, { find: "const nowhere = 1;" }))).join(), /occurs 0 times/);
  assert.match(check(checkMutantList, memCtx(mf({}, { find: "export const" }))).join(), /occurs 2 times/);
  assert.match(check(checkMutantList, memCtx(mf({}, { replace: "const open = true;" }))).join(), /equals the original/);
  assert.match(check(checkMutantList, memCtx(mf({}, { tests: ["packages/core/test/nothing.test.ts"] }))).join(), /tests are missing/);
  assert.match(check(checkMutantList, memCtx(mf({}, { requirements: ["SR-404"] }))).join(), /not a requirement/);
  assert.match(check(checkMutantList, memCtx(mf({ min_total: 5 }))).join(), /only 1 mutants, at least 5/);
  assert.match(check(checkMutantList, memCtx(mf({ min_quick: 3 }))).join(), /only 1 quick mutants/);
  assert.match(check(checkMutantList, memCtx(mf({ must_cover: [GUARD, "packages/core/src/pro/lock.ts"] }))).join(), /lock\.ts has no mutant/);
});

// ---------- the mutation tool ----------

test("[SR-069] a mutant is applied only when its text is in the file exactly once", () => {
  assert.equal(applyMutant("a b a", { find: "b", replace: "c" }), "a c a");
  assert.equal(applyMutant("a b b", { find: "b", replace: "c" }), undefined);
  assert.equal(applyMutant("a", { find: "b", replace: "c" }), undefined);
  assert.equal(applyMutant("a", { find: "", replace: "c" }), undefined);
  assert.equal(applyMutant("cost $1", { find: "$1", replace: "$&$&" }), "cost $&$&", "no replacement pattern is interpreted");
});

test("[SR-069] a failing test is a kill, a green run is a survivor, a build error or a hang is inconclusive, never a kill", () => {
  assert.deepEqual(judge({ code: 0, out: "ok 1 - x", timedOut: false }), { outcome: "survived" });
  assert.deepEqual(judge({ code: 1, out: "not ok 1 - the guard holds\n", timedOut: false }), { outcome: "killed", killedBy: "the guard holds" });
  assert.equal(judge({ code: 1, out: "not ok 1 - packages/core/test/a.test.ts\nSyntaxError: Unexpected token", timedOut: false }).outcome, "invalid");
  assert.equal(judge({ code: 1, out: "boom", timedOut: false }).outcome, "invalid");
  assert.equal(judge({ code: null, out: "", timedOut: true }).outcome, "timeout");
});

test("[SR-069] the mutation tool kills a mutant the tests notice and reports one they do not, without touching the original files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "safety-mut-"));
  try {
    mkdirSync(join(dir, "src"));
    mkdirSync(join(dir, "test"));
    const guard = "export const limit = 10;\nexport const check = (n: number): boolean => n < limit;\nexport const unused = (n: number): boolean => n !== 99;\n";
    writeFileSync(join(dir, "src/guard.ts"), guard);
    writeFileSync(join(dir, "test/guard.test.ts"), 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { check } from "../src/guard.ts";\ntest("refuses the limit", () => { assert.equal(check(10), false); assert.equal(check(1), true); });\n');
    const base = { tier: "quick" as const, file: "src/guard.ts", why: "t", requirements: [], tests: ["test/guard.test.ts"] };
    const mutants = [
      { ...base, id: "K", find: "n < limit", replace: "n <= limit" },
      { ...base, id: "S", find: "n !== 99", replace: "n !== 98" },
      { ...base, id: "B", find: "export const limit = 10;", replace: "export const limit = ;" },
      { ...base, id: "G", find: "n < limit", replace: "true" },
    ];
    const r = await runMutants({ root: dir, mutants, jobs: 2, timeoutMs: 60_000 });
    assert.deepEqual(r.baselineFailures, []);
    const by = Object.fromEntries(r.results.map((x) => [x.id, x.outcome]));
    assert.deepEqual(by, { K: "killed", S: "survived", B: "invalid", G: "killed" });
    assert.equal(r.killed, 2);
    assert.equal(r.survived, 1);
    assert.equal(r.inconclusive, 1);
    assert.equal(readFileSync(join(dir, "src/guard.ts"), "utf8"), guard, "the real tree is untouched");
    // A baseline that is already red means no kill can be trusted.
    writeFileSync(join(dir, "test/guard.test.ts"), 'import { test } from "node:test";\ntest("red", () => { throw new Error("no"); });\n');
    const red = await runMutants({ root: dir, mutants: [mutants[0]!], jobs: 1, timeoutMs: 60_000 });
    assert.equal(red.baselineFailures.length, 1);
    assert.equal(red.killed, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("[SR-069] the real mutant list is large enough and the quick tier is a real subset", () => {
  const doc = JSON.parse(readFileSync(join(root, "docs/safety/mutants.json"), "utf8")) as { mutants: { tier: string; file: string }[] };
  assert.ok(doc.mutants.length >= 40, `${doc.mutants.length} mutants`);
  assert.ok(doc.mutants.filter((m) => m.tier === "quick").length >= 20);
  assert.ok(new Set(doc.mutants.map((m) => m.file)).size >= 12, "spread over at least 12 guard files");
});

test("[SR-070] a hash of the changed critical files ignores review records and moves when a file moves", () => {
  const files = repo({ [REVIEW]: "{}" });
  const ctx = (f: Record<string, string>, c: Changed[]) => memCtx(f, { changed: c });
  const cp = loadRegisters(memCtx(files), [])!.crit;
  const h1 = criticalHash(ctx(files, changedGuard), cp);
  assert.equal(h1, criticalHash(ctx(files, [...changedGuard, { status: "A", path: REVIEW }]), cp), "adding the record does not change the hash");
  assert.notEqual(h1, criticalHash(ctx({ ...files, [GUARD]: "export const open = false;\n" }, changedGuard), cp));
  assert.notEqual(h1, criticalHash(ctx(Object.fromEntries(Object.entries(files).filter(([k]) => k !== GUARD)), [{ status: "D", path: GUARD }]), cp));
  assert.equal(sha256("a").length, 64);
});

test("[SR-070] pnpm safety, the nightly workflow and the pull request template are in place", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  for (const k of ["safety", "safety:golden", "safety:mutate", "safety:mutate:quick", "safety:all"]) assert.ok(pkg.scripts[k], k);
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /^ {2}safety:/m);
  assert.match(ci, /pnpm safety\b/);
  assert.match(ci, /safety:golden/);
  assert.match(ci, /safety:mutate:quick/);
  assert.match(ci, /fetch-depth: 0/, "the gate needs history to diff against the base");
  const nightly = readFileSync(join(root, ".github/workflows/nightly.yml"), "utf8");
  assert.match(nightly, /schedule:/);
  assert.match(nightly, /OPENDIAG_FULL_SOAK/);
  assert.match(nightly, /safety:mutate\b/);
  const tpl = readFileSync(join(root, ".github/pull_request_template.md"), "utf8");
  for (const w of ["review record", "mutation", "golden", "S1", "S2"]) assert.match(tpl, new RegExp(w, "i"), w);
  const owners = readFileSync(join(root, ".github/CODEOWNERS"), "utf8");
  assert.match(owners, /docs\/safety\//);
  assert.match(owners, /packages\/core\/src\//);
});

// ---------- a push to main is covered commit by commit ----------

const who = { GIT_AUTHOR_NAME: "Builder One", GIT_AUTHOR_EMAIL: "b@example.test", GIT_COMMITTER_NAME: "Builder One", GIT_COMMITTER_EMAIL: "b@example.test", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

/** A real git repository on main holding the made-up files. */
function pushRepo(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), "gate-push-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args: string[], env: Record<string, string> = {}): string => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, ...who, ...env }, stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (p: string, text: string): void => {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  };
  const commit = (env: Record<string, string> = {}): string => {
    git(["add", "-A"]);
    git(["commit", "-qm", "c", "--allow-empty"], env);
    return git(["rev-parse", "HEAD"]);
  };
  git(["init", "-q", "-b", "main"]);
  for (const [p, text] of Object.entries(repo())) write(p, text);
  const start = commit();
  /** The record a pull request would carry for the change now in the working tree against `from`. */
  const addRecord = (name: string, from: string, over: Record<string, unknown> = {}): void => {
    const real = realCtx(dir, {}, { base: from, today: "2026-12-24" });
    const reg = loadRegisters(real, [])!;
    const text = record(repo(), changedGuard, { class: classifyChange(reg.crit, real.changed).cls, critical_files_sha256: criticalHash(real, reg.crit), ...over });
    write(`docs/safety/reviews/${name}.json`, text);
  };
  /** A branch that sets the guard file, merged into main with a merge commit. */
  const pr = (name: string, line: string, o: { record?: boolean; over?: Record<string, unknown>; mergeEnv?: Record<string, string>; atMerge?: () => void } = {}): void => {
    const from = git(["rev-parse", "HEAD"]);
    git(["checkout", "-qb", name]);
    write(GUARD, `export const open = true;\n${line}\n`);
    if (o.record !== false) addRecord(name, from, o.over);
    commit();
    git(["checkout", "-q", "main"]);
    git(["merge", "-q", "--no-ff", "--no-commit", name]);
    o.atMerge?.();
    commit(o.mergeEnv);
  };
  const judged = (before: string, env: Record<string, string> = {}): string[] =>
    check(checkCriticalChange, realCtx(dir, { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main", SAFETY_BASE: before, ...env }, { today: "2026-12-24" }));
  return { dir, git, write, commit, start, addRecord, pr, judged };
}

test("[SR-070] a push to main passes when each merged pull request in it has its own record, and only for a push to main", (t) => {
  const r = pushRepo(t);
  r.pr("one", "export const closed = 2;");
  assert.deepEqual(r.judged(r.start), []);
  r.pr("two", "export const closed = 3;");
  assert.deepEqual(r.judged(r.start), [], "two pull requests in one push, on the same file");
  assert.match(r.judged(r.start, { GITHUB_REF: "refs/heads/other" }).join(), /no review record/);
  assert.match(r.judged(r.start, { GITHUB_EVENT_NAME: "pull_request" }).join(), /no review record/);
});

test("[SR-070] a push to main with a guard change and no record of its own fails, direct or merged", (t) => {
  const r = pushRepo(t);
  r.pr("one", "export const closed = 2;");
  r.write(GUARD, "export const open = true;\nexport const closed = 9;\n");
  r.commit();
  assert.match(r.judged(r.start).join(), /^commit \w{7}: .*no review record/);
});

test("[SR-070] in a push of several pull requests one without a record fails the push", (t) => {
  const r = pushRepo(t);
  r.pr("one", "export const closed = 2;", { record: false });
  r.pr("two", "export const closed = 3;");
  const m = r.judged(r.start);
  assert.equal(m.length, 1);
  assert.match(m[0]!, /no review record/);
});

test("[SR-070] a record for other content, or edited into the merge commit's change, does not cover the push", (t) => {
  const r = pushRepo(t);
  r.pr("one", "export const closed = 2;", { over: { critical_files_sha256: sha256("something else") } });
  assert.match(r.judged(r.start).join(), /does not match the files/);
  const s = pushRepo(t);
  s.pr("one", "export const closed = 2;", { atMerge: () => s.write(GUARD, "export const open = true;\nexport const closed = 66;\n") });
  assert.match(s.judged(s.start).join(), /differs from the automatic merge/);
});

test("[SR-070] an old review cannot be used again: not left in place, not touched, not copied", (t) => {
  const r = pushRepo(t);
  r.pr("one", "export const closed = 2;");
  r.write(GUARD, "export const open = true;\nexport const closed = 1;\n");
  const before = r.commit();
  const old = readFileSync(join(r.dir, "docs/safety/reviews/one.json"), "utf8");
  const again = (path?: string, text = old): string => {
    r.git(["reset", "-q", "--hard", before]);
    r.write(GUARD, "export const open = true;\nexport const closed = 2;\n");
    if (path) r.write(path, text);
    r.commit();
    return r.judged(before).join();
  };
  assert.match(again(), /no review record/);
  assert.match(again("docs/safety/reviews/one.json", `${old}\n`), /cannot be used again/);
  assert.match(again("docs/safety/reviews/copy.json"), /cannot be used again/);
});

test("[SR-070] on a push the reviewer must still be registered, not a committer of the merge, and loosenings named", (t) => {
  const r = pushRepo(t);
  r.pr("one", "export const closed = 2;", { mergeEnv: { GIT_COMMITTER_NAME: "Reviewer Two" } });
  assert.match(r.judged(r.start).join(), /authored a commit|also authored or committed/);
  const s = pushRepo(t);
  s.pr("one", "export const closed = 2;", { over: { reviewer: "Nobody Known" } });
  assert.match(s.judged(s.start).join(), /is not in docs\/safety\/reviewers\.json/);
  const u = pushRepo(t);
  u.pr("one", "export const closed = 2;", { atMerge: () => u.write("package.json", json({ scripts: { test: "true" } })) });
  assert.match(u.judged(u.start).join(), /package-json-changed/);
});

test("[SR-070] a push whose first-parent line does not lead back to the old main, or a dirty tree, is not split into commits", (t) => {
  const r = pushRepo(t);
  r.git(["checkout", "-qb", "side"]);
  r.git(["checkout", "-q", "main"]);
  r.write("notes.txt", "x");
  const before = r.commit();
  r.git(["checkout", "-q", "side"]);
  r.write(GUARD, "export const open = true;\nexport const closed = 2;\n");
  r.addRecord("side", r.start);
  r.commit();
  r.git(["merge", "-q", "--no-ff", "main", "-m", "m"]);
  r.git(["branch", "-qf", "main", "HEAD"]);
  r.git(["checkout", "-q", "main"]);
  assert.match(r.judged(before).join(), /no review record/);
  const s = pushRepo(t);
  s.pr("one", "export const closed = 2;");
  s.write("untracked.txt", "x");
  assert.match(s.judged(s.start).join(), /no review record/);
});

test("[SR-070] a merge that was edited by hand to undo what main had gained does not pass on the branch's own review", (t) => {
  const r = pushRepo(t);
  r.git(["checkout", "-qb", "late"]);
  r.write(GUARD, "export const open = true;\nexport const closed = 3;\n");
  r.addRecord("late", r.start);
  r.commit();
  r.git(["checkout", "-q", "main"]);
  r.pr("one", "export const closed = 2;");
  const before = r.git(["rev-parse", "HEAD"]);
  r.git(["merge", "-q", "--no-ff", "--no-commit", "-X", "theirs", "late"]);
  r.commit();
  assert.match(r.judged(before).join(), /differs from the automatic merge/);
});

test("[SR-070] a merge of more than two parents is not accepted for a guard change", (t) => {
  const r = pushRepo(t);
  r.git(["checkout", "-qb", "extra"]);
  r.write("notes.txt", "x");
  r.commit();
  r.git(["checkout", "-qb", "work", r.start]);
  r.write(GUARD, "export const open = true;\nexport const closed = 2;\n");
  r.addRecord("work", r.start);
  r.commit();
  r.git(["checkout", "-q", "main"]);
  r.write("other.txt", "y");
  const before = r.commit();
  r.git(["merge", "-q", "--no-ff", "work", "extra", "-m", "m"]);
  assert.match(r.judged(before).join(), /more than two parents/);
});

test("[SR-070] an old review cannot be brought back after it was deleted or overwritten", (t) => {
  for (const gone of ["deleted", "overwritten"]) {
    const r = pushRepo(t);
    r.pr("one", "export const closed = 2;");
    const path = "docs/safety/reviews/one.json";
    const old = readFileSync(join(r.dir, path), "utf8");
    if (gone === "deleted") rmSync(join(r.dir, path));
    else r.write(path, "{}\n");
    r.commit();
    r.write(GUARD, "export const open = true;\nexport const closed = 1;\n");
    const before = r.commit();
    r.write(GUARD, "export const open = true;\nexport const closed = 2;\n");
    r.write(path, old);
    r.commit();
    assert.match(r.judged(before).join(), /cannot be used again/, gone);
  }
});
