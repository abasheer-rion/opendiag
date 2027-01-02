// Expert window state as pure reducers: which tree rows are open, which row is chosen, which tabs are open, and the
// small input modes (`g` jump, `/` filter). No React, no clock, no bridge, so every rule is tested on plain Node.
import { addressOfId, findNode, moduleId, pathTo, visibleRows } from "./model.ts";
import type { Lang, TNode } from "./model.ts";
import { candidates, MAX_CANDIDATES } from "./palette-rules.ts";
import type { Candidate, Cmd } from "./palette-rules.ts";
import type { Rule } from "./rules-rules.ts";
import { SECTIONS, sectionOf } from "./sections.ts";

export type Input = { kind: "none" } | { kind: "goto"; buf: string } | { kind: "filter"; buf: string } | { kind: "palette"; buf: string; sel: number };

/** Something the reducer cannot do itself because it lives outside this file: the window carries it out, then says it is done. */
export type Effect = { t: "simple"; route: string } | { t: "rule"; rule: Rule };

/** Tells the pane that opened a data identifier or a fault code to put it in its own find box. `n` counts, so the same one twice still lands. */
export interface Hint {
  n: number;
  did?: number;
  code?: string;
}

export interface ExState {
  /** Expanded node ids. */
  open: string[];
  sel: string;
  /** Open tabs, as node ids. A node has at most one tab. */
  tabs: string[];
  /** Index into `tabs`, or -1 when none is open. */
  active: number;
  input: Input;
  /** The filter that stays after Enter. While typing, the input buffer is the filter. */
  filter: string;
  help: boolean;
  log: boolean;
  /** The inspector column. Open by default, the owner can fold it away. */
  insp: boolean;
  lang: Lang;
  /** One line of feedback, cleared by the next action. */
  msg: string;
  effect?: Effect;
  hint?: Hint;
}

export const initial = (): ExState => ({ open: ["modules"], sel: "modules", tabs: [], active: -1, input: { kind: "none" }, filter: "", help: false, log: false, insp: true, lang: "en", msg: "" });

export type Action =
  | { t: "down" }
  | { t: "up" }
  | { t: "left" }
  | { t: "right" }
  | { t: "enter" }
  | { t: "escape" }
  | { t: "goto" }
  | { t: "filter" }
  | { t: "char"; ch: string }
  | { t: "backspace" }
  | { t: "commit" }
  | { t: "help" }
  | { t: "log" }
  | { t: "insp" }
  | { t: "section"; n: number }
  | { t: "lang" }
  | { t: "german"; on: boolean }
  | { t: "tab"; n: number }
  | { t: "closeTab"; n?: number }
  | { t: "fn"; n: number }
  | { t: "palette" }
  | { t: "palDown" }
  | { t: "palUp" }
  | { t: "palTab" }
  | { t: "effectDone" }
  | { t: "select"; id: string; open?: boolean };

/** The filter text in force now: what is being typed, else what was committed. */
export const filterOf = (s: ExState): string => (s.input.kind === "filter" ? s.input.buf : s.filter);

const LANGS: Lang[] = ["both", "orig", "en"];
const uniq = (a: string[]): string[] => [...new Set(a)];

function rowsOf(s: ExState, tree: readonly TNode[]) {
  return visibleRows(tree, s.open, filterOf(s));
}

function openTab(s: ExState, id: string): ExState {
  const at = s.tabs.indexOf(id);
  if (at >= 0) return { ...s, sel: id, active: at };
  return { ...s, sel: id, tabs: [...s.tabs, id], active: s.tabs.length };
}

/** Opens every node above `id` so it is on screen. */
const reveal = (s: ExState, tree: readonly TNode[], id: string): string[] => uniq([...s.open, ...pathTo(tree, id).slice(0, -1)]);

function jump(s: ExState, tree: readonly TNode[], buf: string): ExState {
  const digits = buf.replace(/^0x/i, "");
  const address = parseInt(digits, 16);
  const id = digits && Number.isFinite(address) ? moduleId(address) : "";
  const known = id && findNode(tree, id);
  const shown = `0x${digits.toUpperCase().padStart(2, "0")}`;
  if (!known) return { ...s, input: { kind: "none" }, msg: `no module ${shown} on this car` };
  return { ...s, input: { kind: "none" }, open: uniq([...reveal(s, tree, id), id]), sel: id, filter: "", msg: "" };
}

/** The module the chosen row is in or under, as a tree id such as `mod:40`. */
export const chosenModule = (s: Pick<ExState, "sel">, tree: readonly TNode[]): string | undefined => pathTo(tree, s.sel).find((id) => addressOfId(id) !== undefined && !id.includes(":", 4));

export function moduleAddresses(tree: readonly TNode[]): number[] {
  const out: number[] = [];
  const walk = (n: TNode) => {
    const a = addressOfId(n.id);
    if (a !== undefined && !n.id.includes(":", 4)) out.push(a);
    n.children?.forEach(walk);
  };
  tree.forEach(walk);
  return out;
}

/** What the palette would offer for this line, in this tree, with this row chosen. The window draws it, the reducer runs it. */
export function paletteList(s: Pick<ExState, "sel">, tree: readonly TNode[], buf: string) {
  const m = chosenModule(s, tree);
  const list = candidates(buf, { modules: moduleAddresses(tree), chosen: m === undefined ? undefined : addressOfId(m) });
  // Nothing else understood the line: it may be the name of a screen or a module, in English or German.
  if (list.some((c) => !c.why)) return list;
  const named = namedCandidates(buf, tree, m);
  return named.length ? named : list;
}

/** Screens and modules whose name starts like the line. Matches German whether or not German names are shown. */
function namedCandidates(buf: string, tree: readonly TNode[], mod: string | undefined): Candidate[] {
  const q = buf.trim().toLowerCase();
  if (q.length < 3) return [];
  // A screen also answers to the name on its tab: the Link tab opens a node called Profile.
  const hit = (n: TNode) => {
    const tab = sectionOf(n.id);
    return [n.de, n.en, tab?.de, tab?.word].some((x) => x?.toLowerCase().startsWith(q));
  };
  const word = (n: TNode) => sectionOf(n.id)?.word ?? n.en;
  const out: Candidate[] = [];
  const walk = (n: TNode) => {
    const a = addressOfId(n.id);
    const module = a !== undefined && !n.id.includes(":", 4);
    // A module's screens are offered once, for the chosen module only.
    if (a !== undefined && !module) return;
    if (out.length < MAX_CANDIDATES && hit(n)) {
      if (module) out.push({ text: `open module ${n.hex}  ${n.en}`, complete: n.de, why: "", cmd: { c: "module", address: a } });
      else if (!n.children) out.push({ text: `open  ${word(n)}`, complete: word(n), why: "", cmd: { c: "node", id: n.id } });
    }
    n.children?.forEach(walk);
  };
  tree.forEach(walk);
  const chosen = mod === undefined ? undefined : findNode(tree, mod);
  // With no module chosen, its screens are still listed, dimmed, with what to do first. A silent module has none of its
  // own, and never borrows another's: the line would name one module and open a different one.
  const anyModule = tree.find((n) => n.id === "modules")?.children?.find((n) => n.children && addressOfId(n.id) !== undefined);
  const silent = chosen !== undefined && !chosen.children;
  for (const n of (chosen && !silent ? chosen : anyModule)?.children ?? []) {
    if (out.length >= MAX_CANDIDATES || !hit(n)) continue;
    const why = !chosen ? `${word(n)}: choose a module first, or type its address` : silent ? `${word(n)}: ${chosen.hex} did not answer, so it has no screens` : "";
    out.push({ text: chosen ? `open  ${word(n)} of ${chosen.hex}` : `open  ${word(n)}`, complete: word(n), why, cmd: why ? { c: "none" } : { c: "node", id: n.id } });
  }
  return out;
}

function runCmd(s: ExState, tree: readonly TNode[], cmd: Cmd): ExState {
  const closed: ExState = { ...s, input: { kind: "none" } };
  const mod = chosenModule(s, tree);
  switch (cmd.c) {
    case "module": {
      const id = moduleId(cmd.address);
      if (!findNode(tree, id)) return { ...closed, msg: `no module 0x${cmd.address.toString(16).toUpperCase().padStart(2, "0")} on this car` };
      return { ...closed, open: uniq([...reveal(s, tree, id), id]), sel: id, filter: "" };
    }
    case "node":
      return findNode(tree, cmd.id) ? openTab({ ...closed, open: reveal(s, tree, cmd.id) }, cmd.id) : { ...closed, msg: "not in this tree" };
    case "sub": {
      if (!mod) return { ...closed, msg: "choose a module first. Press g and its address, or click it in the tree." };
      const id = `${mod}:${cmd.sub}`;
      const n = (s.hint?.n ?? 0) + 1;
      const opened = openTab({ ...closed, open: reveal(s, tree, id) }, id);
      return cmd.did !== undefined || cmd.code ? { ...opened, hint: { n, ...(cmd.did !== undefined ? { did: cmd.did } : {}), ...(cmd.code ? { code: cmd.code } : {}) } } : opened;
    }
    case "fn":
      return reduce(closed, { t: "fn", n: cmd.n }, tree);
    case "filter":
      return fixSel({ ...closed, filter: cmd.text }, tree);
    case "simple":
      return { ...closed, effect: { t: "simple", route: cmd.route } };
    case "rule":
      return { ...closed, effect: { t: "rule", rule: cmd.rule } };
    default:
      return closed;
  }
}

export function reduce(prev: ExState, a: Action, tree: readonly TNode[]): ExState {
  const s: ExState = prev.msg ? { ...prev, msg: "" } : prev;
  const editing = s.input.kind !== "none";

  if (s.help) {
    // The help screen swallows everything except the keys that close it.
    if (a.t === "escape" || a.t === "help") return { ...s, help: false };
    return s;
  }
  if (editing && s.input.kind === "palette") {
    const p = s.input;
    const list = paletteList(s, tree, p.buf);
    switch (a.t) {
      case "escape":
      case "palette":
        return { ...s, input: { kind: "none" } };
      case "char":
        return a.ch.length !== 1 || p.buf.length >= 60 ? s : { ...s, input: { kind: "palette", buf: p.buf + a.ch, sel: 0 } };
      case "backspace":
        return { ...s, input: { kind: "palette", buf: p.buf.slice(0, -1), sel: 0 } };
      case "palDown":
        return { ...s, input: { ...p, sel: Math.min(Math.max(0, list.length - 1), p.sel + 1) } };
      case "palUp":
        return { ...s, input: { ...p, sel: Math.max(0, p.sel - 1) } };
      case "palTab": {
        const c = list[p.sel];
        return c ? { ...s, input: { kind: "palette", buf: c.complete, sel: 0 } } : s;
      }
      case "commit":
      case "enter": {
        const c = list[p.sel];
        if (!c) return { ...s, input: { kind: "none" } };
        if (c.why) return { ...s, msg: c.why };
        if (c.cmd.c === "none") return { ...s, input: { kind: "palette", buf: c.complete, sel: 0 } };
        return runCmd(s, tree, c.cmd);
      }
      default:
        return s;
    }
  }
  if (editing) {
    const input = s.input as Exclude<Input, { kind: "none" }>;
    switch (a.t) {
      case "escape":
        // Esc leaves the prompt and drops what was typed, so a half typed filter does not stay.
        return { ...s, input: { kind: "none" }, ...(input.kind === "filter" ? { filter: "" } : {}) };
      case "char": {
        if (input.kind === "goto") {
          if (!/^[0-9a-fA-F]$/.test(a.ch) || input.buf.length >= 2) return s;
          const buf = input.buf + a.ch.toUpperCase();
          // Two digits are a whole address: jump without another key.
          return buf.length === 2 ? jump(s, tree, buf) : { ...s, input: { kind: "goto", buf } };
        }
        if (a.ch.length !== 1 || input.buf.length >= 40) return s;
        return fixSel({ ...s, input: { kind: "filter", buf: input.buf + a.ch } }, tree);
      }
      case "backspace":
        return fixSel({ ...s, input: { ...input, buf: input.buf.slice(0, -1) } }, tree);
      case "commit":
      case "enter":
        return input.kind === "goto" ? (input.buf ? jump(s, tree, input.buf) : { ...s, input: { kind: "none" } }) : fixSel({ ...s, input: { kind: "none" }, filter: input.buf }, tree);
      default:
        return s;
    }
  }

  const rows = rowsOf(s, tree);
  const at = rows.findIndex((r) => r.node.id === s.sel);
  switch (a.t) {
    case "down":
      return rows.length ? { ...s, sel: (rows[Math.min(rows.length - 1, at + 1)] as (typeof rows)[number]).node.id } : s;
    case "up":
      return rows.length ? { ...s, sel: (rows[Math.max(0, at - 1)] as (typeof rows)[number]).node.id } : s;
    case "right": {
      const r = rows[at];
      if (!r?.hasChildren) return r?.node.built ? openTab(s, r.node.id) : s;
      if (!r.open) return { ...s, open: [...s.open, r.node.id] };
      const next = rows[at + 1];
      return next && next.parent === r.node.id ? { ...s, sel: next.node.id } : s;
    }
    case "left": {
      const r = rows[at];
      if (!r) return s;
      if (r.hasChildren && r.open && !filterOf(s)) return { ...s, open: s.open.filter((x) => x !== r.node.id) };
      return r.parent ? { ...s, sel: r.parent } : s;
    }
    case "enter": {
      const r = rows[at];
      if (!r) return s;
      if (!r.hasChildren) return openTab(s, r.node.id);
      if (!r.open) {
        const opened = { ...s, open: [...s.open, r.node.id] };
        // A module also gets its own tab, so Enter on 0x40 shows the module as well as the way in.
        return addressOfId(r.node.id) !== undefined ? openTab(opened, r.node.id) : opened;
      }
      const next = rows[at + 1];
      return next && next.parent === r.node.id ? { ...s, sel: next.node.id } : s;
    }
    case "escape": {
      if (s.filter) return fixSel({ ...s, filter: "" }, tree);
      const r = rows[at];
      return r?.parent ? { ...s, sel: r.parent } : s;
    }
    case "goto":
      return { ...s, input: { kind: "goto", buf: "" } };
    case "filter":
      return { ...s, input: { kind: "filter", buf: s.filter } };
    case "help":
      return { ...s, help: true };
    case "palette":
      return { ...s, input: { kind: "palette", buf: "", sel: 0 } };
    case "effectDone": {
      const { effect: _done, ...rest } = s;
      void _done;
      return rest;
    }
    case "log":
      return { ...s, log: !s.log };
    case "insp":
      return { ...s, insp: !s.insp };
    case "section": {
      // Ctrl+1..7: the same seven tabs that are on screen, left to right.
      const sec = SECTIONS[a.n - 1];
      return sec ? reduce(s, { t: "fn", n: sec.fn }, tree) : s;
    }
    case "lang":
      return { ...s, lang: LANGS[(LANGS.indexOf(s.lang) + 1) % LANGS.length] as Lang };
    case "german":
      return { ...s, lang: a.on ? "both" : "en" };
    case "tab": {
      const id = s.tabs[a.n - 1];
      return id === undefined ? s : { ...s, sel: id, active: a.n - 1, open: reveal(s, tree, id) };
    }
    case "closeTab": {
      const at = a.n === undefined ? s.active : a.n - 1;
      if (at < 0 || at >= s.tabs.length) return s;
      const tabs = s.tabs.filter((_, i) => i !== at);
      // Closing the open tab moves to its neighbour. Closing another tab keeps the open one open.
      const active = !tabs.length ? -1 : at === s.active ? Math.min(at, tabs.length - 1) : at < s.active ? s.active - 1 : s.active;
      const id = tabs[active];
      return { ...s, tabs, active, ...(id !== undefined && at === s.active ? { sel: id } : {}) };
    }
    case "fn": {
      // The tabs and their F keys. Each one only chooses where to look.
      const mod = chosenModule(s, tree);
      if (a.n === 2) return openTab({ ...s, open: reveal(s, tree, "link:profile") }, "link:profile");
      if (a.n === 3) return openTab({ ...s, open: reveal(s, tree, "modules:scan") }, "modules:scan");
      if (a.n === 4) {
        if (!mod) return { ...s, msg: "Faults: choose a module first. Press g and its address, or click it in the tree." };
        const id = `${mod}:faults`;
        return openTab({ ...s, open: reveal(s, tree, id) }, id);
      }
      if (a.n === 5) {
        if (!mod) return { ...s, msg: "Live values: choose a module first. Press g and its address, or click it in the tree." };
        const id = `${mod}:live`;
        return openTab({ ...s, open: reveal(s, tree, id) }, id);
      }
      if (a.n === 6 || a.n === 9) {
        const sub = a.n === 6 ? "coding" : "raw";
        if (!mod) return { ...s, msg: `${a.n === 6 ? "Coding" : "Raw frames"}: choose a module first. Press g and its address, or click it in the tree.` };
        const id = `${mod}:${sub}`;
        return openTab({ ...s, open: reveal(s, tree, id) }, id);
      }
      if (a.n === 7) return { ...s, log: !s.log };
      if (a.n === 8) return openTab({ ...s, open: reveal(s, tree, "work:rules") }, "work:rules");
      if (a.n === 10) return { ...s, input: { kind: "palette", buf: "", sel: 0 } };
      return s;
    }
    case "select": {
      const r = rows.find((x) => x.node.id === a.id);
      if (!r) return s;
      const chosen = { ...s, sel: a.id };
      if (a.open === false) return chosen;
      return r.hasChildren ? (r.open ? { ...chosen, open: s.open.filter((x) => x !== a.id) } : { ...chosen, open: [...s.open, a.id] }) : openTab(chosen, a.id);
    }
    default:
      return s;
  }
}

/** Keeps the chosen row on screen after the filter changed. If it is gone, the first row is chosen. */
function fixSel(s: ExState, tree: readonly TNode[]): ExState {
  const rows = rowsOf(s, tree);
  if (rows.some((r) => r.node.id === s.sel)) return s;
  const first = rows[0];
  return first ? { ...s, sel: first.node.id } : s;
}

/** Called when the tree changed under the window (a new scan, another car). Tabs for nodes that vanished close. */
export function reconcile(s: ExState, tree: readonly TNode[]): ExState {
  const tabs = s.tabs.filter((id) => findNode(tree, id));
  const open = s.open.filter((id) => findNode(tree, id));
  const activeId = s.tabs[s.active];
  const active = activeId !== undefined && tabs.includes(activeId) ? tabs.indexOf(activeId) : tabs.length ? Math.min(Math.max(s.active, 0), tabs.length - 1) : -1;
  const sel = findNode(tree, s.sel) ? s.sel : (tree[0]?.id ?? "");
  if (tabs.length === s.tabs.length && open.length === s.open.length && active === s.active && sel === s.sel) return s;
  return { ...s, tabs, open, active, sel };
}
