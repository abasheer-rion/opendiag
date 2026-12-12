import { useState } from "react";
import { DEMO_FAULTS, DEMO_MODULES } from "../../data/demo.ts";
import { useTimeout } from "../../lib/hooks.ts";
import { CheckIcon, IconSwap } from "../Icons.tsx";

type Phase = "idle" | "building" | "ready";
const BUILD_MS = 900;

export function ReportPane() {
  const [phase, setPhase] = useState<Phase>("idle");
  const later = useTimeout();
  const silent = DEMO_MODULES.filter((m) => m.state === "noreply").length;

  const build = () => {
    if (phase !== "idle") return;
    setPhase("building");
    later(() => setPhase("ready"), BUILD_MS);
  };

  return (
    <div className="dp-in">
      <p className="dp-head">Health report</p>
      <div className="paper" data-phase={phase}>
        <p>
          <b>{DEMO_FAULTS.length}</b> stored faults in 2 modules
        </p>
        <p>
          <b>{DEMO_MODULES.length - silent}</b> modules answered, <b>{silent}</b> did not reply
        </p>
        <p>VIN hidden unless you choose to include it</p>
        <p className="paper-note">Simulated. Nothing is saved or sent.</p>
      </div>
      <div className="rep-act">
        <button type="button" className="btn small primary" onClick={build} disabled={phase !== "idle"}>
          {phase === "idle" ? "Make report" : "Making report"}
        </button>
        {phase === "building" && (
          <div className="prog slim grow" aria-hidden="true">
            <i className="prog-fill building" />
          </div>
        )}
        <span className="rep-ok" data-on={phase === "ready"} role="status">
          <IconSwap on={phase === "ready"} a={<span className="blank" />} b={<CheckIcon />} />
          {phase === "ready" ? "Report ready" : ""}
        </span>
      </div>
    </div>
  );
}
