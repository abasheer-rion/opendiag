import { DEMO_MODULES, moduleChip } from "../../data/demo.ts";
import { vars } from "./vars.ts";

export function ModulesPane() {
  return (
    <div className="dp-in">
      <p className="dp-head">
        {DEMO_MODULES.length} of {DEMO_MODULES.length} scanned
      </p>
      <div className="prog slim" aria-hidden="true">
        <i className="prog-fill rescan" />
      </div>
      <ul className="mrows">
        {DEMO_MODULES.map((m, i) => (
          <li key={m.name} className="mrow" style={vars({ "--i": i })}>
            <span>{m.name}</span>
            <span className={`chip chip-${m.state}`}>{moduleChip(m)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
