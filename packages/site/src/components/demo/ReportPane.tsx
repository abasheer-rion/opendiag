import { useState } from "react";
import { Button, KeyValues, Panel, Status } from "@opendiag/ui";
import { DEMO_FAULTS, DEMO_MODULES } from "../../data/demo.ts";
import { useTimeout } from "../../lib/hooks.ts";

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
      <p className="dp-head">Report</p>
      <Panel
        footer={
          <div className="rep-act">
            <Button variant="primary" size="sm" icon="report" loading={phase === "building"} disabled={phase === "ready"} onClick={build}>
              {phase === "idle" ? "Make report" : phase === "building" ? "Making report" : "Made"}
            </Button>
            <span role="status">{phase === "ready" && <Status tone="ok" value="Report ready" />}</span>
          </div>
        }
      >
        <KeyValues
          cols={2}
          items={[
            ["Stored faults", `${DEMO_FAULTS.length} in 2 modules`],
            ["Modules answered", `${DEMO_MODULES.length - silent} of ${DEMO_MODULES.length}`],
            ["Did not reply", String(silent)],
            ["VIN", "Hidden"],
          ]}
        />
      </Panel>
    </div>
  );
}
