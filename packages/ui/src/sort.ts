// Pure sorting and filtering behind useSort, useFilters and DataTable. No React.

export type SortDir = "asc" | "desc";
export interface SortState<K extends string> { key: K; dir: SortDir }
export type SortValue = number | string | null | undefined;

/** Clicking the same key flips direction. A new key starts descending (biggest first). */
export function nextSort<K extends string>(s: SortState<K>, key: K): SortState<K> {
  return s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" };
}

/** Sorted copy. Missing values always go last, whatever the direction. Pinned rows always go first. */
export function sortRows<T, K extends string>(rows: readonly T[], get: (row: T, key: K) => SortValue, sort: SortState<K>, pin?: (row: T) => boolean): T[] {
  return [...rows].sort((a, b) => {
    if (pin) {
      const pa = pin(a), pb = pin(b);
      if (pa !== pb) return pa ? -1 : 1;
    }
    const x = get(a, sort.key), y = get(b, sort.key);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    const c = typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y)) : x - y;
    return sort.dir === "asc" ? c : -c;
  });
}

export interface FilterDef<T> { id: string; label: string; test: (row: T) => boolean }

export function toggleId(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Every active filter must pass (AND). The text query, if any, must appear in the row's text. */
export function applyFilters<T>(rows: readonly T[], defs: readonly FilterDef<T>[], active: readonly string[], query = "", text?: (row: T) => string): T[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => active.every((id) => defs.find((d) => d.id === id)?.test(r) ?? true) && (!q || !text || text(r).toLowerCase().includes(q)));
}
