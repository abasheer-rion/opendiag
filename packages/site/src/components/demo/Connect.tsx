import { Icon, Vx } from "@opendiag/ui";
import { CONNECT_STEPS, DEMO_MODULES, SCAN_BATCHES } from "../../data/demo.ts";
import type { ConnectState } from "./useConnect.ts";

/** The fake connect sequence. Every line is drawn, nothing is searched or read. */
export function Connect({ s }: { s: ConnectState }) {
  const per = DEMO_MODULES.length / SCAN_BATCHES;
  return (
    <div className="dc">
      <p className="sr-only" role="status">{s.step > 0 ? CONNECT_STEPS[Math.min(s.step, 4) - 1]?.done : ""}</p>
      <p className="dc-title">Connecting</p>
      <ol className="dc-steps">
        {CONNECT_STEPS.map((c, i) => {
          if (s.step < i) return null;
          const done = s.step > i;
          return (
            <li key={c.doing} className="dc-step anim-rise" data-done={done}>
              <span className="dc-mark" aria-hidden="true">
                {done ? <Icon name="check" size={14} /> : <span className="ui-spinner" />}
              </span>
              <span>{done ? c.done : c.doing}</span>
            </li>
          );
        })}
      </ol>
      {s.step >= 3 && (
        <div className="dc-scan">
          <div className="prog" role="progressbar" aria-label="Simulated module scan" aria-valuemin={0} aria-valuemax={DEMO_MODULES.length} aria-valuenow={s.shown}>
            <i className="prog-fill scanning" />
          </div>
          <p className="dc-count">
            {s.shown} of {DEMO_MODULES.length} modules
          </p>
          <ul className="dc-mods">
            {DEMO_MODULES.slice(0, s.shown).map((m, i) => (
              <Vx as="li" key={m.name} className="anim-rise" vars={{ "--ui-delay": `${(i % Math.ceil(per)) * 30}ms` }}>
                {m.name}
              </Vx>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
