import { useState } from "react";
import { Icon, Panel, Status, Vx } from "@opendiag/ui";
import { DEMO_FAULTS } from "../../data/demo.ts";

export function FaultsPane() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="dp-in">
      <p className="dp-head">{DEMO_FAULTS.length} stored faults</p>
      <Panel flush>
        <ul className="frows">
          {DEMO_FAULTS.map((f, i) => {
            const o = open === f.code;
            return (
              <Vx as="li" key={f.code} className="frow anim-rise" data-open={o} vars={{ "--ui-delay": `${i * 30}ms` }}>
                <button type="button" className="frow-b" aria-expanded={o} aria-controls={`f-${f.code}`} onClick={() => setOpen(o ? null : f.code)}>
                  <span className="fcode">{f.code}</span>
                  <span className="ftitle">{f.title}</span>
                  <Status tone={f.severity} value={f.severity === "alert" ? "Needs attention" : "Watch"} />
                  <span className="fchev">
                    <Icon name="chevronDown" size={14} />
                  </span>
                </button>
                <div className="frow-panel" id={`f-${f.code}`} role="region" aria-label={`${f.code} meaning`} inert={!o}>
                  <div>
                    <p className="fmean">{f.meaning}</p>
                    <p className="fsrc">Reported by {f.module}</p>
                  </div>
                </div>
              </Vx>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
