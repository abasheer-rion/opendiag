import { FEATURES } from "../data/content.ts";
import { TileIcon } from "./Icons.tsx";
import { Info } from "./Info.tsx";

export function Features() {
  return (
    <section id="features" className="sec" aria-labelledby="features-h">
      <div className="wrap">
        <h2 id="features-h">What it does</h2>
        <ul className="tiles">
          {FEATURES.map((f) => (
            <li key={f.id} className={`tile t-${f.id}`}>
              <div className="tile-top">
                <TileIcon id={f.id} />
                <Info label={f.title} align="end">
                  {f.info}
                </Info>
              </div>
              <div>
                <h3 className="tile-label">{f.title}</h3>
                <p className="tile-line">{f.line}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
