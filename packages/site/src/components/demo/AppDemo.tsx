import { useState, type ReactNode } from "react";
import { Badge, Button, Sidebar, Status, Tabs, type NavGroup, type NavNode } from "@opendiag/ui";
import { DEMO_MODULES } from "../../data/demo.ts";
import { useReducedMotion } from "../../lib/hooks.ts";
import { Connect } from "./Connect.tsx";
import { FaultsPane } from "./FaultsPane.tsx";
import { LivePane } from "./LivePane.tsx";
import { ModulesPane } from "./ModulesPane.tsx";
import { ReportPane } from "./ReportPane.tsx";
import { useConnect } from "./useConnect.ts";

const SCREENS = [
  { id: "faults", label: "Faults", icon: "alert" },
  { id: "live", label: "Live", icon: "gauge" },
  { id: "modules", label: "Modules", icon: "module" },
  { id: "report", label: "Report", icon: "report" },
] as const;
type ScreenId = (typeof SCREENS)[number]["id"];

const NAV: NavGroup[] = [{ id: "screens", items: SCREENS.map((s) => ({ id: s.id, label: s.label, icon: s.icon })) }];
const MOBILE_TABS = SCREENS.map((s) => [s.id, s.label] as const);

/** The working part of the demo: the app's own sidebar frame and four screens that crossfade. Remounted by Replay so every screen starts fresh. */
function AppFrame() {
  const [screen, setScreen] = useState<ScreenId>("faults");
  const body: Record<ScreenId, ReactNode> = {
    faults: <FaultsPane />,
    live: <LivePane active={screen === "live"} />,
    modules: <ModulesPane />,
    report: <ReportPane />,
  };
  return (
    <div className="dapp">
      <Sidebar
        brand={{ name: "OpenDiag", badge: "Demo" }}
        workspace={
          <div className="dws">
            <span className="dws-name">Demo car</span>
            <Status tone="info" value="Simulated" />
          </div>
        }
        nav={NAV}
        activeId={screen}
        onNavigate={(n: NavNode) => setScreen(n.id as ScreenId)}
        footer={<Badge icon="lock">Read only</Badge>}
      />
      <div className="dmain">
        <div className="dtabs-m">
          <Tabs value={screen} onChange={setScreen} tabs={MOBILE_TABS} label="Demo screens" />
        </div>
        <div className="dpanes">
          {SCREENS.map((s) => (
            <div key={s.id} className={screen === s.id ? "dpane on" : "dpane"} role="region" aria-label={s.label} inert={screen !== s.id}>
              {body[s.id]}
            </div>
          ))}
        </div>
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
          <span className="dbar-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="dbar-title">OpenDiag</span>
          <Badge tone="accent">Simulated</Badge>
          <span className="dbar-gap" />
          <Button size="sm" variant="tertiary" icon="refresh" onClick={() => setRun((r) => r + 1)}>
            Replay
          </Button>
        </div>
        <div className="dbody">
          <div className={s.ready ? "dlayer connect" : "dlayer connect on"} inert={s.ready}>
            <Connect s={s} />
          </div>
          <div className={s.ready ? "dlayer app on" : "dlayer app"} inert={!s.ready}>
            <AppFrame key={run} />
          </div>
        </div>
      </div>
    </figure>
  );
}
