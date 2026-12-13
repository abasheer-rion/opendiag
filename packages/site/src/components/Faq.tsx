import { Icon } from "@opendiag/ui";
import { FAQS } from "../data/content.ts";

export function Faq() {
  return (
    <section id="faq" className="home-sec wrap home-faq" aria-labelledby="faq-h">
      <h2 id="faq-h">Questions</h2>
      <div>
        {FAQS.map((f) => (
          <details key={f.q}>
            <summary>{f.q}<Icon name="chevronDown" size={16} /></summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
