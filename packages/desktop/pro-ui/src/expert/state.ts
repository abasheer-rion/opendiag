// Expert window state as pure reducers: which tree rows are open, which row is chosen, which tabs are open, and the
// small input modes (`g` jump, `/` filter). No React, no clock, no bridge, so every rule is tested on plain Node.
import { addressOfId, findNode, moduleId, pathTo, visibleRows } from "./model.ts";
import type { Lang, TNode } from "./model.ts";

export type Input = { kind: "none" } | { kind: "goto"; buf: string } | { kind: "filter"; buf: string };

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
  lang: Lang;
  /** One line of feedback, cleared by the next action. */
  msg: string;
}

export const initial = (): ExState => ({ open: ["modules"], sel: "modules", tabs: [], active: -1, input: { kind: "none" }, filter: "", help: false, log: true, lang: "both", msg: "" });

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
  | { t: "lang" }
  | { t: "tab"; n: number }
  | { t: "closeTab"; n?: number }
  | { t: "fn"; n: number }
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

export function reduce(prev: ExState, a: Action, tree: readonly TNode[]): ExState {
  const s: ExState = prev.msg ? { ...prev, msg: "" } : prev;
  const editing = s.input.kind !== "none";

  if (s.help) {
    // The help screen swallows everything except the keys that close it.
    if (a.t === "escape" || a.t === "help") return { ...s, help: false };
    return s;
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
    case "log":
      return { ...s, log: !s.log };
    case "lang":
      return { ...s, lang: LANGS[(LANGS.indexOf(s.lang) + 1) % LANGS.length] as Lang };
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
      // The footer keys. Each one only chooses where to look.
      const mod = pathTo(tree, s.sel).find((id) => addressOfId(id) !== undefined && !id.includes(":", 4));
      if (a.n === 2) return openTab({ ...s, open: reveal(s, tree, "link:profile") }, "link:profile");
      if (a.n === 3) return openTab({ ...s, open: reveal(s, tree, "modules:scan") }, "modules:scan");
      if (a.n === 4) {
        if (!mod) return { ...s, msg: "F4: choose a module first  g then its address" };
        const id = `${mod}:faults`;
        return openTab({ ...s, open: reveal(s, tree, id) }, id);
      }
      if (a.n === 5) {
        if (!mod) return { ...s, msg: "F5: choose a module first  g then its address" };
        const id = `${mod}:live`;
        return openTab({ ...s, open: reveal(s, tree, id) }, id);
      }
      if (a.n === 7) return { ...s, log: !s.log };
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
