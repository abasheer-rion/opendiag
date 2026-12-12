// Pure helpers for the navigation tree and the command palette. No React.

export interface NavNode {
  id: string;
  label: string;
  icon?: string;
  /** Where the link goes. Leave out for a node that only switches state. */
  href?: string;
  /** Small word after the label, such as "Beta". */
  badge?: string;
  children?: NavNode[];
}
export interface NavGroup { id: string; label?: string; items: NavNode[] }

/** The ids from the top of the tree down to `id`, or [] if it is not in the tree. */
export function navPath(groups: readonly NavGroup[], id: string): string[] {
  const walk = (nodes: readonly NavNode[], trail: string[]): string[] | null => {
    for (const n of nodes) {
      if (n.id === id) return [...trail, n.id];
      const hit = n.children ? walk(n.children, [...trail, n.id]) : null;
      if (hit) return hit;
    }
    return null;
  };
  for (const g of groups) {
    const hit = walk(g.items, []);
    if (hit) return hit;
  }
  return [];
}

/** A node is active if it is the current page or holds the current page. */
export function isActive(groups: readonly NavGroup[], nodeId: string, activeId: string): boolean {
  return navPath(groups, activeId).includes(nodeId);
}

/** Every node, depth first, with the labels of its parents. */
export function flattenNav(groups: readonly NavGroup[]): { node: NavNode; trail: string[] }[] {
  const out: { node: NavNode; trail: string[] }[] = [];
  const walk = (nodes: readonly NavNode[], trail: string[]) => {
    for (const n of nodes) {
      out.push({ node: n, trail });
      if (n.children) walk(n.children, [...trail, n.label]);
    }
  };
  for (const g of groups) walk(g.items, g.label ? [g.label] : []);
  return out;
}

export interface PaletteItem {
  id: string;
  title: string;
  /** Group word shown before the title: "Screen", "Module", "Fault". */
  kind?: string;
  sub?: string;
  icon?: string;
  run: () => void;
}

/** Score of a query against an item: 0 = no match. Starts-with beats word-start beats contains. */
export function paletteScore(item: PaletteItem, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const title = item.title.toLowerCase();
  if (title === q) return 100;
  if (title.startsWith(q)) return 80;
  if (title.split(/[\s\-_/]+/).some((w) => w.startsWith(q))) return 60;
  if (title.includes(q)) return 40;
  const hay = `${item.kind ?? ""} ${item.sub ?? ""}`.toLowerCase();
  if (hay.includes(q)) return 20;
  return 0;
}

export function filterPalette(items: readonly PaletteItem[], query: string, limit = 50): PaletteItem[] {
  return items
    .map((item, i) => ({ item, i, s: paletteScore(item, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.item);
}
