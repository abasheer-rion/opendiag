import { useId, useState } from "react";
import { FAQS } from "../data/content.ts";
import { MinusIcon, PlusIcon, IconSwap } from "./Icons.tsx";

export function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  const base = useId();
  return (
    <section id="faq" className="sec" aria-labelledby="faq-h">
      <div className="wrap narrow">
        <h2 id="faq-h">Questions</h2>
        <div className="faq">
          {FAQS.map((f, i) => {
            const o = open === i;
            return (
              <div key={f.q} className="faq-item" data-open={o}>
                <h3>
                  <button type="button" className="faq-q" aria-expanded={o} aria-controls={`${base}-${i}`} onClick={() => setOpen(o ? null : i)}>
                    <span>{f.q}</span>
                    <IconSwap on={o} a={<PlusIcon />} b={<MinusIcon />} />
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
      </div>
    </section>
  );
}
