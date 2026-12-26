import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkTitle, judgeEvent, main, MAX_LENGTH } from "../../../scripts/check-pr-title.ts";

// Plain-language pull request titles. Real titles from the merged history are the fixtures: before this rule almost none passed.

const GOOD = [
  "Show warning-lamp codes as failing, not stored",
  "Make the checks run faster",
  "Add a download page for the Mac app",
  "Add car history and an encrypted backup file to OpenDiag Pro",
  "Export fault lists as CSV",
  "Let the Mac app check for a newer version by hand",
  "Stop a running job when Real car mode is switched off",
];

// Real titles from the merged history (git log --merges), plus the ones named in the owner's ask.
const REAL_BAD = [
  "ci-faster: parallel shards (class A)",
  "Pro: car history and encrypted backup file (local only)",
  "CI: parallel shards, caching, docs-only skip, review tiers",
  "Design: Rust safety core (plan, spike definition, open questions)",
  "Pro: Mac app package, launch smoke test, manual signed update check",
  "Safety harness: hazard log, requirements, CI gate, mutation and golden-wire checks, protocols",
  "Pro MVP: one-button Assisted job, clear path through the hard ceiling, first-car protocol",
  "CAP-A: allow backup attempt and one fault clear",
  "Mac app: Electron shell with read-only IPC allow-list",
  "Mac app: screens use the car through read-only IPC",
  "Safety review record for OpenDiag Pro 0.1.0-beta.2 (independent-review-agent-9)",
  "Register independent-review-agent-9 as a reviewer",
  "Review of history and backup: fix head note, exclusive record create, partial-write and read limits, fresh-copy date, car-change during scan; tests and mutants M-108 to M-123",
  "Domain review: refresh critical-files hash after merge with main",
  "Plain read-only web app over the simulator",
  "Web coder: dropdowns and card styles",
  "Merge pull request #88 from abasheer-rion/pro-beta2",
  "Log reader rework and sectioned coding pages",
  "Download page for OpenDiag Pro 0.1.0-beta.1 (unsigned Mac beta)",
];

test("plain titles pass, including the ones the owner named", () => {
  for (const t of GOOD) assert.deepEqual(checkTitle(t), { ok: true, problems: [] }, t);
});

test("real past titles that are not plain fail, and each says what to change", () => {
  for (const t of REAL_BAD) {
    const v = checkTitle(t);
    assert.equal(v.ok, false, t);
    assert.ok(v.problems.length > 0 && v.problems.every((p) => p.length > 10), t);
  }
});

test("the decision on the label-prefixed Pro title: it fails, and a plain rewrite passes", () => {
  assert.equal(checkTitle("Pro: car history and encrypted backup file (local only)").ok, false);
  assert.equal(checkTitle("Add car history and an encrypted backup file to OpenDiag Pro").ok, true);
});

test("each rule catches its own kind of thing", () => {
  const bad: [string, RegExp][] = [
    ["Fix the crash in packages/core/src/pro/jobs.ts", /file/i],
    ["Fix the problem in jobs.ts for good", /file name/i],
    ["Fix the `jobs` list for the app", /code symbols/i],
    ["Fix the retry_count shown to people", /underscores/i],
    ["Fix the retryCount shown to people", /fooBar/],
    ["Fix the RetryCount shown to people", /fooBar/],
    ["Fix item H-019 in the status list", /ticket/i],
    ["Fix the lamp rule SR-070 for good", /ticket/i],
    ["Fix the mutant M-123 in the checks", /ticket|jargon/i],
    ["Fix the bug from commit 3f2a9c1b today", /hex/i],
    ["Fix the bug in pro-history-backup now", /hyphens/i],
    ["Refactor the way fault codes are shown", /jargon/i],
    ["Make IPC calls on the Mac app safer", /jargon/i],
    ["Move the wasm file into the app", /jargon/i],
    ["Extend the hash chain in the car history", /jargon/i],
    ["Add more mutants to the safety checks", /jargon/i],
    ["Add it", /short/i],
    ["Add a very long and wordy title that keeps going on about every little thing that was done", /long/i],
    ["FIX THE LAMP CODES RIGHT NOW", /shout/i],
    ["fix the lamp codes so they show up", /capital/i],
    ["Fix the lamp codes so they show up.", /punctuation/i],
    ["Fix the lamp codes (#42) for good", /numbers/i],
    ["Run pnpm safety before every merge", /commands/i],
    ["Fix: the lamp codes so they show up", /label|conventional/i],
    ["fix(core): lamp codes show up now", /conventional|label/i],
    ["Lamp codes now show up as failing", /verb/i],
    ["Add the 0x22 read for car history", /hex/i],
  ];
  for (const [t, re] of bad) {
    const v = checkTitle(t);
    assert.equal(v.ok, false, t);
    assert.ok(v.problems.some((p) => re.test(p)) || re.source === ".", `${t}: ${v.problems.join(" | ")}`);
  }
  assert.ok(MAX_LENGTH === 72);
  assert.equal(checkTitle("Add a title that is exactly seventy two characters long, no more.".slice(0, 72)).problems.some((p) => /long/.test(p)), false);
});

test("a title that repeats the branch name fails", () => {
  const v = checkTitle("Add the pro history backup page", { branch: "pro-history-backup" });
  assert.equal(v.ok, false);
  assert.ok(v.problems.some((p) => /branch/.test(p)));
  assert.equal(checkTitle("Add a page for car history", { branch: "pro-history-backup" }).ok, true);
});

const event = (title: unknown, labels: string[] = [], ref = "some-branch"): string => JSON.stringify({ pull_request: { title, head: { ref }, labels: labels.map((name) => ({ name })) } });

test("the CI job: a plain title passes, a bad one fails, and the owner's label lets a bad one through", () => {
  assert.equal(judgeEvent("pull_request", event("Make the checks run faster")).code, 0);
  const bad = judgeEvent("pull_request", event("ci-faster: parallel shards (class A)"));
  assert.equal(bad.code, 1);
  assert.ok(bad.lines[0]?.startsWith("FAIL"));
  const exempt = judgeEvent("pull_request", event("ci-faster: parallel shards (class A)", ["title-exempt"]));
  assert.equal(exempt.code, 0);
  assert.ok(exempt.lines.some((l) => /title-exempt/.test(l)), "the exemption is said out loud");
  assert.equal(judgeEvent("pull_request", event("ci-faster: parallel shards (class A)", ["bug", "other"])).code, 1, "only the one label exempts");
});

test("the CI job fails closed: a missing, broken or empty event on a pull request is a failure; a push has no title", () => {
  assert.equal(judgeEvent("pull_request", undefined).code, 1);
  assert.equal(judgeEvent("pull_request", "{").code, 1);
  assert.equal(judgeEvent("pull_request", "{}").code, 1);
  assert.equal(judgeEvent("pull_request", event(42 as unknown)).code, 1);
  assert.equal(judgeEvent("pull_request", event("")).code, 1);
  assert.equal(judgeEvent("push", undefined).code, 0);
  assert.equal(judgeEvent(undefined, undefined).code, 0);
});

test("the local helper: a title on the command line, nothing is a usage message", () => {
  assert.equal(main(["Make", "the", "checks", "run", "faster"], {}), 0);
  assert.equal(main(["ci-faster: parallel shards"], {}), 1);
  assert.equal(main([], {}), 2);
  assert.equal(main(["Add the pro history backup page", "--branch", "pro-history-backup"], {}), 1);
});

// The workflow and the CI contract. The check must stay wired in, must re-run on a title or label edit, and must not break the two aggregates.
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

test("the pr-title job is wired: own workflow, re-runs on title and label edits, title never reaches a shell line", () => {
  const yml = read(".github/workflows/pr-title.yml");
  const code = yml.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.match(code, /^jobs:\s*\n {2}pr-title:\s*$/m, "the job id is the check name branch protection waits for");
  assert.doesNotMatch(code, /^ {4}name\s*:/m, "a name: on the job would rename the check");
  assert.match(code, /types:\s*\[[^\]]*\bedited\b[^\]]*\blabeled\b[^\]]*\bunlabeled\b/, "a title edit or a label change must re-run it");
  assert.match(code, /run: node scripts\/check-pr-title\.ts --event\s*$/m);
  assert.doesNotMatch(code, /pull_request_target|continue-on-error|secrets\./);
  for (const m of code.matchAll(/^\s*-?\s*run:\s*(.+)$/gm)) assert.doesNotMatch(m[1] as string, /\$\{\{/, "no expression inside a shell line");
  const c = JSON.parse(read("docs/safety/ci-contract.json")) as { workflows: Record<string, { jobs: { name: string; run: string[] }[]; triggers: string[] }> };
  const spec = c.workflows["pr-title.yml"];
  assert.ok(spec, "the CI contract lists the workflow, so the gate fails if it is edited out");
  assert.deepEqual(spec.jobs.map((j) => j.name), ["pr-title"]);
  assert.deepEqual(spec.jobs[0]?.run, ["node scripts/check-pr-title.ts --event"]);
});

test("the two aggregate checks do not wait for pr-title, and pnpm check:pr-title exists", () => {
  const ci = read(".github/workflows/ci.yml");
  assert.doesNotMatch(ci, /pr-title/, "ci.yml is unchanged by this check: test and safety keep their exact inputs");
  const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts["check:pr-title"], "node scripts/check-pr-title.ts");
});

test("tricks that hide jargon or file names from the word lists are rejected: hidden characters, look-alikes, full-width forms, emoji, markdown", () => {
  const tricks: [string, string][] = [
    ["a zero-width space inside a jargon word", "Fix the app and refac\u200btor the layout"],
    ["a soft hyphen inside a jargon word", "Fix the sh\u00ADard runner for the app"],
    ["a Cyrillic letter that looks like a Latin one", "Fix the app by refact\u043er the layout"],
    ["a Cyrillic first letter", "\u0410dd a download page for the Mac app"],
    ["full-width letters", "Fix the \uFF49\uFF50\uFF43 bridge for the app"],
    ["a full-width slash", "Fix the page at src\uFF0Fapp for the app"],
    ["a non-breaking space", "Fix\u00A0the\u00A0download\u00A0page for the app"],
    ["a right-to-left override", "Fix the download page \u202Egnp.exe for the app"],
    ["a tag character", "Fix the download page \u{E0041}\u{E0042} for the app"],
    ["emoji", "Fix the download page \u{1F680}\u{1F680} for the app"],
    ["a markdown link", "Fix [the download page](http://evil.example) for the app"],
    ["markdown bold", "Fix **the download page** for the app"],
    ["an id with a Unicode hyphen", "Fix H\u2010019 download page for the app"],
  ];
  for (const [what, t] of tricks) assert.equal(checkTitle(t).ok, false, what);
  assert.equal(checkTitle("Fix the caf\u00e9 menu \u2014 it was wrong \u201cbefore\u201d").ok, true, "accents, dashes and curly quotes are fine");
});

test("known limit: a spelling that is not on the word lists passes. The check is a guard against habit, not against someone set on getting past it", () => {
  assert.equal(checkTitle("Fix the l1nt step in the app today").ok, true);
  assert.equal(checkTitle("Fix the download page at evil dot example for app").ok, true);
});

test("a pull_request_target event is judged too, so changing the trigger cannot turn the check into a silent pass", () => {
  assert.equal(judgeEvent("pull_request_target", event("ci-faster: parallel shards (class A)")).code, 1);
  assert.equal(judgeEvent("pull_request_target", undefined).code, 1);
});

test("the job cannot be skipped by a path filter, a job condition or the notes-only skip of the main CI", () => {
  const yml = read(".github/workflows/pr-title.yml");
  const code = yml.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.doesNotMatch(code, /^\s*(?:paths|paths-ignore|branches|branches-ignore)\s*:/m, "no filter on what a pull request touches or targets");
  assert.doesNotMatch(code, /^\s*if\s*:/m, "no condition on the job or a step");
  assert.doesNotMatch(code, /ci-run\.ts/, "it does not go through the notes-only skip");
  assert.match(code, /^permissions:\s*\n\s+contents: read\s*$/m, "read-only token, no write permission, no secrets");
});

test("the real merged titles of the repository: the old style fails, and the failures are for the stated reasons", () => {
  // 84 merged titles on 2026-12-25 were run through the check: 80 failed. Every failure is one of: a label and colon, over 72 characters, an id,
  // or a first word that is not a verb (a noun phrase such as "Plain dark look"). Verbs that were wrongly refused (Rebuild, Capture) were added.
  assert.equal(checkTitle("Rebuild website as a React product site").ok, true);
  assert.equal(checkTitle("Capture session command with safety gates").ok, true);
  assert.equal(checkTitle("Plain dark look with widget tiles").ok, false);
});
