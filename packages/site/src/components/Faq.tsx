import { useId, useState } from "react";
import { Icon } from "@opendiag/ui";
import { FAQS } from "../data/content.ts";
import { Block } from "./Block.tsx";

export function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  const base = useId();
  return (
    <Block id="faq" title="FAQ" narrow>
      <div className="faq rv">
        {FAQS.map((f, i) => {
          const o = open === i;
          return (
            <div key={f.q} className="faq-item" data-open={o}>
              <h3>
                <button type="button" className="faq-q" aria-expanded={o} aria-controls={`${base}-${i}`} onClick={() => setOpen(o ? null : i)}>
                  <span>{f.q}</span>
                  <Icon name="chevronDown" size={16} />
                </button>
              </h3>
              <div className="faq-panel" id={`${base}-${i}`} role="region" aria-label={f.q} inert={!o}>
                <div>
                  <p>{f.a}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Block>
  );
}
