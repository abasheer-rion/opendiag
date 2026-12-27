/**
 * The checks of the safety gate. Each check is a pure function of a `Ctx` (the repository as files plus the change under
 * review) and returns a list of findings. An empty list passes. A file that is missing, unreadable or malformed is a finding:
 * the gate never skips a check because its input is absent. A check that crashes is a failed check.
 *
 * The rules are the ones in docs/safety/PROTOCOLS.md. Where a rule is a heuristic (a text scan, not a proof) the message says so.
 */
import { callsOf, checkArming, checkOwners, checkTracked, checkLoosening, checkReviewer, checkTestQuality, checkWorkflows, reachableText, withGuardedTests } from "./hardening.ts";
import { mask, maskKeep } from "./lex.ts";
import { REVIEW_DIR, classify, classifyChange, dayNumber, isSource, isTestFile, parseJson, sha256, tagsOf, testTitles } from "./lib.ts";
import type { Ctx, CriticalPaths, Finding, PushStep } from "./lib.ts";

const f = (check: string, message: string): Finding => ({ check, message });

export const SAFETY = {
  hazards: "docs/safety/hazards.json",
  requirements: "docs/safety/requirements.json",
  critical: "docs/safety/critical-paths.json",
  waivers: "docs/safety/waivers.json",
  scan: "docs/safety/static-scan.json",
  channels: "docs/safety/channels.json",
  golden: "docs/safety/golden-wire.json",
  mutants: "docs/safety/mutants.json",
  protocols: "docs/safety/PROTOCOLS.md",
} as const;

// ---------- registers ----------

export interface Hazard { id: string; title: string; severity: string; controls: string[]; status: string; open_gaps?: string }
export interface Req { id: string; group?: string; text: string; hazards: string[]; code: string[]; tests: string[]; status: string; note?: string }

const HAZARD_STATUS = ["mitigated-tested", "mitigated-unproven", "open", "accepted"];
const REQ_STATUS = ["tested", "partial", "untested", "manual"];

export function loadRegisters(ctx: Ctx, out: Finding[]): { hazards: Hazard[]; reqs: Req[]; crit: CriticalPaths } | undefined {
  const h = parseJson<{ hazards: Hazard[] }>(ctx, SAFETY.hazards, out, "REG");
  const r = parseJson<{ requirements: Req[] }>(ctx, SAFETY.requirements, out, "REG");
  const c = parseJson<CriticalPaths>(ctx, SAFETY.critical, out, "REG");
  if (!h || !r || !c) return undefined;
  if (!Array.isArray(h.hazards) || !Array.isArray(r.requirements) || !Array.isArray(c.paths)) {
    out.push(f("REG", "hazards, requirements or critical-paths do not have the expected list"));
    return undefined;
  }
  // Every test file that proves a guard is guarded too (class B at least), at the base and in the change.
  return { hazards: h.hazards, reqs: r.requirements, crit: withGuardedTests(ctx, c) };
}

/** (i) The registers are well formed and cross-linked. */
export function checkRegisters(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const reg = loadRegisters(ctx, out);
  if (!reg) return out;
  const { hazards, reqs, crit } = reg;
  const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
  const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  for (const [list, re, kind] of [[hazards, /^H-\d{3}$/, "hazard"], [reqs, /^SR-\d{3}$/, "requirement"]] as const) {
    const seen = new Set<string>();
    for (const x of list as { id?: unknown }[]) {
      if (typeof x.id !== "string" || !re.test(x.id)) out.push(f("REG", `a ${kind} has a bad id: ${JSON.stringify(x.id)}`));
      else if (seen.has(x.id)) out.push(f("REG", `duplicate ${kind} id ${x.id}`));
      else seen.add(x.id);
    }
  }
  const rid = new Map(reqs.map((r) => [r.id, r]));
  const hid = new Map(hazards.map((h) => [h.id, h]));
  for (const h of hazards) {
    if (!str(h.title)) out.push(f("REG", `${h.id} has no title`));
    if (!["S1", "S2", "S3"].includes(h.severity)) out.push(f("REG", `${h.id}: severity "${h.severity}" is not S1, S2 or S3`));
    if (!HAZARD_STATUS.includes(h.status)) out.push(f("REG", `${h.id}: status "${h.status}" is not one of ${HAZARD_STATUS.join(", ")}`));
    if (h.severity === "S1" && h.status === "accepted") out.push(f("REG", `${h.id}: an S1 hazard can never be accepted`));
    if ((h.status === "open" || h.status === "mitigated-unproven") && !str(h.open_gaps)) out.push(f("REG", `${h.id}: status ${h.status} needs open_gaps text`));
    if (!strs(h.controls) || h.controls.length === 0) {
      out.push(f("REG", `${h.id} has no control`));
      continue;
    }
    for (const c of h.controls) {
      const r = rid.get(c);
      if (!r) out.push(f("REG", `${h.id} cites control ${c}, which does not exist`));
      else if (!Array.isArray(r.hazards) || !r.hazards.includes(h.id)) out.push(f("REG", `${h.id} lists ${c} as its control, but ${c} does not list ${h.id}`));
    }
  }
  for (const r of reqs) {
    if (!str(r.text)) out.push(f("REG", `${r.id} has no text`));
    if (!REQ_STATUS.includes(r.status)) out.push(f("REG", `${r.id}: status "${r.status}" is not one of ${REQ_STATUS.join(", ")}`));
    if (!strs(r.hazards) || r.hazards.length === 0) out.push(f("REG", `${r.id} controls no hazard`));
    else
      for (const x of r.hazards) {
        const h = hid.get(x);
        if (!h) out.push(f("REG", `${r.id} cites hazard ${x}, which does not exist`));
        else if (!h.controls.includes(r.id)) out.push(f("REG", `${r.id} says it controls ${x}, but ${x} does not list it`));
      }
    if (!strs(r.code)) out.push(f("REG", `${r.id}: code must be a list of paths`));
    else for (const p of r.code) if (!ctx.exists(p)) out.push(f("REG", `${r.id} cites code file ${p}, which does not exist`));
    if (!strs(r.tests)) out.push(f("REG", `${r.id}: tests must be a list`));
    if (r.status !== "tested" && !str(r.note)) out.push(f("REG", `${r.id}: status ${r.status} needs a note saying what is missing`));
  }
  for (const p of crit.paths) {
    if (!["A", "B"].includes(p.class)) out.push(f("REG", `critical path ${p.glob}: class "${p.class}" is not A or B`));
    if (!/[*?]/.test(p.glob) && !ctx.exists(p.glob)) out.push(f("REG", `critical path ${p.glob} does not exist`));
  }
  if (crit.default_class !== "C") out.push(f("REG", `critical-paths default_class must be C, not ${crit.default_class}`));
  const clsOf = (p: string): string => classifyChange(crit, [{ status: "M", path: p }]).cls;
  if (clsOf(SAFETY.requirements) !== "A") out.push(f("REG", "the safety documents must be class A"));
  // A requirement's code file must be guarded, or a change to it would need no review.
  for (const r of reqs) if (Array.isArray(r.code)) for (const p of r.code) if (!p.startsWith("docs/") && !p.startsWith(".github/") && !p.includes("/test/") && clsOf(p) === "C") out.push(f("REG", `${r.id}: ${p} implements a requirement but is class C`));
  return out;
}

// ---------- traceability and waivers ----------

export interface Waiver { requirement: string; reason: string; owner: string; created: string; expires: string }

/** Longest a waiver may run from its creation date. A waiver is a loan, not a state. */
export const WAIVER_MAX_DAYS = 120;

/** All test titles in the repository, by file. */
export function allTitles(ctx: Ctx): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const p of ctx.files) if (isTestFile(p)) m.set(p, testTitles(p, ctx.read(p)).map((t) => t.title));
  return m;
}

/** (ii) Traceability: every requirement has a test that exists and carries its id in its name, or a live waiver. */
export function checkTraceability(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const reg = loadRegisters(ctx, out);
  if (!reg) return out;
  const titles = allTitles(ctx);
  const known = new Set(reg.reqs.map((r) => r.id));
  for (const [file, ts] of titles) for (const title of ts) for (const id of tagsOf(title)) if (!known.has(id)) out.push(f("TRACE", `${file}: a test is tagged [${id}], which is not a requirement`));
  const waivers = loadWaivers(ctx, out, known);
  const waived = new Map(waivers.map((w) => [w.requirement, w]));
  for (const r of reg.reqs) {
    // A human step has no test to trace. If it names tests anyway, they are checked like any other.
    if (r.status === "manual" && r.tests.length === 0) continue;
    let traced = false;
    for (const cite of r.tests) {
      const [file, title] = cite.split("::");
      if (!file || !title) {
        out.push(f("TRACE", `${r.id}: test id "${cite}" is not file::title`));
        continue;
      }
      if (!isTestFile(file) || !ctx.exists(file)) {
        out.push(f("TRACE", `${r.id}: cited test file ${file} does not exist`));
        continue;
      }
      const hits = (titles.get(file) ?? []).filter((t) => t.includes(title));
      if (hits.length === 0) out.push(f("TRACE", `${r.id}: no test in ${file} has a name containing "${title}"`));
      else if (!hits.some((t) => tagsOf(t).includes(r.id))) out.push(f("TRACE", `${r.id}: the test "${hits[0]}" in ${file} does not carry [${r.id}] in its name`));
      else traced = true;
    }
    if (r.status === "tested" && r.tests.length === 0) out.push(f("TRACE", `${r.id} is marked tested and cites no test`));
    if ((r.status === "tested" || r.status === "partial") && !traced) out.push(f("TRACE", `${r.id} is marked ${r.status} but no cited test carries [${r.id}]`));
    if (r.status === "untested") {
      if (traced) out.push(f("TRACE", `${r.id} is marked untested but has a test: mark it tested or partial`));
      if (!waived.has(r.id)) out.push(f("TRACE", `${r.id} is untested and has no live waiver in ${SAFETY.waivers}`));
    }
  }
  for (const w of waivers) {
    const r = reg.reqs.find((q) => q.id === w.requirement);
    if (r && r.status !== "untested") out.push(f("WAIVER", `${w.requirement} has a waiver but is ${r.status}: remove the waiver`));
  }
  return out;
}

function loadWaivers(ctx: Ctx, out: Finding[], known: ReadonlySet<string>): Waiver[] {
  const doc = parseJson<{ waivers: Waiver[] }>(ctx, SAFETY.waivers, out, "WAIVER");
  if (!doc) return [];
  if (!Array.isArray(doc.waivers)) {
    out.push(f("WAIVER", `${SAFETY.waivers} must have a "waivers" list`));
    return [];
  }
  const good: Waiver[] = [];
  const seen = new Set<string>();
  const today = dayNumber(ctx.today);
  for (const w of doc.waivers) {
    const id = String(w?.requirement);
    let ok = true;
    const bad = (m: string): void => {
      ok = false;
      out.push(f("WAIVER", `${id}: ${m}`));
    };
    if (!known.has(id)) bad("not a requirement");
    if (seen.has(id)) bad("two waivers for one requirement");
    seen.add(id);
    if (typeof w.owner !== "string" || w.owner.trim().length < 2) bad("no owner");
    if (typeof w.reason !== "string" || w.reason.trim().length < 15) bad("no reason (at least 15 characters)");
    const created = dayNumber(String(w.created));
    const expires = dayNumber(String(w.expires));
    if (Number.isNaN(created)) bad("created is not a date (YYYY-MM-DD)");
    else if (created > today) bad("created in the future");
    if (Number.isNaN(expires)) bad("expires is not a date (YYYY-MM-DD)");
    else if (expires < today) bad(`expired on ${w.expires}`);
    if (!Number.isNaN(created) && !Number.isNaN(expires) && expires - created > WAIVER_MAX_DAYS) bad(`runs ${expires - created} days, more than the ${WAIVER_MAX_DAYS}-day limit`);
    if (ok) good.push(w);
  }
  return good;
}

// ---------- critical-path change rule ----------

export const attackClasses = (ctx: Ctx): string[] => (ctx.exists(SAFETY.protocols) ? [...ctx.read(SAFETY.protocols).matchAll(/^\|\s*(AC-\d{2})\s*\|/gm)].map((m) => m[1] as string) : []);

export const CHECKLIST_KEYS = [
  "classified",
  "hazards_and_requirements_named",
  "failing_test_first",
  "no_guard_loosened",
  "independent_review_done",
  "findings_fixed_and_rechecked",
  "full_gate_green",
  "docs_and_registers_updated",
] as const;
export const EVIDENCE_KEYS = ["mutation", "fuzz", "golden_wire", "soak"] as const;

/** The fingerprint a review record is bound to: every changed class A or B file (review records excepted) and its exact content. */
export function criticalHash(ctx: Ctx, crit: CriticalPaths): string {
  const { files } = classifyChange(crit, ctx.changed);
  const lines = files
    .filter((x) => x.cls !== "C")
    .map((x) => `${x.path}\0${ctx.exists(x.path) ? sha256(ctx.read(x.path)) : "DELETED"}`)
    .sort();
  return sha256(lines.join("\n"));
}

interface ReviewFinding { id: string; class: string; severity: string; status: string; regression_test?: string }

/**
 * (iii) A change that touches a critical path needs a complete, independent review record that matches the files. A push to main may
 * instead be covered commit by commit: every first-parent commit of the push passes the same rule against its own record.
 */
export function checkCriticalChange(ctx: Ctx): Finding[] {
  const whole = judgeChange(ctx);
  if (whole.length === 0 || ctx.diffError) return whole;
  const steps = ctx.pushSteps?.() ?? [];
  if (steps.length === 0) return whole;
  return steps.flatMap((s) => judgeStep(s).map((x) => f(x.check, `commit ${s.commit.slice(0, 7)}: ${x.message}`)));
}

/** One commit of a push: one of the records it added or changed must pass, and must be a new review, not one an earlier commit already had. */
function judgeStep(step: PushStep): Finding[] {
  const { ctx, usedHashes } = step;
  const unmerged = judgeMerge(step);
  if (unmerged.length > 0) return unmerged;
  let first: Finding[] | undefined;
  for (const name of ctx.reviewNames) {
    const found = judgeChange({ ...ctx, reviewNames: [name] });
    const reg = found.length === 0 ? loadRegisters(ctx, []) : undefined;
    if (reg && classifyChange(reg.crit, ctx.changed).cls !== "C" && usedHashes.includes(criticalHash(ctx, reg.crit)))
      found.push(f("CRIT", `${REVIEW_DIR}${name}.json: an earlier record already carried this hash. An old review cannot be used again`));
    if (found.length === 0) return [];
    first ??= found;
  }
  return first ?? judgeChange(ctx);
}

/** A merge can carry edits that no pull request showed. A record bound to file contents cannot see all of them, so git's own merge is compared. */
function judgeMerge({ ctx, parents, handMerged }: PushStep): Finding[] {
  if (parents < 2) return [];
  const reg = loadRegisters(ctx, []);
  if (!reg) return [];
  const critical = (p: string): boolean => classify(reg.crit, p) !== "C";
  if (parents > 2 && classifyChange(reg.crit, ctx.changed).cls !== "C") return [f("CRIT", "a merge of more than two parents changes a critical file and cannot be checked. Merge one branch at a time")];
  return handMerged.filter(critical).map((p) => f("CRIT", `${p}: the merge commit differs from the automatic merge of its parents. Resolve the conflict on the branch, where it is reviewed`));
}

function judgeChange(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  if (ctx.diffError) return [f("CRIT", ctx.diffError)];
  const reg = loadRegisters(ctx, out);
  if (!reg) return out;
  const { cls, files } = classifyChange(reg.crit, ctx.changed);
  if (cls === "C") return checkLoosening(ctx, undefined);
  const touched = files.filter((x) => x.cls !== "C");
  const path = ctx.reviewNames.map((n) => `${REVIEW_DIR}${n}.json`).find((p) => ctx.exists(p));
  if (!path) {
    out.push(f("CRIT", `this change touches ${touched.length} class ${cls} file(s) (first: ${touched[0]?.path}) and has no review record. Add ${REVIEW_DIR}${ctx.reviewNames[0] ?? "<branch>"}.json (template: ${REVIEW_DIR}_template.json)`));
    out.push(...checkLoosening(ctx, undefined));
    return out;
  }
  const rec = parseJson<Record<string, unknown>>(ctx, path, out, "CRIT");
  if (!rec) return out;
  const bad = (m: string): void => void out.push(f("CRIT", `${path}: ${m}`));
  const text = (k: string): string => {
    const v = rec[k];
    if (typeof v !== "string" || v.trim().length < 2) {
      bad(`"${k}" is missing`);
      return "";
    }
    return v.trim();
  };
  if (rec.version !== 1) bad(`"version" must be 1`);
  if (rec.class !== cls) bad(`"class" says ${JSON.stringify(rec.class)} but the change is class ${cls}`);
  const builder = text("builder");
  const reviewer = text("reviewer");
  if (builder && reviewer && builder.toLowerCase() === reviewer.toLowerCase()) bad("the reviewer is the builder");
  if (reviewer) for (const a of ctx.authors) if (a.toLowerCase() === reviewer.toLowerCase()) bad(`the reviewer "${reviewer}" authored a commit in this change`);
  // The reviewer must be a registered identity that is not any author or committer in the change, whatever name, e-mail or login it appears under.
  if (builder && reviewer) checkReviewer(ctx, builder, reviewer, bad);
  const day = dayNumber(String(rec.date));
  if (Number.isNaN(day)) bad(`"date" is not YYYY-MM-DD`);
  else if (day > dayNumber(ctx.today)) bad(`"date" is in the future`);
  if (rec.verdict !== "approve") bad(`"verdict" is ${JSON.stringify(rec.verdict)}, not "approve"`);
  const want = criticalHash(ctx, reg.crit);
  if (rec.critical_files_sha256 !== want) bad(`"critical_files_sha256" does not match the files in this change (expected ${want}). A change after the review means the review has to be redone`);
  const cl = rec.checklist as Record<string, unknown> | undefined;
  if (!cl || typeof cl !== "object") bad(`"checklist" is missing`);
  else for (const k of CHECKLIST_KEYS) if (cl[k] !== true) bad(`checklist.${k} is not true`);
  // Evidence is true, or an explicit n/a with a reason. A class A change can never skip mutation or fuzz.
  const ev = rec.evidence as Record<string, unknown> | undefined;
  if (!ev || typeof ev !== "object") bad(`"evidence" is missing`);
  else
    for (const k of EVIDENCE_KEYS) {
      const v = ev[k];
      const na = typeof v === "string" && /^n\/a: .{15,}/.test(v);
      if (v !== true && !na) bad(`evidence.${k} must be true, or "n/a: <reason of at least 15 characters>"`);
      if (cls === "A" && na && (k === "mutation" || k === "fuzz")) bad(`evidence.${k} cannot be n/a for a class A change`);
    }
  // The adversarial review: every attack class answered, at least one actually attacked. An empty review is a failed review.
  const ac = attackClasses(ctx);
  if (ac.length === 0) bad(`no attack classes found in ${SAFETY.protocols}`);
  const att = rec.attack_classes as Record<string, unknown> | undefined;
  if (!att || typeof att !== "object") bad(`"attack_classes" is missing`);
  else {
    let attacked = 0;
    for (const id of ac) {
      const v = att[id];
      if (typeof v !== "string" || !/^(attacked|n\/a): .{15,}/.test(v)) bad(`attack class ${id} needs "attacked: <what was tried and the result>" or "n/a: <why this change cannot reach it>" (at least 15 characters after the colon)`);
      else if (v.startsWith("attacked")) attacked++;
    }
    for (const id of Object.keys(att)) if (!ac.includes(id)) bad(`attack class ${id} is not in ${SAFETY.protocols}`);
    if (ac.length > 0 && attacked === 0) bad("every attack class is n/a: an empty review is a failed review");
  }
  // Findings: no S1 or S2 open or accepted; every fixed S1 or S2 names a regression test that exists.
  if (!Array.isArray(rec.findings)) bad(`"findings" must be a list`);
  else {
    const titles = allTitles(ctx);
    for (const x of rec.findings as ReviewFinding[]) {
      const id = String(x?.id);
      if (!["S1", "S2", "S3"].includes(x?.severity)) bad(`finding ${id}: severity must be S1, S2 or S3`);
      if (!["open", "fixed", "accepted"].includes(x?.status)) bad(`finding ${id}: status must be open, fixed or accepted`);
      if (x?.severity === "S1" || x?.severity === "S2") {
        if (x.status !== "fixed") bad(`finding ${id}: an ${x.severity} finding is ${x.status}. No S1 or S2 may be open or accepted at merge`);
        else {
          const [file, title] = String(x.regression_test ?? "").split("::");
          if (!file || !title || !(titles.get(file) ?? []).some((t) => t.includes(title))) bad(`finding ${id}: a fixed ${x.severity} needs a regression_test (file::title) that exists`);
        }
      }
    }
  }
  // Nothing may get looser unnamed: every removed test, lowered status, new waiver or wider list is named with a reason.
  out.push(...checkLoosening(ctx, { path, rec }));
  return out;
}

// ---------- static scans ----------

interface Allow { file: string; why: string }
interface FrameRule { id: string; why: string; pattern: string; allow: Allow[] }
interface CapabilityRule extends FrameRule {
  /** "mask": strings and regex bodies blanked (code only). "keep": string text kept (comments blanked). "raw": the file as written, comments included. */
  text: "mask" | "keep" | "raw";
}
export interface ScanConfig {
  frame_rules: FrameRule[];
  /** Other ways to reach a transport or run code that was not written down: every file that does one is named and has a reason. */
  capability_rules: CapabilityRule[];
  request_sites: Allow[];
  send_sites: Allow[];
  arm_sites: Allow[];
  constructor_rules: { class: string; why: string; allow: Allow[] }[];
  env_allow: Allow[];
  forbidden_flag_pattern: string;
}

const loadScan = (ctx: Ctx, out: Finding[]): ScanConfig | undefined => {
  const c = parseJson<ScanConfig>(ctx, SAFETY.scan, out, "SCAN");
  if (!c) return undefined;
  for (const k of ["frame_rules", "capability_rules", "request_sites", "send_sites", "arm_sites", "constructor_rules", "env_allow"] as const) {
    if (!Array.isArray(c[k])) {
      out.push(f("SCAN", `${SAFETY.scan}: "${k}" must be a list`));
      return undefined;
    }
  }
  const allows = [...c.request_sites, ...c.send_sites, ...c.arm_sites, ...c.env_allow, ...c.frame_rules.flatMap((r) => r.allow), ...c.capability_rules.flatMap((r) => r.allow), ...c.constructor_rules.flatMap((r) => r.allow)];
  for (const a of allows) if (typeof a.why !== "string" || a.why.trim().length < 10) out.push(f("SCAN", `${SAFETY.scan}: the allowance for ${a.file} needs a reason`));
  return c;
};

const sourceFiles = (ctx: Ctx): string[] => ctx.files.filter(isSource);

/** Source with comments and regex bodies blanked, by a real lexer: a quote that holds "//" cannot hide the code after it. Offsets are kept. */
export const stripComments = maskKeep;
const lineOf = (text: string, idx: number): number => text.slice(0, idx).split("\n").length;

/** One allow-list rule: every hit must be in a listed file, and every listed file must still have a hit (the list stays tight). */
function allowListScan(ctx: Ctx, check: string, label: string, files: string[], re: RegExp, allow: readonly Allow[], out: Finding[], strings: "keep" | "mask" | "raw" = "keep"): void {
  const hits = new Map<string, number>();
  for (const p of files) {
    const text = strings === "mask" ? mask(ctx.read(p)) : strings === "raw" ? ctx.read(p) : maskKeep(ctx.read(p));
    const m = re.exec(text);
    if (m) hits.set(p, lineOf(text, m.index));
  }
  const ok = new Set(allow.map((a) => a.file));
  for (const [p, line] of hits) if (!ok.has(p)) out.push(f(check, `${p}:${line}: ${label}. It is not on the reviewed list in ${SAFETY.scan}: review it, then add it with a reason`));
  for (const a of allow) {
    if (!ctx.exists(a.file)) out.push(f(check, `${SAFETY.scan}: ${a.file} is allowed for "${label}" but does not exist: remove it`));
    else if (!hits.has(a.file)) out.push(f(check, `${SAFETY.scan}: ${a.file} is allowed for "${label}" but no longer matches: remove it, so the list stays tight`));
  }
}

/**
 * Numeric spellings of one service id: hex in either case with any leading zeros, decimal, binary, octal. A frame that starts with
 * one of the never-allowed service ids is found whichever way the number was written.
 */
export function numericForms(n: number): string {
  const forms = [`0[xX]0*${n.toString(16)}`, `${n}`, `0[bB]0*${n.toString(2)}`, `0[oO]0*${n.toString(8)}`];
  return `(?:${forms.join("|")})(?![\\w.])`;
}
/** Service ids that no job of this app may put first in a frame it builds: reset, bus control, flashing, routines, programming, memory and output control. */
export const BUILT_NEVER_FIRST = [0x11, 0x23, 0x28, 0x2f, 0x31, 0x34, 0x35, 0x36, 0x37, 0x38, 0x3d, 0x83, 0x85, 0x87];
const BUILDERS = String.raw`(?:Uint8Array\s*\.\s*of\s*\(|Uint8Array\s*\.\s*from\s*\(\s*\[|new\s+Uint8Array\s*\(\s*\[|Buffer\s*\.\s*from\s*\(\s*\[|(?:concat|Uint8Array)\s*\(\s*\[)`;

/** (iv-a) Raw frames of forbidden services, request and send call sites, link construction, arm sites. Text scans: a heuristic, not a proof. */
export function checkStaticScans(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const cfg = loadScan(ctx, out);
  if (!cfg) return out;
  const src = sourceFiles(ctx);
  for (const r of cfg.frame_rules) {
    let re: RegExp;
    try {
      re = new RegExp(r.pattern, "i");
    } catch {
      out.push(f("SCAN-FRAME", `${r.id}: the pattern does not compile`));
      continue;
    }
    allowListScan(ctx, "SCAN-FRAME", `${r.id}: ${r.why}`, src, re, r.allow, out, "mask");
  }
  // The same never-first service ids, however the number is written (decimal, binary, octal, padded hex).
  const never = new RegExp(`${BUILDERS}\\s*(?:${BUILT_NEVER_FIRST.map(numericForms).join("|")})`, "i");
  allowListScan(ctx, "SCAN-FRAME", "builds a frame that starts with a never-allowed service id (any number spelling)", src, never, [], out, "mask");
  for (const r of cfg.capability_rules) {
    let re: RegExp;
    try {
      re = new RegExp(r.pattern);
    } catch {
      out.push(f("SCAN-CAP", `${r.id}: the pattern does not compile`));
      continue;
    }
    if (r.text !== "mask" && r.text !== "keep" && r.text !== "raw") out.push(f("SCAN-CAP", `${r.id}: text must be mask, keep or raw`));
    allowListScan(ctx, "SCAN-CAP", `${r.id}: ${r.why}`, src, re, r.allow, out, r.text === "raw" ? "raw" : r.text === "keep" ? "keep" : "mask");
  }
  // Every source file counts as a caller: the public site and the root scripts reach cars and the simulator too.
  allowListScan(ctx, "SCAN-REQUEST", "calls a link's .request( (in any spelling: spaced, optional-chained)", src, /\.\s*request\s*(?:\?\.\s*)?\(/, cfg.request_sites, out, "mask");
  allowListScan(ctx, "SCAN-REQUEST", "calls a socket's .send(", src, /(?<!this)\.\s*send\s*(?:\?\.\s*)?\(/, cfg.send_sites, out, "mask");
  allowListScan(ctx, "SCAN-ARM", "builds an armed link (arm, armClear or armRestore)", src, /(?<![\w.])(?:arm|armClear|armRestore)\s*\(/, cfg.arm_sites, out, "mask");
  for (const r of cfg.constructor_rules) allowListScan(ctx, "SCAN-CTOR", `builds a ${r.class}: ${r.why}`, src, new RegExp(`\\bnew\\s+${r.class}\\s*[(<]`), r.allow, out, "mask");
  return out;
}

/** (iv-b) No environment variable or flag that can switch a guard off. */
export function checkEnvAndFlags(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const cfg = loadScan(ctx, out);
  if (!cfg) return out;
  const reg = loadRegisters(ctx, []);
  const src = sourceFiles(ctx);
  // The gate's own tools read the environment on purpose (the base ref, the CI event); they are listed in env_allow and cannot loosen a rule (the CI contract forbids the rest).
  const isGate = (p: string): boolean => /^scripts\/safety(?:[-/]|\.)/.test(p);
  const isGuard = (p: string): boolean => !isGate(p) && !!reg && classifyChange(reg.crit, [{ status: "M", path: p }]).cls === "A";
  // Every way to read the environment or stored settings: process.env, process["env"], process[x], destructuring, globalThis.process, Deno and Bun.
  const envRe = /\bprocess\s*\??\.\s*env\b|\bprocess\s*\??\.?\s*\[|\{[^{}]*\benv\b[^{}]*\}\s*=\s*(?:process|globalThis)\b|\bglobalThis\s*(?:\??\.|\[)\s*["']?process|\b(?:Deno|Bun)\s*\.\s*env\b|import\.meta\.env|\blocalStorage\b|\bsessionStorage\b|\bgetenv\b/;
  const allowed = new Set(cfg.env_allow.map((a) => a.file));
  const hit = new Set<string>();
  for (const p of src) {
    const text = mask(ctx.read(p));
    const m = envRe.exec(text);
    if (!m) continue;
    hit.add(p);
    // A class A guard file reads no environment at all, whatever the list says.
    if (isGuard(p)) out.push(f("SCAN-ENV", `${p}:${lineOf(text, m.index)}: a class A guard file reads the environment or storage (${m[0]}). No setting may change a guard`));
    else if (!allowed.has(p) && !p.startsWith("packages/site/") && !p.startsWith("packages/app/")) out.push(f("SCAN-ENV", `${p}:${lineOf(text, m.index)}: reads ${m[0]}. Add it to env_allow in ${SAFETY.scan} with a reason, after checking it cannot reach a guard`));
  }
  for (const a of cfg.env_allow) {
    if (!ctx.exists(a.file)) out.push(f("SCAN-ENV", `${SAFETY.scan}: env_allow names ${a.file}, which does not exist`));
    else if (!hit.has(a.file)) out.push(f("SCAN-ENV", `${SAFETY.scan}: env_allow names ${a.file}, which no longer reads the environment: remove it`));
  }
  let flag: RegExp;
  try {
    flag = new RegExp(cfg.forbidden_flag_pattern, "i");
  } catch {
    return [...out, f("SCAN-ENV", "forbidden_flag_pattern does not compile")];
  }
  for (const p of src) {
    const text = maskKeep(ctx.read(p));
    const m = flag.exec(text);
    if (m) out.push(f("SCAN-ENV", `${p}:${lineOf(text, m.index)}: "${m[0]}" looks like a switch that turns a guard off`));
  }
  return out;
}

// The marker words are joined here so this file never contains the marker it searches for.
const MARKER = new RegExp(`(?:TO${"DO"}|FIX${"ME"}|XX${"X"}|HA${"CK"})[\\s:(\\-\\[]*(?:safety|ceiling|guard|unsafe|real[ -]car|armed|write path)`, "i");

/** (iv-c) No marker saying a safety problem is known and left, in code, tests, scripts or workflows. */
export function checkMarkers(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  for (const p of ctx.files) {
    if (!/\.(?:ts|tsx|cts|mts|js|mjs|css|yml|yaml)$/.test(p)) continue;
    const text = ctx.read(p);
    const m = MARKER.exec(text);
    if (m) out.push(f("MARKER", `${p}:${lineOf(text, m.index)}: an unresolved safety marker ("${m[0].trim()}"). Fix it, or write it into hazards.json as an open gap`));
  }
  return out;
}

/** Test files whose tests prove a guard: everything a requirement cites, everything tagged, and every pro-* and safety-* test. */
export function safetyTestFiles(ctx: Ctx): string[] {
  const set = new Set<string>();
  const reg = loadRegisters(ctx, []);
  if (reg) for (const r of reg.reqs) for (const t of r.tests) set.add(t.split("::")[0] as string);
  for (const p of ctx.files) {
    if (!isTestFile(p)) continue;
    if (/\/(?:pro-|safety-)[^/]*\.test\.ts$/.test(p) || /car-faults|assist-soak|safe-mode|put-back|bypass/.test(p) || /\[SR-\d{3}\]/.test(ctx.read(p))) set.add(p);
  }
  return [...set].filter((p) => ctx.exists(p)).sort();
}

/** (iv-d) No skipped or to-do tests in a safety test file, and no .only anywhere (it silently turns every other test off). */
export function checkSkips(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  // Any skip, todo or only, as a method on anything (test.skip, t.skip(), describe.todo) or as an option key, whatever its value.
  const skipRe = /\b(?:test|it|describe|suite)\s*\.\s*(?:skip|todo)\b|\b[\w$]+\s*\.\s*(?:skip|todo)\s*\(/;
  const onlyRe = /\b(?:test|it|describe|suite)\s*\.\s*only\b|\b[\w$]+\s*\.\s*only\s*\(/;
  const optRe = /(?:^|[^\w$.])(?:skip|todo|only)\s*:/;
  const safety = new Set(safetyTestFiles(ctx));
  for (const p of ctx.files) {
    if (!isTestFile(p)) continue;
    const text = mask(ctx.read(p));
    const o = onlyRe.exec(text);
    if (o) out.push(f("SKIP", `${p}:${lineOf(text, o.index)}: "${o[0].trim()}" turns every other test off`));
    // The options object of a test call: { skip: x }, { todo: x }, { only: x }, whatever the value.
    for (const c of callsOf(ctx, p)) {
      const cut = c.argsMasked.search(/=>|function\b/);
      const m = optRe.exec(cut < 0 ? c.argsMasked : c.argsMasked.slice(0, cut));
      if (m && (m[0].includes("only") || safety.has(p))) out.push(f("SKIP", `${p}: the test "${c.title.slice(0, 60)}" has an options key "${m[0].replace(/^[^a-z]/, "")}" that skips it or turns the others off`));
    }
    if (!safety.has(p)) continue;
    const s = skipRe.exec(text);
    if (s) out.push(f("SKIP", `${p}:${lineOf(text, s.index)}: a safety test is skipped or left as a to-do ("${s[0].trim()}"). A safety test is never skipped`));
  }
  // The scripts and workflows that run the tests must not carry a skip, only or retry flag either.
  for (const p of ctx.files.filter((x) => x === "package.json" || /^packages\/[^/]+\/package\.json$/.test(x) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(x))) {
    const m = /--test-(?:skip-pattern|only|name-pattern)|--test-rerun|--retries?\b|retry-failed|--bail\b|--passWithNoTests/.exec(ctx.read(p));
    if (m) out.push(f("SKIP", `${p}: "${m[0]}" would hide or retry a failing test`));
  }
  return out;
}

// ---------- channels (IPC) ----------

export interface ChannelEntry { name: string; class: "read" | "look-only" | "write-local" | "file-dialog" | "write" | "network"; method?: string; file?: string; armed_via?: string[]; note: string }

/** A method body in a class source: from "  name(" or "  async name(" at two spaces to the closing "  }". */
export function methodBody(text: string, name: string): string | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^  (?:async )?${name}\\s*\\(`).test(l));
  if (start < 0) return undefined;
  if (/\}\s*$/.test(lines[start] as string) && (lines[start] as string).split("{").length === (lines[start] as string).split("}").length) return lines[start];
  for (let i = start + 1; i < lines.length; i++) if (lines[i] === "  }") return lines.slice(start, i + 1).join("\n");
  return undefined;
}

/** Code that arms a link or starts a write: a call, not the mere mention of the armer when it is handed on in a bag of dependencies. */
const ARM_WORDS = /\bmakeArmed\b|\b(?:armer|clearArmer)\s*\.\s*(?:change|restore|clear)\b|\bwriteDid\b|\bapplyCoding\b|\brunClear\b|\bundoCoding\b|\brecoverCoding\b|(?<![\w.])arm(?:Clear|Restore)?\s*\(/;

/**
 * (iv-e) Every desktop channel is in the reviewed list with its class. A read or look-only channel's handler cannot reach the
 * arming code. A write channel's handler must call a function that arms through the session's armer, and nothing else arms.
 * `names` is the live channel set, read from the contract modules by the caller.
 */
export function checkChannels(ctx: Ctx, names: { main: readonly string[]; pro: readonly string[] }): Finding[] {
  const out: Finding[] = [];
  const doc = parseJson<{ channels: ChannelEntry[] }>(ctx, SAFETY.channels, out, "IPC");
  if (!doc) return out;
  if (!Array.isArray(doc.channels)) return [...out, f("IPC", `${SAFETY.channels} must have a "channels" list`)];
  const listed = new Map<string, ChannelEntry>();
  for (const c of doc.channels) {
    if (listed.has(c.name)) out.push(f("IPC", `channel ${c.name} is listed twice`));
    listed.set(c.name, c);
    if (!["read", "look-only", "write-local", "file-dialog", "write", "network"].includes(c.class)) out.push(f("IPC", `channel ${c.name}: class "${c.class}" is not read, look-only, write-local, file-dialog, write or network`));
    if (typeof c.note !== "string" || c.note.trim().length < 8) out.push(f("IPC", `channel ${c.name} needs a note`));
  }
  const live = new Set([...names.main, ...names.pro]);
  for (const n of live) if (!listed.has(n)) out.push(f("IPC", `channel ${n} exists in the code but is not in ${SAFETY.channels}: classify it (read, look-only, write-local, file-dialog, write or network) and have it reviewed`));
  for (const n of listed.keys()) if (!live.has(n)) out.push(f("IPC", `channel ${n} is in ${SAFETY.channels} but not in the code: remove it`));
  for (const n of names.main) if (listed.get(n)?.class === "write") out.push(f("IPC", `channel ${n} is on the plain desktop list and is class write. That list may never write`));

  // Which session call each Pro channel makes, read from the dispatcher itself.
  const read = (p: string): string => (ctx.exists(p) ? ctx.read(p) : "");
  const handlers = stripComments(read("packages/desktop/src/pro/handlers.ts"));
  const session = read("packages/desktop/src/pro/session.ts");
  const contract = read("packages/desktop/src/pro/contract.ts");
  const keyOf = new Map<string, string>();
  for (const m of contract.matchAll(/^\s{2}(\w+):\s*"(pro:[a-z-]+)",/gm)) keyOf.set(m[2] as string, m[1] as string);
  const calls = new Map<string, string>();
  const parts = handlers.slice(Math.max(0, handlers.indexOf("switch (channel)"))).split(/\n\s*case PRO_CHANNELS\./).slice(1);
  for (const part of parts) {
    const key = /^(\w+):/.exec(part)?.[1];
    const m = /(?:\bs|assistFor\(s\))\.(\w+)\(/.exec(part.split("\n").slice(0, 8).join("\n"));
    if (key && m) calls.set(key, m[1] as string);
  }
  const writeMethods = new Set(doc.channels.filter((c) => c.class === "write" && !c.file).map((c) => c.method));
  for (const n of names.pro) {
    const e = listed.get(n);
    if (!e) continue;
    const key = keyOf.get(n);
    const method = key ? calls.get(key) : undefined;
    if (!method) {
      out.push(f("IPC", `channel ${n}: cannot find which call the dispatcher makes for it. The dispatcher or contract changed shape: update the gate`));
      continue;
    }
    if (e.method !== method) out.push(f("IPC", `channel ${n}: the dispatcher calls ${method}() but ${SAFETY.channels} says ${e.method}()`));
    if (e.class === "write") {
      if (!Array.isArray(e.armed_via) || e.armed_via.length === 0) {
        out.push(f("IPC", `channel ${n} is class write and must name what arms for it (armed_via)`));
        continue;
      }
      if (e.file) {
        // A driver (the assisted job) that only calls other write channels' session methods: each must itself be a reviewed write channel.
        const src = stripComments(read(e.file));
        for (const fn of e.armed_via) {
          if (!new RegExp(`\\.${fn}\\(`).test(src)) out.push(f("IPC", `channel ${n}: ${e.file} does not call ${fn}()`));
          if (!writeMethods.has(fn)) out.push(f("IPC", `channel ${n}: ${fn}() is not itself a reviewed write channel`));
        }
        continue;
      }
      const body = methodBody(session, method);
      if (!body) {
        out.push(f("IPC", `channel ${n}: session method ${method}() not found`));
        continue;
      }
      for (const fn of e.armed_via) {
        if (!new RegExp(`\\b${fn}\\(`).test(stripComments(body))) out.push(f("IPC", `channel ${n}: ${method}() does not call ${fn}(), which arms for it`));
        const file = ["packages/desktop/src/pro/coding.ts", "packages/core/src/pro/clear.ts"].find((p) => new RegExp(`export (?:async )?function ${fn}\\b`).test(read(p)));
        if (!file) out.push(f("IPC", `channel ${n}: ${fn}() is not defined in coding.ts or clear.ts`));
        else if (!/\barmer\.(?:change|restore|clear)\(/.test(stripComments(read(file)))) out.push(f("IPC", `channel ${n}: ${file} never arms through the session's armer`));
      }
    } else {
      // The method and everything it calls inside session.ts, however many helpers deep.
      const body = reachableText(mask(session), method) || (methodBody(session, method) ?? "");
      if (ARM_WORDS.test(mask(body))) out.push(f("IPC", `channel ${n} is class ${e.class} but ${method}() reaches arming or writing code (directly or through a helper)`));
    }
  }
  // Only a network channel may reach the update check or open a browser page; no other channel may.
  const NET_WORDS = /\bcheckForUpdate\b|\bfetchManifestText\b|\bopenExternal\b|\bupdateCheck\b|\bupdateOpen\b/;
  for (const n of names.pro) {
    const e = listed.get(n);
    const key = keyOf.get(n);
    const method = key ? calls.get(key) : undefined;
    if (!e || !method || e.class === "network") continue;
    const body = reachableText(mask(session), method) || (methodBody(session, method) ?? "");
    if (NET_WORDS.test(mask(body))) out.push(f("IPC", `channel ${n} is class ${e.class} but ${method}() reaches the update check or the browser opener. Only a network channel may`));
  }
  // Nothing in the Pro dispatcher itself may arm.
  if (ARM_WORDS.test(handlers)) out.push(f("IPC", "the Pro dispatcher reaches arming or writing code directly"));
  return out;
}

// ---------- golden wire (the file; the run is scripts/safety-golden.ts) ----------

export interface GoldenFile {
  version: number;
  frame_classes: Record<string, { reason: string }>;
  scenarios: Record<string, string[]>;
  /** Scenarios that run on the simulated car and send it no frame. Listed so a change that makes one send is seen. */
  silent_scenarios?: string[];
}

/** Frame classes that may never appear in any scenario, with or without a reason: flashing, routines, resets, programming session, bus control. */
export const NEVER_ON_WIRE = (c: string): boolean => c === "10/02" || /^(?:11|28|2f|31|34|35|36|37|38|3d|83|85|87)(?:\/|$)/.test(c);

export function checkGoldenFile(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const g = parseJson<GoldenFile>(ctx, SAFETY.golden, out, "GOLDEN");
  if (!g) return out;
  if (!g.frame_classes || !g.scenarios || typeof g.scenarios !== "object") return [...out, f("GOLDEN", `${SAFETY.golden} needs frame_classes and scenarios`)];
  const used = new Set<string>();
  for (const [name, list] of Object.entries(g.scenarios)) {
    if (!Array.isArray(list) || list.length === 0) out.push(f("GOLDEN", `scenario "${name}" has no frame classes: an empty record proves nothing`));
    else for (const c of list) used.add(c);
  }
  for (const c of used) {
    const e = g.frame_classes[c];
    if (!e || typeof e.reason !== "string" || e.reason.trim().length < 15 || /unreviewed/i.test(e.reason)) out.push(f("GOLDEN", `frame class ${c} is in a scenario but has no reviewed reason in frame_classes`));
    if (NEVER_ON_WIRE(c)) out.push(f("GOLDEN", `frame class ${c} may never appear on the wire`));
  }
  for (const c of Object.keys(g.frame_classes)) if (!used.has(c)) out.push(f("GOLDEN", `frame class ${c} is described but no scenario uses it: remove it`));
  return out;
}

// ---------- mutant list ----------

export interface Mutant { id: string; tier: "quick" | "full"; file: string; find: string; replace: string; why: string; requirements: string[]; tests: string[] }
export interface MutantFile { mutants: Mutant[]; min_total: number; min_quick: number; must_cover: string[] }

/** The mutant list is itself a guard: well formed, big enough, every mutant still applies to the source exactly once, every guard file covered. */
export function checkMutantList(ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const doc = parseJson<MutantFile>(ctx, SAFETY.mutants, out, "MUTANT");
  if (!doc) return out;
  if (!Array.isArray(doc.mutants)) return [...out, f("MUTANT", `${SAFETY.mutants} must have a "mutants" list`)];
  const reg = loadRegisters(ctx, []);
  const ids = new Set<string>();
  let quick = 0;
  for (const m of doc.mutants) {
    if (ids.has(m.id)) out.push(f("MUTANT", `duplicate mutant id ${m.id}`));
    ids.add(m.id);
    if (!["quick", "full"].includes(m.tier)) out.push(f("MUTANT", `${m.id}: tier must be quick or full`));
    if (m.tier === "quick") quick++;
    if (typeof m.why !== "string" || m.why.trim().length < 10) out.push(f("MUTANT", `${m.id}: needs a why`));
    if (!Array.isArray(m.tests) || m.tests.length === 0 || m.tests.some((t) => !ctx.exists(t))) out.push(f("MUTANT", `${m.id}: its tests are missing or do not exist`));
    if (reg) for (const r of m.requirements ?? []) if (!reg.reqs.some((q) => q.id === r)) out.push(f("MUTANT", `${m.id}: cites ${r}, which is not a requirement`));
    if (!ctx.exists(m.file)) {
      out.push(f("MUTANT", `${m.id}: file ${m.file} does not exist`));
      continue;
    }
    const n = m.find ? ctx.read(m.file).split(m.find).length - 1 : 0;
    if (n !== 1) out.push(f("MUTANT", `${m.id}: the text to change occurs ${n} times in ${m.file}, not once. The source changed: update the mutant`));
    if (m.find === m.replace) out.push(f("MUTANT", `${m.id}: the replacement equals the original`));
  }
  if (doc.mutants.length < doc.min_total) out.push(f("MUTANT", `only ${doc.mutants.length} mutants, at least ${doc.min_total} are required`));
  if (quick < doc.min_quick) out.push(f("MUTANT", `only ${quick} quick mutants, at least ${doc.min_quick} are required`));
  const mutated = new Set(doc.mutants.map((m) => m.file));
  for (const g of doc.must_cover ?? []) if (!mutated.has(g)) out.push(f("MUTANT", `guard file ${g} has no mutant`));
  return out;
}

// ---------- all ----------

export interface CheckResult { name: string; findings: Finding[] }

export function runChecks(ctx: Ctx, names: { main: readonly string[]; pro: readonly string[] }): CheckResult[] {
  const guard = (name: string, fn: () => Finding[]): CheckResult => {
    try {
      return { name, findings: fn() };
    } catch (e) {
      // A check that crashes is a failed check, never a pass.
      return { name, findings: [f(name.toUpperCase(), `the check crashed: ${(e as Error).message}`)] };
    }
  };
  return [
    guard("registers", () => checkRegisters(ctx)),
    guard("traceability", () => checkTraceability(ctx)),
    guard("critical-path change", () => checkCriticalChange(ctx)),
    guard("static scans", () => checkStaticScans(ctx)),
    guard("environment and flags", () => checkEnvAndFlags(ctx)),
    guard("unresolved markers", () => checkMarkers(ctx)),
    guard("skipped tests", () => checkSkips(ctx)),
    guard("test quality", () => checkTestQuality(ctx)),
    guard("workflows and build config", () => checkWorkflows(ctx)),
    guard("tracked generated folders", () => checkTracked(ctx)),
    guard("code owners", () => {
      const reg = loadRegisters(ctx, []);
      return reg ? checkOwners(ctx, reg.crit) : [f("OWNERS", "the registers do not load, so code owner coverage cannot be judged")];
    }),
    guard("arming sites", () => checkArming(ctx)),
    guard("channels", () => checkChannels(ctx, names)),
    guard("golden-wire file", () => checkGoldenFile(ctx)),
    guard("mutant list", () => checkMutantList(ctx)),
  ];
}
