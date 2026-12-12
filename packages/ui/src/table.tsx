// DataTable: 44px rows, quiet hairlines, right-aligned numbers, small muted headers,
// click-to-sort columns, an optional pinned row, row links and an empty state.
// A column can show a sign-based tone (an up or down mark), never a good or bad colour.
import type { ReactNode } from "react";
import { useSort } from "./filters";
import { Vx } from "./vars";

export interface Column<T> {
  key: string;
  header: ReactNode;
  /** Value used for sorting. Leave out to make the column unsortable. */
  sort?: (row: T) => number | string | null | undefined;
  render: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  width?: number | string;
}

const alignClass = (a?: "left" | "right" | "center") => a ?? "left";

export function DataTable<T>({ rows, columns, rowKey, initialSort, pin, href, onRowClick, empty = "Nothing to show.", caption, dense, fixed }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  initialSort?: { key: string; dir: "asc" | "desc" };
  pin?: (row: T) => boolean;
  href?: (row: T) => string;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  caption?: string;
  dense?: boolean;
  /** Equal-width layout so columns line up across several tables. Give columns a width. */
  fixed?: boolean;
}) {
  const getter = (row: T, key: string) => columns.find((c) => c.key === key)?.sort?.(row);
  const first = columns[0];
  const { sorted, sort, toggle } = useSort<T, string>(rows, getter, initialSort ?? { key: columns.find((c) => c.sort)?.key ?? first?.key ?? "", dir: "desc" }, pin);
  if (!rows.length) return <div className="ui-empty-inline">{empty}</div>;
  const clickable = Boolean(href || onRowClick);
  return (
    <div className="ui-table-wrap">
      <table className={`ui-table ${dense ? "dense" : ""} ${fixed ? "fixed" : ""}`.replace(/\s+/g, " ").trim()}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => {
              const on = sort.key === c.key;
              const cls = `${alignClass(c.align)} ${c.sort ? "sortable" : ""} ${on ? "sorted" : ""}`.replace(/\s+/g, " ").trim();
              return (
                <Vx as="th" key={c.key} className={cls} vars={{ "--ui-col-w": typeof c.width === "number" ? `${c.width}px` : c.width }}
                  aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                  {c.sort
                    ? <button type="button" className="ui-th-btn" onClick={() => toggle(c.key)}>{c.header}{on && <span className="ui-sort-arrow" aria-hidden>{sort.dir === "asc" ? "↑" : "↓"}</span>}</button>
                    : c.header}
                </Vx>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const link = href?.(r);
            const go = () => { if (link) window.location.hash = link; else onRowClick?.(r); };
            return (
              <tr key={rowKey(r)} className={`${clickable ? "row-link" : ""} ${pin?.(r) ? "pinned" : ""}`.trim()}
                tabIndex={clickable ? 0 : undefined}
                onKeyDown={clickable ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) go(); } : undefined}
                onClick={clickable ? (e) => { if (!(e.target as Element).closest("a, button")) go(); } : undefined}>
                {columns.map((c) => <td key={c.key} className={alignClass(c.align)}>{c.render(r)}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
