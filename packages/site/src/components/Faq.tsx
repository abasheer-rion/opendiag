import { FAQS } from "../data/content.ts";
import { Chevron } from "./Icons.tsx";

export function Faq() {
  return (
    <section id="faq" className="sec" aria-labelledby="faq-h">
      <div className="wrap narrow">
        <h2 id="faq-h">Questions</h2>
        <div className="faq">
          {FAQS.map((f) => (
            <details key={f.q}>
              <summary>
                <span>{f.q}</span>
                <Chevron />
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
