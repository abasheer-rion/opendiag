import type { ReactNode } from "react";
import type { Feature } from "../coding/catalogue.ts";
import { sectionsOf } from "../coding/catalogue.ts";

/** Feature rows under their headings. Headings with nothing under them are left out. */
export function Sections({ list, view, withPage, row }: { list: readonly Feature[]; view: string; withPage?: boolean; row: (f: Feature) => ReactNode }) {
  return (
    <div className="coder-sections">
      {sectionsOf(list, withPage).map((s) => (
        <section key={s.key} className="coder-section" aria-labelledby={`sec-${s.key.replace(/[^a-z0-9]+/gi, "-")}`}>
          <div className="coder-sechead">
            <h2 id={`sec-${s.key.replace(/[^a-z0-9]+/gi, "-")}`}>{s.title}</h2>
            <span className="coder-count">{s.items.length}<span className="coder-sr"> {s.items.length === 1 ? "feature" : "features"}</span></span>
          </div>
          <div className={view === "rows" ? "coder-list" : `coder-grid coder-${view}`}>{s.items.map(row)}</div>
        </section>
      ))}
    </div>
  );
}
