import { useState } from "react";
import { Panel, Select } from "@opendiag/ui";
import { BATTERY_LIMITS, BATTERY_WORD } from "../../../../core/src/battery.ts";

const TYPES = ["Not known", "AGM", "EFB", "Lead-acid (flooded)", "Lithium"] as const;
interface Fitted {
  type: string;
  ah: string;
}

/** What the reader copied off the battery's label. Kept in this browser; never read from the car. */
export function Battery({ car }: { car: string }) {
  const key = `opendiag.coder.battery.${car}`;
  const [fitted, setFitted] = useState<Fitted>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "null") as Fitted | null;
      if (v && typeof v.type === "string" && typeof v.ah === "string") return v;
    } catch {
      // Storage off or damaged: start blank.
    }
    return { type: TYPES[0], ah: "" };
  });
  const keep = (patch: Partial<Fitted>) => {
    const next = { ...fitted, ...patch };
    setFitted(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Not saved: lasts until the tab closes.
    }
  };

  return (
    <div className="coder-stack">
      <Panel title="Your battery">
        <div className="coder-form">
          <div><span>Type on the label</span><Select label="Battery type" value={fitted.type} onChange={(type) => keep({ type })} options={TYPES.map((t) => [t, t] as const)} /></div>
          <label><span>Capacity on the label (Ah)</span><input className="ui-input" inputMode="numeric" maxLength={3} value={fitted.ah} onChange={(e) => keep({ ah: e.target.value.replace(/\D/g, "") })} /></label>
        </div>
        <p className="ui-label">Typed by you. The type the car is registered with is not read yet.</p>
      </Panel>
      <Panel icon="bolt" title="Voltage now"><p className="coder-link off">Not read. No car is connected.</p></Panel>
      <Panel title="Healthy limits">
        <table className="coder-volts">
          <thead>
            <tr><th scope="col" /><th scope="col" className="good">{BATTERY_WORD.good}</th><th scope="col" className="watch">{BATTERY_WORD.watch}</th><th scope="col" className="bad">{BATTERY_WORD.bad}</th></tr>
          </thead>
          <tbody>
            {Object.values(BATTERY_LIMITS).map((l) => (
              <tr key={l.label}>
                <th scope="row">{l.label}</th>
                <td>{l.label === BATTERY_LIMITS.off.label ? `${l.min} V or more` : `${l.min} to ${l.max} V`}</td>
                <td>{l.lowest} to {l.min} V{l.label === BATTERY_LIMITS.running.label ? `, or ${l.max} to ${l.highest} V` : ""}</td>
                <td>under {l.lowest} V, or over {l.highest} V</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="ui-label">General lead-acid and AGM figures, not BMW's own. {fitted.type === "Lithium" ? "Lithium batteries read differently: use its maker's figures." : "A load test is the real check."}</p>
      </Panel>
      <Panel title="Register a new battery">
        <p>Needed when the new battery's type or capacity differs. Not possible here yet: it writes to the car and has not been tested on real hardware.</p>
      </Panel>
    </div>
  );
}
