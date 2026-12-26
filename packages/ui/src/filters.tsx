// Filtering and sorting: a row of chips above the data. An idle chip is quiet; an applied
// filter turns accent-tinted and gains a remove button; "Reset" appears once anything is applied.
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "./buttons";
import { Icon } from "./icons";
import { applyFilters, nextSort, sortRows, toggleId, type FilterDef, type SortState, type SortValue } from "./sort";

export type { FilterDef, SortState, SortDir } from "./sort";

export function useSort<T, K extends string>(rows: T[], get: (row: T, key: K) => SortValue, initial: SortState<K>, pin?: (row: T) => boolean) {
  const [sort, setSort] = useState<SortState<K>>(initial);
  const sorted = useMemo(() => sortRows(rows, get, sort, pin), [rows, sort, get, pin]);
  const toggle = (key: K) => setSort((s) => nextSort(s, key));
  return { sorted, sort, toggle, setSort };
}

export function useFilters<T>(rows: T[], defs: FilterDef<T>[], text?: (row: T) => string) {
  const [active, setActive] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => applyFilters(rows, defs, active, query, text), [rows, active, defs, query, text]);
  const toggle = (id: string) => setActive((a) => toggleId(a, id));
  const reset = () => { setActive([]); setQuery(""); };
  return { filtered, active, toggle, reset, query, setQuery, count: active.length + (query ? 1 : 0) };
}

export function FilterBar({ children, right, onReset, count = 0 }: { children: ReactNode; right?: ReactNode; onReset?: () => void; count?: number }) {
  return (
    <div className="ui-filterbar">
      <div className="ui-filterbar-l">
        {children}
        {count > 0 && onReset && <Button variant="link" size="sm" onClick={onReset}>Reset</Button>}
      </div>
      {right && <div className="ui-filterbar-r">{right}</div>}
    </div>
  );
}

/** A chip. `active` tints it and shows a remove button; `menu` shows a chevron. */
export function FilterChip({ label, active, onClick, onRemove, icon, menu }:
  { label: ReactNode; active?: boolean; onClick?: () => void; onRemove?: () => void; icon?: string; menu?: boolean }) {
  return (
    <span className={`ui-chip ${active ? "on" : ""}`}>
      <button type="button" className="ui-chip-main" onClick={onClick} aria-pressed={active}>
        {icon && <Icon name={icon} size={13} />}
        <span>{label}</span>
        {menu && !active && <Icon name="chevronDown" size={12} />}
      </button>
      {active && onRemove && <button type="button" className="ui-chip-x" aria-label="Remove filter" onClick={onRemove}><Icon name="close" size={11} /></button>}
    </span>
  );
}

export function Separator() {
  return <span className="ui-vsep" aria-hidden />;
}
