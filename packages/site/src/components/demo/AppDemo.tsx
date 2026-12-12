import { useRef, useState, type KeyboardEvent } from "react";
import { DEMO_MODULES } from "../../data/demo.ts";
import { useReducedMotion } from "../../lib/hooks.ts";
import { ReplayIcon, TileIcon } from "../Icons.tsx";
import type { TileId } from "../../data/content.ts";
import { Connect } from "./Connect.tsx";
import { FaultsPane } from "./FaultsPane.tsx";
import { LivePane } from "./LivePane.tsx";
import { ModulesPane } from "./ModulesPane.tsx";
import { ReportPane } from "./ReportPane.tsx";
import { useConnect } from "./useConnect.ts";
import { vars } from "./vars.ts";

const TABS: readonly { id: TileId; label: string }[] = [
  { id: "faults", label: "Faults" },
  { id: "live", label: "Live" },
  { id: "modules", label: "Modules" },
  { id: "report", label: "Report" },
];

function Tabs({ tab, set }: { tab: number; set: (i: number) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (tab + d + TABS.length) % TABS.length;
    set(n);
    refs.current[n]?.focus();
  };
  return (
    <div className="dtabs" role="tablist" aria-label="Demo sections" style={vars({ "--ti": tab })} onKeyDown={key}>
      <span className="dtab-ind" aria-hidden="true">
        <i key={tab} className="dtab-ind-in" />
      </span>
      {TABS.map((t, i) => (
        <button key={t.id} ref={(el) => void (refs.current[i] = el)} type="button" role="tab" id={`dt-${t.id}`} aria-selected={tab === i} aria-controls={`dp-${t.id}`} tabIndex={tab === i ? 0 : -1} className="dtab" onClick={() => set(i)}>
          <TileIcon id={t.id} size={18} />
          <span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

/** The working part of the demo: four tabs that crossfade. Remounted by Replay so every pane starts fresh. */
function Panes() {
  const [tab, setTab] = useState(0);
  const body = [<FaultsPane key="f" />, <LivePane key="l" active={tab === 1} />, <ModulesPane key="m" />, <ReportPane key="r" />];
  return (
    <div className="dapp">
      <Tabs tab={tab} set={setTab} />
      <div className="dpanes">
        {TABS.map((t, i) => (
          <div key={t.id} className={tab === i ? "dpane on" : "dpane"} role="tabpanel" id={`dp-${t.id}`} aria-labelledby={`dt-${t.id}`} inert={tab !== i}>
            {body[i]}
          </div>
        ))}
      </div>
    </div>
  );
}

export function AppDemo() {
  const [run, setRun] = useState(0);
  const reduced = useReducedMotion();
  const s = useConnect(run, DEMO_MODULES.length, reduced);

  return (
    <figure className="demo">
      <div className="dwin" role="group" aria-label="Simulated demo of the OpenDiag app">
        <div className="dbar">
          <span className="dbar-title">Demo car</span>
          <span className="badge">Simulated demo</span>
          <button type="button" className="btn small ghost replay" onClick={() => setRun((r) => r + 1)}>
            <ReplayIcon />
            Replay
          </button>
        </div>
        <div className="dbody">
          <div className={s.ready ? "dlayer connect" : "dlayer connect on"} inert={s.ready}>
            <Connect s={s} />
          </div>
          <div className={s.ready ? "dlayer app on" : "dlayer app"} inert={!s.ready}>
            <Panes key={run} />
          </div>
        </div>
        <p className="dfoot">Read only</p>
      </div>
      <figcaption>Simulated demo, drawn data. No real car or adapter was used, and nothing is read or written.</figcaption>
    </figure>
  );
}
