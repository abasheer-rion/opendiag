import { ADAPTERS } from "../data/content.ts";
import { Info } from "./Info.tsx";

export function Adapters() {
  return (
    <section id="adapters" className="sec" aria-labelledby="adapters-h">
      <div className="wrap">
        <h2 id="adapters-h">Adapters</h2>
        <p className="sec-sub">You need a phone or computer plus one of these. None has been tried on real hardware.</p>
        <ul className="rows">
          {ADAPTERS.map((a) => (
            <li key={a.name} className="arow">
              <div className="arow-main">
                <h3>{a.name}</h3>
                <p>{a.line}</p>
              </div>
              <span className="status">
                <span className="dot warn" aria-hidden="true" />
                {a.status}
              </span>
              <Info label={a.name} align="end">
                {a.info}
              </Info>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
