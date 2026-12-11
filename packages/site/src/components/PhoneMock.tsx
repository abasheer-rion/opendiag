import { TileIcon } from "./Icons.tsx";
import type { TileId } from "../data/content.ts";

// A drawn demo of the app's home screen, using the app's own tile colours. Not a screenshot; the numbers are made up.
const DEMO: readonly [TileId, string, string][] = [
  ["faults", "Faults", "2"],
  ["modules", "Modules", "14"],
  ["live", "Live", ""],
  ["vehicle", "Vehicle", ""],
  ["readiness", "Ready", ""],
  ["report", "Report", ""],
];

export function PhoneMock() {
  return (
    <figure className="mock">
      <div className="phone" aria-hidden="true">
        <div className="phone-top">
          <span>Demo car</span>
          <span className="badge">Simulator</span>
        </div>
        <ul className="m-tiles">
          {DEMO.map(([id, label, n]) => (
            <li key={id} className={`tile t-${id}`}>
              <TileIcon id={id} size={26} />
              <span className="tile-label">{label}</span>
              {n && <span className="tile-count">{n}</span>}
            </li>
          ))}
        </ul>
        <p className="phone-foot">Read only</p>
      </div>
      <figcaption>Drawn demo of the app. Simulated data, not a photo of a real car.</figcaption>
    </figure>
  );
}
