import { useState } from "react";
import { DEMO_FAULTS } from "../../data/demo.ts";
import { Chevron } from "../Icons.tsx";
import { vars } from "./vars.ts";

export function FaultsPane() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="dp-in">
      <p className="dp-head">{DEMO_FAULTS.length} stored faults</p>
      <ul className="frows">
        {DEMO_FAULTS.map((f, i) => {
          const o = open === f.code;
          return (
            <li key={f.code} className="frow" data-open={o} style={vars({ "--i": i })}>
              <button type="button" className="frow-b" aria-expanded={o} aria-controls={`f-${f.code}`} onClick={() => setOpen(o ? null : f.code)}>
                <span className="fcode">{f.code}</span>
                <span className="ftitle">{f.title}</span>
                <span className="fchev">
                  <Chevron />
                </span>
              </button>
              <div className="frow-panel" id={`f-${f.code}`} role="region" aria-label={`${f.code} meaning`} inert={!o}>
                <div>
                  <p className="fmean">{f.meaning}</p>
                  <p className="fsrc">Reported by {f.module}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
