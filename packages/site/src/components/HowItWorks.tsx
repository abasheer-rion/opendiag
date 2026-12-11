import { STEPS } from "../data/content.ts";

export function HowItWorks() {
  return (
    <section id="how" className="sec" aria-labelledby="how-h">
      <div className="wrap">
        <h2 id="how-h">How it works</h2>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <span className="step-n" aria-hidden="true">
                {i + 1}
              </span>
              <h3>{s.title}</h3>
              <p>{s.line}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
