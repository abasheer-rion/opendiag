// The Expert tree: four roots, modules under Modules, and what each leaf shows. Plain TypeScript, no React,
// so the same rules run on plain Node in the tests. It reads what the Pro bridge already returned and nothing else.
import type { Status, Vehicle } from "../bridge.ts";
import type { ScanRow } from "./scan-rules.ts";

/** `R` look only, `W` a stored option can be changed (through a job), `B` needs a saved copy first, `X` refused here. */
export type Risk = "R" | "W" | "B" | "X";
export type Lang = "both" | "orig" | "en";

export interface TNode {
  id: string;
  /** English gloss. */
  en: string;
  /** German term. The original string and the stable key for searching. */
  de: string;
  /** Address or code, shown first. */
  hex?: string;
  risk?: Risk;
  /** False when the pane for it is not in this build. The tree still shows it so the depth is visible. */
  built: boolean;
  /** `de` is the maker's short name (DME, FEM), not German: it shows whatever the language setting. */
  code?: boolean;
  /** One word of reason when it is not built, or a fact about the node. */
  note?: string;
  children?: TNode[];
}

export const ROOTS = ["link", "car", "modules", "work"] as const;
export type RootId = (typeof ROOTS)[number];

const leaf = (id: string, de: string, en: string, risk: Risk, built: boolean, note?: string): TNode => ({ id, de, en, risk, built, ...(note ? { note } : {}) });

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
export const moduleId = (address: number): string => `mod:${hex2(address)}`;
export const addressOfId = (id: string): number | undefined => {
  const m = /^mod:([0-9A-F]{2})(?::|$)/.exec(id);
  return m ? parseInt(m[1] as string, 16) : undefined;
};

function moduleNode(m: Vehicle["modules"][number]): TNode {
  const id = moduleId(m.address);
  const prot = m.protected;
  return {
    id,
    de: m.name,
    en: m.function,
    code: true,
    hex: `0x${hex2(m.address)}`,
    risk: prot ? "X" : "R",
    built: true,
    ...(m.answered ? {} : { note: "silent" }),
    children: [
      leaf(`${id}:identity`, "Identifikation", "Identity", "R", true),
      leaf(`${id}:faults`, "Fehlerspeicher", "Faults", "R", true),
      // The airbag module gets its investigation beside its fault list. Look only.
      ...(m.address === 0x01 ? [leaf(`${id}:srs`, "Airbag-Untersuchung", "Airbag (SRS) investigation", "R", true)] : []),
      leaf(`${id}:live`, "Istwerte", "Live values", "R", true),
      leaf(`${id}:actuators`, "Stellglieder", "Actuators", "X", false, "catalogue only, nothing can be sent"),
      leaf(`${id}:coding`, "Codierung", "Coding", prot ? "X" : "W", true),
      leaf(`${id}:services`, "Dienste", "Services", "R", false, "not in this build"),
      leaf(`${id}:raw`, "Rohdaten", "Raw", "R", true),
    ],
  };
}

/** A module the table knows that did not answer: a node with no children, so `g` and Enter still reach it and say why it is silent. */
function silentNode(r: ScanRow): TNode {
  return { id: moduleId(r.address), de: r.short, en: r.long, code: true, hex: r.hex, risk: r.protected ? "X" : "R", built: true, note: r.status === "FAIL" ? "expected, silent" : "silent" };
}

/**
 * The whole tree for what the window knows now. Before the first reply the Modules root is empty and says so.
 * `scan` is the Verbau table when one was made: modules that did not answer then sit in a group of their own, so the
 * known F-series modules are all in the tree and none of them is made to look present.
 */
export function buildTree(vehicle?: Vehicle, scan?: readonly ScanRow[], hidden?: ReadonlySet<number>): TNode[] {
  const answered = new Set((vehicle?.modules ?? []).map((m) => m.address));
  // A hide rule leaves a module out of this tree and nothing else. The Modules row says how many, and F8 lists the rules.
  const drop = (a: number) => hidden?.has(a) ?? false;
  const shownModules = (vehicle?.modules ?? []).filter((m) => !drop(m.address));
  const silent = (scan ?? []).filter((r) => (r.status === "SILENT" || r.status === "FAIL") && !answered.has(r.address) && !drop(r.address));
  const hiddenCount = (vehicle?.modules ?? []).filter((m) => drop(m.address)).length;
  return [
    {
      id: "link",
      de: "Verbindung",
      en: "Link",
      built: true,
      children: [leaf("link:profile", "Profil", "Profile", "R", true), leaf("link:trace", "Ablauf", "Trace", "R", true)],
    },
    { id: "car", de: "Fahrzeug", en: "Car", built: true, children: [leaf("car:identity", "Kennung", "Identity", "R", true)] },
    {
      id: "modules",
      de: "Steuergeräte",
      en: "Modules",
      built: true,
      ...(vehicle ? (hiddenCount ? { note: `${hiddenCount} hidden by rules  F8` } : {}) : { note: "no scan yet" }),
      children: [
        { id: "modules:scan", de: "Verbau", en: "Scan table", risk: "R", built: true, ...(scan ? { note: `${scan.filter((r) => r.status === "OK" || r.status === "WARN").length} answered` } : { note: "F3 to scan" }) },
        ...shownModules.map(moduleNode),
        ...(silent.length ? [{ id: "modules:silent", de: "Keine Antwort", en: "No answer", built: true, note: `${silent.length}`, children: silent.map(silentNode) } satisfies TNode] : []),
      ],
    },
    {
      id: "work",
      de: "Arbeit",
      en: "Work",
      built: true,
      children: [leaf("work:jobs", "Aufträge", "Jobs", "R", true), leaf("work:backups", "Sicherung", "Backups", "R", true), leaf("work:history", "Verlauf", "History", "R", true), leaf("work:sources", "Datenquellen", "Data sources", "R", true), leaf("work:rules", "Ignorieren", "Rules", "R", true), leaf("work:journal", "Diagnoseprotokoll", "Diagnosis log", "R", false, "not in this build")],
    },
  ];
}

export function findNode(tree: readonly TNode[], id: string): TNode | undefined {
  for (const n of tree) {
    if (n.id === id) return n;
    const c = n.children && findNode(n.children, id);
    if (c) return c;
  }
  return undefined;
}

/** Ids from the root down to this node, the node last. Empty when it is not in the tree. */
export function pathTo(tree: readonly TNode[], id: string): string[] {
  for (const n of tree) {
    if (n.id === id) return [n.id];
    const rest = n.children ? pathTo(n.children, id) : [];
    if (rest.length) return [n.id, ...rest];
  }
  return [];
}

/** What a row says for the chosen language. Search always matches both. */
export function label(n: Pick<TNode, "de" | "en">, lang: Lang): string {
  return lang === "orig" ? n.de : lang === "en" ? n.en : n.de === n.en ? n.de : `${n.de}  ${n.en}`;
}

/** Plain name first, the other language second and small. Used by the tree and the tabs. `label` above keeps the old one line form. */
export function labelParts(n: Pick<TNode, "de" | "en" | "code">, lang: Lang): { main: string; sub: string } {
  if (lang === "orig") return { main: n.de, sub: "" };
  if (lang === "en") return { main: n.en, sub: n.code && n.de !== n.en ? n.de : "" };
  return { main: n.en, sub: n.de === n.en ? "" : n.de };
}

export const matches = (n: TNode, q: string): boolean => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [n.de, n.en, n.hex ?? "", n.id].some((x) => x.toLowerCase().includes(s));
};

export interface Row {
  node: TNode;
  depth: number;
  parent: string | undefined;
  open: boolean;
  hasChildren: boolean;
}

/**
 * The rows on screen: expanded nodes show their children. With a filter, every match shows with the
 * nodes above it, all open, and nothing else.
 */
export function visibleRows(tree: readonly TNode[], open: readonly string[], filter = ""): Row[] {
  const out: Row[] = [];
  const q = filter.trim();
  const keep = (n: TNode): boolean => matches(n, q) || (n.children?.some(keep) ?? false);
  const walk = (nodes: readonly TNode[], depth: number, parent: string | undefined): void => {
    for (const n of nodes) {
      if (q && !keep(n)) continue;
      const hasChildren = (n.children?.length ?? 0) > 0;
      const isOpen = q ? hasChildren : open.includes(n.id);
      out.push({ node: n, depth, parent, open: isOpen, hasChildren });
      if (isOpen && n.children) walk(n.children, depth + 1, n.id);
    }
  };
  walk(tree, 0, undefined);
  return out;
}

export const RISK_WORD: Record<Risk, string> = {
  R: "read: only looks",
  W: "stored option: can change, only through a job",
  B: "needs a saved copy first",
  X: "refused: read only",
};

/** A short plain word for the access a node has, shown in the tree and the details. R says nothing in the tree: looking is the normal case. */
export const RISK_SHORT: Record<Risk, string> = { R: "look only", W: "job only", B: "copy first", X: "protected" };

/** Short tab title: the module address and the leaf, e.g. `0x40 Faults`. */
export function tabTitle(tree: readonly TNode[], id: string, lang: Lang): string {
  const n = findNode(tree, id);
  if (!n) return id;
  const p = pathTo(tree, id);
  const owner = p.length > 1 ? findNode(tree, p[p.length - 2] as string) : undefined;
  const short = lang === "orig" ? n.de : n.en;
  return owner?.hex && id.includes(":", 4) ? `${owner.hex} ${short}` : n.hex ? `${n.hex} ${short}` : short;
}
