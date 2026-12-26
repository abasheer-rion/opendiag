import { useRef, useState, type KeyboardEvent } from "react";
import { Icon, SearchInput } from "@opendiag/ui";
import { FAQS, REPO } from "../data/content.ts";
import { countLine, faqFocus, filterFaqs, toggled } from "../lib/faq.ts";

/** Questions as an accordion. The answer opens with a clip-path reveal, so no height is ever animated. */
export function Faq() {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const shown = filterFaqs(FAQS, search);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>("button.faq-q") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const to = faqFocus(e.key, at, buttons.length);
    if (to === null) return;
    e.preventDefault();
    buttons[to]?.focus();
  };

  return (
    <section id="faq" className="home-sec wrap faq" aria-labelledby="faq-h">
      <div className="faq-side">
        <h2 id="faq-h">Questions</h2>
        <p className="faq-lead">Short answers. If yours is missing, ask on GitHub.</p>
        <SearchInput value={search} onChange={setSearch} placeholder="Search the questions" />
        <p className="faq-count" aria-live="polite">{countLine(shown.length, FAQS.length)}</p>
        <a className="faq-ask" href={`${REPO}/issues`}>Ask on GitHub<Icon name="arrowUpRight" size={14} /></a>
      </div>
      <div className="faq-list" ref={list} onKeyDown={onKey}>
        {shown.map((f, i) => {
          const on = open.includes(f.q);
          return (
            <div key={f.q} className="faq-item" data-open={on}>
              <h3>
                <button type="button" id={`faq-q-${i}`} className="faq-q" aria-expanded={on} aria-controls={`faq-a-${i}`} onClick={() => setOpen((o) => toggled(o, f.q))}>
                  <span>{f.q}</span>
                  <span className="faq-plus" aria-hidden="true"><Icon name="plus" size={14} /></span>
                </button>
              </h3>
              <div id={`faq-a-${i}`} className="faq-panel" role="region" aria-labelledby={`faq-q-${i}`}>
                <div><p>{f.a}</p></div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
