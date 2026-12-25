// The command palette (Ctrl+K, `:` or F10): a short typed phrase becomes a place to go or a small look-only action.
// Plain TypeScript with only sibling imports, so the same parser runs in the window and on plain Node in the tests.
//
// Everything here is a way to choose where to look. Nothing here reads from the car by itself and nothing here can write:
//   - a module address, a data identifier or a fault code goes to the pane that shows it;
//   - connect, scan, open, read, diff, export, filter go to a screen of this window;
//   - ignore adds a hide rule (kind A) and nothing else: a skip rule is made only on the Rules screen;
//   - backup, restore, clear and code open the Simple screen of the same name. They do not do the thing.
import { checkRule, normCode, validCode } from "./rules-rules.ts";
import type { Rule } from "./rules-rules.ts";

export type Sub = "faults" | "live" | "coding" | "raw";

export type Cmd =
  | { c: "module"; address: number }
  | { c: "node"; id: string }
  | { c: "sub"; sub: Sub; did?: number; code?: string }
  | { c: "fn"; n: number }
  | { c: "filter"; text: string }
  | { c: "simple"; route: string }
  | { c: "rule"; rule: Rule }
  | { c: "none" };

export interface Candidate {
  /** What the list shows. */
  text: string;
  /** What Tab puts in the line. */
  complete: string;
  /** Why this one cannot run, or empty. Such a candidate is shown dimmed and Enter says why. */
  why: string;
  cmd: Cmd;
}

export interface PaletteFacts {
  /** Module addresses in the tree, in order. */
  modules: readonly number[];
  /** The module the tree has chosen, if any. */
  chosen: number | undefined;
}

export const VERBS = ["connect", "scan", "open", "read", "diff", "export", "filter", "ignore", "backup", "restore", "clear", "code"] as const;
export type Verb = (typeof VERBS)[number];

/** The Simple screen each of these four opens. None of them does the thing from the palette. */
export const SIMPLE_ROUTE: Partial<Record<Verb, string>> = { backup: "backups", restore: "backups", clear: "faults", code: "coding" };

export const MAX_CANDIDATES = 8;
const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
const hex4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, "0");
const SUB_WORD: Record<Sub, string> = { faults: "faults", live: "live values", coding: "coding bytes", raw: "frame console" };

/** A token that is a module address: one or two hex digits, with or without 0x. */
export function asAddress(t: string): number | undefined {
  const m = t.match(/^(?:0x)?([0-9a-f]{1,2})$/i);
  return m ? parseInt(m[1] as string, 16) : undefined;
}
export function asDid(t: string): number | undefined {
  const m = t.match(/^(?:0x)?([0-9a-f]{4})$/i);
  return m ? parseInt(m[1] as string, 16) : undefined;
}
export function asCode(t: string): string | undefined {
  const c = normCode(t);
  return /^[0-9A-F]{5,6}$/.test(c) || /^[PCBU][0-9A-F]{4}$/.test(c) ? c : undefined;
}

const needModule = (f: PaletteFacts, what: string): string => (f.chosen === undefined ? `${what}: choose a module first, or type its address` : "");

export function verbHelp(v: Verb): string {
  switch (v) {
    case "open": return "open 40";
    case "read": return "read F190  or  read 480A01 (made-up code)";
    case "ignore": return "ignore  or  ignore code 480A01 (made-up)  or  ignore did F190";
    case "filter": return "filter text";
    default: return v;
  }
}

/** Candidates for what has been typed, best first, at most MAX_CANDIDATES. Pure: it reads nothing but its two arguments. */
export function candidates(buf: string, f: PaletteFacts): Candidate[] {
  const line = buf.trim();
  const out: Candidate[] = [];
  const add = (c: Candidate) => {
    if (out.length < MAX_CANDIDATES && !out.some((x) => x.complete === c.complete && x.text === c.text)) out.push(c);
  };
  const [w0 = "", ...rest] = line.split(/\s+/);
  const word = w0.toLowerCase();
  const arg = rest.join(" ");
  const verb = VERBS.find((v) => v === word);
  const nothing = (): Candidate => ({ text: `nothing matches ${line.slice(0, 30)}`, complete: line, why: "no module, identifier, code or command starts like that", cmd: { c: "none" } });

  if (!line) {
    for (const v of ["connect", "scan", "open", "read", "ignore", "code"] as const) add({ text: v, complete: `${v} `, why: "", cmd: { c: "none" } });
    return out;
  }
  if (verb) {
    for (const c of verbCandidates(verb, arg, f)) add(c);
    if (!out.length) add({ text: `${verb} ${arg}`.trim(), complete: line, why: `${verb}: not understood. Try ${verbHelp(verb)}`, cmd: { c: "none" } });
    return out;
  }
  if (rest.length === 0) {
    const a = asAddress(w0);
    const d = asDid(w0);
    const c = asCode(w0);
    const digits = w0.replace(/^0x/i, "").length;
    const sel = f.chosen === undefined ? "" : ` of 0x${hex2(f.chosen)}`;
    const why = needModule(f, "no module");
    if (a !== undefined && digits === 2) add(moduleCandidate(a, f));
    if (d !== undefined) add({ text: `read ${hex4(d)}${sel}`, complete: `read ${hex4(d)}`, why, cmd: { c: "sub", sub: "live", did: d } });
    if (c !== undefined) add({ text: `fault ${c}${sel}`, complete: `read ${c}`, why, cmd: { c: "sub", sub: "faults", code: c } });
    for (const v of VERBS.filter((x) => x.startsWith(word))) add(verbCandidates(v, "", f)[0] as Candidate);
    if (a !== undefined && digits === 1) add(moduleCandidate(a, f));
    if (!out.length) add(nothing());
    return out;
  }
  for (const v of VERBS.filter((x) => x.startsWith(word))) add(verbCandidates(v, arg, f)[0] ?? nothing());
  if (!out.length) add(nothing());
  return out;
}

function moduleCandidate(a: number, f: PaletteFacts): Candidate {
  return { text: `open module 0x${hex2(a)}`, complete: `open ${hex2(a)}`, why: f.modules.includes(a) ? "" : `no module 0x${hex2(a)} on this car`, cmd: { c: "module", address: a } };
}

function verbCandidates(v: Verb, arg: string, f: PaletteFacts): Candidate[] {
  const a = arg.trim();
  const sel = f.chosen;
  const here = sel === undefined ? "" : ` of 0x${hex2(sel)}`;
  const mod = needModule(f, v);
  const sub = (s: Sub, did?: number, code?: string): Candidate => ({ text: `${v}  ${SUB_WORD[s]}${here}${did !== undefined ? `  ${hex4(did)}` : code ? `  ${code}` : ""}`, complete: `${v} ${a}`.trim(), why: mod, cmd: { c: "sub", sub: s, ...(did !== undefined ? { did } : {}), ...(code ? { code } : {}) } });
  switch (v) {
    case "connect": return [{ text: "connect  the Link screen", complete: "connect", why: "", cmd: { c: "fn", n: 2 } }];
    case "scan": return [{ text: "scan  the scan table", complete: "scan", why: "", cmd: { c: "fn", n: 3 } }];
    case "open": {
      const n = asAddress(a);
      if (n === undefined) return [{ text: "open  type a module address", complete: "open ", why: "an address is one or two hex digits", cmd: { c: "none" } }];
      return [moduleCandidate(n, f)];
    }
    case "read": {
      if (!a) return [sub("live")];
      const d = asDid(a);
      const c = asCode(a);
      return [...(d !== undefined ? [sub("live", d)] : []), ...(c !== undefined ? [sub("faults", undefined, c)] : [])];
    }
    case "diff": return [sub("coding")];
    case "export": return [sub("raw")];
    case "filter": return [{ text: a ? `filter the tree  ${a}` : "filter the tree  type some text", complete: `filter ${a}`.trim(), why: a ? "" : "filter needs some text", cmd: { c: "filter", text: a } }];
    case "ignore": return ignoreCandidates(a, f);
    default: {
      const route = SIMPLE_ROUTE[v] as string;
      return [{ text: `${v}  opens the Simple ${route} screen. It does not ${v} anything from here.`, complete: v, why: "", cmd: { c: "simple", route } }];
    }
  }
}

/** `ignore` only ever makes a hide rule (kind A). A skip rule is made on the Rules screen, on purpose. */
function ignoreCandidates(a: string, f: PaletteFacts): Candidate[] {
  const sel = f.chosen;
  const make = (complete: string, rule: Record<string, unknown>, label: string, extraWhy = ""): Candidate => {
    const c = checkRule({ kind: "hide", ...rule });
    const why = extraWhy || (c.ok ? "" : c.why);
    return { text: `ignore  hide ${label}  (rule A, still read)`, complete, why, cmd: c.ok && !why ? { c: "rule", rule: c.rule } : { c: "none" } };
  };
  const [k = "", v = ""] = a.split(/\s+/);
  if (!a) return sel === undefined ? [{ text: "ignore  choose a module first", complete: "ignore", why: "choose a module first, or type ignore code 480A01", cmd: { c: "none" } }] : [make("ignore", { what: "module", module: sel }, `module 0x${hex2(sel)}`)];
  if (/^code$/i.test(k)) {
    const code = normCode(v);
    const bad = sel === undefined ? "choose a module first: a code is hidden for one module" : validCode(code) ? "" : "a code is 4 to 6 hex digits";
    return [make(`ignore code ${code}`, { what: "fault", ...(sel !== undefined ? { module: sel } : {}), code }, `fault ${code || "?"}${sel === undefined ? "" : ` of 0x${hex2(sel)}`}`, bad)];
  }
  if (/^did$/i.test(k)) {
    const d = asDid(v);
    return [make(`ignore did ${v}`, { what: "did", ...(sel !== undefined ? { module: sel } : {}), did: d ?? -1 }, `identifier ${d === undefined ? v || "?" : hex4(d)}${sel === undefined ? " of every module" : ` of 0x${hex2(sel)}`}`, d === undefined ? "an identifier is four hex digits" : "")];
  }
  const n = asAddress(k);
  if (n !== undefined) return [make(`ignore ${hex2(n)}`, { what: "module", module: n }, `module 0x${hex2(n)}`)];
  return [];
}

/** The function keys. They are no longer drawn: the tab bar is the way in. They stay bound as silent shortcuts. */
export interface FKey {
  key: string;
  word: string;
  needsModule: boolean;
}

export const FKEYS: readonly FKey[] = [
  { key: "F1", word: "help", needsModule: false },
  { key: "F2", word: "link", needsModule: false },
  { key: "F3", word: "scan", needsModule: false },
  { key: "F4", word: "faults", needsModule: true },
  { key: "F5", word: "live", needsModule: true },
  { key: "F6", word: "coding", needsModule: true },
  { key: "F7", word: "log", needsModule: false },
  { key: "F8", word: "rules", needsModule: false },
  { key: "F9", word: "raw", needsModule: true },
  { key: "F10", word: "palette", needsModule: false },
];

/** Keys that work inside the tab that is open. Short on purpose: the tab itself shows the rest. */
export function paneHints(id: string | undefined): string {
  if (!id) return "Pick a module in the tree, then a tab";
  if (id === "work:rules") return "Tab: next field   Enter: add the rule";
  if (id === "modules:scan") return "r: scan again   Up Down: pick a row";
  switch (id.split(":")[2]) {
    case "faults": return "Up Down: row   Enter: details   f: filter   a: active only   r: read";
    case "live": return "r: read list   d: one value   p: probe   x: stop   Up Down: row";
    case "coding": return "arrows: byte   0-7: flip a bit   v: undo   [ ]: compare   c: checksum";
    case "raw": return "c: compose   Enter: ask   e: export   Up Down: frame";
    default: return "g: jump to a module   /: filter   Enter: open";
  }
}
