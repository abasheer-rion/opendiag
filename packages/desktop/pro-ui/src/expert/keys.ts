// Which key does what. Pure: takes the facts about a key press, returns an action or nothing. The window calls it
// from one listener; whether the key belongs to the tree (and not to a dialog or a text field) is decided by `ignoreTarget`.
import type { Action, Input } from "./state.ts";

export interface KeyFacts {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** Held down: a repeat of an earlier press. */
  repeat?: boolean;
}

/** The `?` key needs Shift on most layouts, so Shift alone never blocks a key. */
export function mapKey(k: KeyFacts, input: Input): Action | undefined {
  if (k.altKey) return undefined;
  if (k.ctrlKey || k.metaKey) {
    if (input.kind !== "none") return undefined;
    if (k.key === "j" || k.key === "J") return { t: "log" };
    if (k.key === "k" || k.key === "K") return { t: "palette" };
    if (k.key === "w" || k.key === "W") return { t: "closeTab" };
    if (/^[1-7]$/.test(k.key)) return { t: "section", n: Number(k.key) };
    return undefined;
  }
  if (input.kind === "palette") {
    if (k.key === "ArrowDown") return { t: "palDown" };
    if (k.key === "ArrowUp") return { t: "palUp" };
    if (k.key === "Tab") return { t: "palTab" };
  }
  if (input.kind !== "none") {
    if (k.key === "Escape") return { t: "escape" };
    if (k.key === "Enter") return { t: "commit" };
    if (k.key === "Backspace") return { t: "backspace" };
    return k.key.length === 1 ? { t: "char", ch: k.key } : undefined;
  }
  switch (k.key) {
    case "ArrowDown": return { t: "down" };
    case "ArrowUp": return { t: "up" };
    case "ArrowLeft": return { t: "left" };
    case "ArrowRight": return { t: "right" };
    case "Enter": return { t: "enter" };
    case "Escape": return { t: "escape" };
    case "g": case "G": return { t: "goto" };
    case "/": return { t: "filter" };
    case "?": return { t: "help" };
    case "l": case "L": return { t: "lang" };
    case "i": case "I": return { t: "insp" };
    case "F1": return { t: "help" };
    case "F2": return { t: "fn", n: 2 };
    case "F3": return { t: "fn", n: 3 };
    case "F4": return { t: "fn", n: 4 };
    case "F5": return { t: "fn", n: 5 };
    case "F6": return { t: "fn", n: 6 };
    case "F7": return { t: "fn", n: 7 };
    case "F8": return { t: "fn", n: 8 };
    case "F9": return { t: "fn", n: 9 };
    case "F10": return { t: "fn", n: 10 };
    case ":": return { t: "palette" };
    default: return undefined;
  }
}

export interface TargetFacts {
  tag: string;
  editable: boolean;
  /** Inside an open dialog. */
  inDialog: boolean;
  /** Inside a table that moves with the arrow keys itself. */
  ownsArrows?: boolean;
  /** On a tab in the tab bar: Left and Right move between the tabs, not in the tree. */
  inTablist?: boolean;
}

/** Keys that belong to something else: a text field, a dialog, or (for Enter) a focused button that will act on it. */
export function ignoreTarget(t: TargetFacts, key: string): boolean {
  if (t.inDialog || t.editable) return true;
  if (t.ownsArrows && (key === "ArrowUp" || key === "ArrowDown")) return true;
  if (t.inTablist && (key === "ArrowLeft" || key === "ArrowRight" || key === "Home" || key === "End")) return true;
  const tag = t.tag.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if ((tag === "BUTTON" || tag === "A") && (key === "Enter" || key === " ")) return true;
  return false;
}

export const HELP_KEYS: readonly (readonly [string, string])[] = [
  ["Tabs", "click a tab, or focus one and press Left Right, then Enter"],
  ["Ctrl+1 to Ctrl+7", "the seven tabs, left to right"],
  ["Up Down", "move in the tree"],
  ["Right Left", "open and close, step in and out"],
  ["Enter", "open the chosen row in a tab"],
  ["Esc", "up one level, clear filter, close help"],
  ["g 40", "jump to module 0x40"],
  ["/", "filter the tree  Enter keeps it  Esc drops it"],
  ["Ctrl+K : F10", "commands: type an address, F190, P0420 or a word"],
  ["Command keys", "Up Down choose  Tab complete  Enter run  Esc close"],
  ["Up Down", "in a table: move between rows. Enter opens a row"],
  ["Pane keys", "the line at the bottom lists the keys of the open tab"],
  ["Ctrl+W", "close the open tab"],
  ["Ctrl+J", "frame log on or off"],
  ["i", "details column on or off"],
  ["L", "German names: show beside English, German only, hide"],
  ["F2 F3 F4 F5 F6 F8 F9", "shortcuts for the same tabs (F8 is Rules, F9 is Raw frames). F7 is the log"],
  ["Alt+Shift+S", "stop writing now, when armed"],
  ["?", "this help"],
];
