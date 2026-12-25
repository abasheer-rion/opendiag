// The Rules screen's rules (Ignorieren): what the Expert window leaves out of its own views, and what it does not read.
// Plain TypeScript with no imports, so the window and the main process check a rule with the same code, and plain Node tests it.
//
// Two kinds, and only two:
//   hide  (A)  leaves a module, a fault code or a data identifier out of a view in this window. Nothing is not-read: the
//              data is still asked for and still counted. A count says how much is hidden, in the same place.
//   skip       does not ask for a module, or for one data identifier, in the reads the Expert window starts by itself
//              (the scan, the data browser, the console, the coding view).
// The airbag module (0x01) is treated the same way: a fault in it is never hidden, never skipped, and no rule may name it.
// A rule never reaches the checks, the Simple screens, a clear, a snapshot, a report or an export: those do not call
// this file. Emissions are never hidden and never skipped: a rule that names an emissions module is refused here, and the
// matchers below answer no for one even if a hand-edited file holds it.

export type RuleKind = "hide" | "skip";
export type RuleWhat = "module" | "fault" | "did";

export interface Rule {
  kind: RuleKind;
  what: RuleWhat;
  /** Module address. Always for a module rule; optional for a data identifier rule; never for a fault rule here. */
  module?: number;
  /** Fault code, upper case hex such as `480A01`. Fault rules only. */
  code?: string;
  /** Data identifier. Data identifier rules only. */
  did?: number;
  /** A word of the owner's own. Shown in the list, never matched. */
  note?: string;
}

/** What the rules channels return: the list for this car, and how many entries of a damaged file were dropped. */
export interface RulesReply {
  vin: string;
  rules: Rule[];
  dropped: number;
}

export const MAX_RULES = 64;
export const MAX_NOTE = 60;

/** The modules whose data is the legal emissions data: the engine control and the generic OBD addresses. */
export const isEmissionsModule = (address: number): boolean => address === 0x12 || (address >= 0x7e0 && address <= 0x7ef) || address === 0x7df;

/** The airbag control module. What it reports is never left out of a view and never left unread. Matches core's SRS_ADDRESS. */
export const isAirbagModule = (address: number): boolean => address === 0x01;

/** Modules no rule may name: the emissions data, and the airbag module. */
export const isProtectedFromRules = (address: number): boolean => isEmissionsModule(address) || isAirbagModule(address);

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
const hex4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, "0");
const addr = (a: number): string => `0x${hex2(a)}`;

/** The same code written the same way: upper case, no spaces, no 0x. */
export const normCode = (text: string): string => text.replace(/\s+/g, "").replace(/^0x/i, "").toUpperCase();
export const validCode = (code: string): boolean => /^[0-9A-F]{4,6}$/.test(code) || /^[PCBU][0-9A-F]{4}$/.test(code);

export type RuleCheck = { ok: true; rule: Rule } | { ok: false; why: string };

/** Checks one rule from any source: the form, the palette, the file, the channel. Returns the rule in its one written form. */
export function checkRule(raw: unknown): RuleCheck {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, why: "a rule is a small object" };
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!["kind", "what", "module", "code", "did", "note"].includes(k)) return { ok: false, why: `no such field: ${k.slice(0, 20)}` };
  if (o.kind !== "hide" && o.kind !== "skip") return { ok: false, why: "a rule hides or skips. Nothing else exists." };
  if (o.what !== "module" && o.what !== "fault" && o.what !== "did") return { ok: false, why: "a rule is about a module, a fault code or a data identifier" };
  const kind = o.kind;
  const what = o.what;
  const module = o.module;
  if (module !== undefined && (typeof module !== "number" || !Number.isInteger(module) || module < 0 || module > 0xff)) return { ok: false, why: "the module is an address 00 to FF" };
  if (o.note !== undefined && (typeof o.note !== "string" || o.note.length > MAX_NOTE || /[\r\n\t]/.test(o.note))) return { ok: false, why: `a note is one line of at most ${MAX_NOTE} characters` };
  const note = typeof o.note === "string" && o.note.trim() ? { note: o.note.trim() } : {};
  if (module !== undefined && isAirbagModule(module)) return { ok: false, why: `${addr(module)} is the airbag module. An airbag fault is never hidden and never skipped.` };
  if (module !== undefined && isEmissionsModule(module)) return { ok: false, why: `${addr(module)} carries the emissions data. Emissions are never hidden and never skipped.` };
  if (what === "module") {
    if (module === undefined) return { ok: false, why: "a module rule needs the module address" };
    if (o.code !== undefined || o.did !== undefined) return { ok: false, why: "a module rule names only the module" };
    return { ok: true, rule: { kind, what, module, ...note } };
  }
  if (what === "fault") {
    if (kind === "skip") return { ok: false, why: "a fault code cannot be skipped. A skip is about what is asked for, and codes come with the list." };
    if (typeof o.code !== "string") return { ok: false, why: "a fault rule needs the code" };
    const code = normCode(o.code);
    if (!validCode(code)) return { ok: false, why: "a code is 4 to 6 hex digits, such as 480A01" };
    if (/^[PCBU]/.test(code)) return { ok: false, why: "a code with a letter is the generic form that emissions use. It is never hidden." };
    if (o.did !== undefined) return { ok: false, why: "a fault rule names a code, not an identifier" };
    if (module === undefined) return { ok: false, why: "name the module too, so the same code number on another module is not hidden" };
    return { ok: true, rule: { kind, what, module, code, ...note } };
  }
  if (typeof o.did !== "number" || !Number.isInteger(o.did) || o.did < 0 || o.did > 0xffff) return { ok: false, why: "an identifier is 0000 to FFFF" };
  if (o.code !== undefined) return { ok: false, why: "an identifier rule names an identifier, not a code" };
  return { ok: true, rule: { kind, what, ...(module !== undefined ? { module } : {}), did: o.did, ...note } };
}

export const sameRule = (a: Rule, b: Rule): boolean => a.kind === b.kind && a.what === b.what && a.module === b.module && a.code === b.code && a.did === b.did;

export type ListCheck = { ok: true; rules: Rule[] } | { ok: false; why: string };

/** The whole list: every rule valid, no copy of one, at most MAX_RULES. */
export function checkRules(raw: unknown): ListCheck {
  if (!Array.isArray(raw)) return { ok: false, why: "the rules are a list" };
  if (raw.length > MAX_RULES) return { ok: false, why: `${MAX_RULES} rules is the most` };
  const out: Rule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = checkRule(raw[i]);
    if (!c.ok) return { ok: false, why: `rule ${i + 1}: ${c.why}` };
    if (out.some((r) => sameRule(r, c.rule))) return { ok: false, why: `rule ${i + 1}: the same rule is already there` };
    out.push(c.rule);
  }
  return { ok: true, rules: out };
}

/** A list read from a file: the rules that pass are kept, the rest are counted. A hand-edited file cannot put one past the checks. */
export function sanitise(raw: unknown): { rules: Rule[]; dropped: number } {
  if (!Array.isArray(raw)) return { rules: [], dropped: 0 };
  const rules: Rule[] = [];
  let dropped = 0;
  for (const x of raw.slice(0, MAX_RULES * 2)) {
    const c = checkRule(x);
    if (c.ok && !rules.some((r) => sameRule(r, c.rule)) && rules.length < MAX_RULES) rules.push(c.rule);
    else dropped++;
  }
  return { rules, dropped };
}

/* ----------------------------------------------------------------- matching */

/** Modules the window does not draw. */
export function hiddenModules(rules: readonly Rule[]): Set<number> {
  return new Set(rules.filter((r) => r.kind === "hide" && r.what === "module" && r.module !== undefined && !isProtectedFromRules(r.module)).map((r) => r.module as number));
}

/** Modules the Expert window's own reads do not ask. */
export function skippedModules(rules: readonly Rule[]): Set<number> {
  return new Set(rules.filter((r) => r.kind === "skip" && r.what === "module" && r.module !== undefined && !isProtectedFromRules(r.module)).map((r) => r.module as number));
}

/** A data identifier the reads of this module leave out: a skip on the identifier, on this module or on any. */
export function skipsDid(rules: readonly Rule[], module: number, did: number): boolean {
  if (isProtectedFromRules(module)) return false;
  return rules.some((r) => r.kind === "skip" && r.what === "did" && r.did === did && (r.module === undefined || r.module === module));
}

export function hidesDid(rules: readonly Rule[], module: number, did: number): boolean {
  if (isProtectedFromRules(module)) return false;
  return rules.some((r) => r.kind === "hide" && r.what === "did" && r.did === did && (r.module === undefined || r.module === module));
}

/** A fault the table leaves out. Never one of an emissions module, and never one that is stored as permanent. */
export function hidesFault(rules: readonly Rule[], module: number, code: string, emissions = false): boolean {
  if (isProtectedFromRules(module) || emissions) return false;
  const c = normCode(code);
  return rules.some((r) => r.kind === "hide" && r.what === "fault" && r.module === module && r.code === c);
}

/* ----------------------------------------------------------------- words */

export function ruleWords(r: Rule): string {
  const verb = r.kind === "hide" ? "hide" : "skip reading";
  if (r.what === "module") return `${verb} module ${addr(r.module as number)}`;
  if (r.what === "fault") return `${verb} fault ${r.code} of module ${addr(r.module as number)}`;
  return `${verb} identifier ${hex4(r.did as number)}${r.module !== undefined ? ` of module ${addr(r.module)}` : " of every module"}`;
}

export const kindWord = (k: RuleKind): string => (k === "hide" ? "A  hide in this window, still read" : "skip, not read");

/** What the owner may export of the rules: plain lines, one a rule. The rules themselves are the only content. */
export function exportText(rules: readonly Rule[], vin: string): string {
  return [`# OpenDiag Expert rules, car ${vin || "unknown"}`, "# view filters and read-skip rules only. Checks, snapshots, reports and exports never use them.", ...rules.map((r) => `${r.kind}\t${ruleWords(r)}${r.note ? `\t# ${r.note}` : ""}`)].join("\n");
}

/* ----------------------------------------------------------------- what each rule matches now */

/**
 * What this window has seen, so a rule can say how many things it matches now. Memory only: filled by the panes as they read,
 * emptied when the car changes. It holds names of things, never values.
 */
export class Subjects {
  private modules = new Set<number>();
  private faults = new Map<string, number>();
  private dids = new Map<string, number>();
  clear(): void {
    this.modules.clear();
    this.faults.clear();
    this.dids.clear();
  }
  noteModules(list: readonly number[]): void {
    this.modules = new Set(list);
  }
  noteFaults(module: number, codes: readonly string[]): void {
    for (const k of [...this.faults.keys()]) if (k.startsWith(`${module}:`)) this.faults.delete(k);
    for (const c of codes) this.faults.set(`${module}:${normCode(c)}`, module);
  }
  noteDids(module: number, dids: readonly number[]): void {
    for (const k of [...this.dids.keys()]) if (k.startsWith(`${module}:`)) this.dids.delete(k);
    for (const d of dids) this.dids.set(`${module}:${d}`, module);
  }
  /** How many seen things the rule matches, and how many of its kind were seen at all. */
  count(r: Rule): { matches: number; seen: number } {
    if (r.what === "module") return { matches: this.modules.has(r.module as number) ? 1 : 0, seen: this.modules.size };
    if (r.what === "fault") return { matches: [...this.faults.keys()].filter((k) => k === `${r.module}:${r.code}`).length, seen: this.faults.size };
    const all = [...this.dids.keys()];
    return { matches: all.filter((k) => k.endsWith(`:${r.did}`) && (r.module === undefined || k.startsWith(`${r.module}:`))).length, seen: all.length };
  }
}
