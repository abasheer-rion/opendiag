import { useState } from "react";
import { Bubble, Button, Panel, Vx, toast } from "@opendiag/ui";
import { modules } from "virtual:opendiag-data";
import { ConnectCar } from "../connect/ConnectCar.tsx";
import type { CarSource } from "./car-ui.ts";
import type { ScanOptions, ScanStage } from "../car/index.ts";
import { download } from "../../lib/download.ts";
import { codeTotal, OUTCOME, scanDate } from "./results.ts";
import { ScanResults, SimulatedBadge } from "./ScanResults.tsx";
import { useCarState } from "./useCarState.ts";
import "./car.css";

const STAGES: Record<ScanStage, string> = {
  vin: "Reading the VIN",
  odometer: "Reading the odometer",
  codes: "Reading engine codes",
  freeze: "Reading the freeze frame",
  readiness: "Reading readiness checks",
  calibration: "Reading calibration numbers",
  modules: "Looking for other computers",
};

/** Names are BMW E, F and G entries: none for MINI, i or U cars. `code` is the chassis of the picked car. */
function names(code: string | undefined): Pick<ScanOptions, "rows" | "family"> {
  if (code && /^[IUR]|^F(5[4-7]|60)/.test(code)) return {};
  const family = (["E", "F", "G"] as const).find((f) => code?.startsWith(f));
  return { rows: modules as unknown as NonNullable<ScanOptions["rows"]>, ...(family ? { family } : {}) };
}

export function ScanPage({ source, code, open }: { source: CarSource; code: string | undefined; open: string | undefined }) {
  const state = useCarState(source);
  const [result, setResult] = useState("");
  const { scanning, scans } = state;
  const shown = open ? scans.find((r) => r.id === open) : scans[0];
  const connected = state.link.status === "connected";

  const remove = (id: string) => {
    const gone = scans.find((r) => r.id === id)!;
    source.remove(id);
    // The open scan is gone: show the latest rather than "not saved".
    if (id === open) window.location.replace("#scan");
    toast("Scan deleted", { ms: 10_000, action: { label: "Undo", run: () => source.restore(gone) } });
  };

  const start = () => {
    window.location.hash = "scan";
    setResult("");
    void source.scan(names(code)).then((r) => setResult(r ? `Scan: ${OUTCOME[r.outcome]}.` : ""));
  };
  const said = scanning ? `${scanning.stage === "vin" ? "Scan started. " : ""}${STAGES[scanning.stage]}` : [result, state.notice].filter(Boolean).join(" ");

  return (
    <div className="coder-stack">
      {/* Always here, so that what is written into it is read out. */}
      <p className="coder-sr" role="status">{said}</p>
      <ConnectCar source={source} state={state} />
      {connected && (
        <div className="coder-log-bar">
          {scanning
            ? <Button className="coder-fixed" variant="primary" icon="stop" onClick={source.stopScan}>Stop scan</Button>
            : <Button className="coder-fixed" variant="primary" icon="play" onClick={start}>Scan whole car</Button>}
          <span className="ui-label">A full scan can take a few minutes.</span>
          <span className="coder-status-line" role="alert">{state.problem}</span>
        </div>
      )}
      {scanning && (
        <Panel icon="module" title="Scanning" actions={source.simulated ? <SimulatedBadge /> : undefined}>
          <p>{STAGES[scanning.stage]}</p>
          <Vx className="coder-progress" role="progressbar" aria-label="Addresses tried" aria-valuemin={0} aria-valuemax={scanning.total || 1} aria-valuenow={scanning.done} vars={{ "--ui-w": Math.min(1, scanning.done / (scanning.total || 1)) }}><i /></Vx>
          <p className="coder-progress-count">{scanning.done} of {scanning.total} addresses tried · {scanning.found} computers found</p>
          <p className="coder-progress-module">{scanning.module ? `Reading ${scanning.module}` : " "}</p>
          <ul className="coder-found">{scanning.labels.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </Panel>
      )}
      {!scanning && shown && state.unsaved === shown.id && (
        <Panel>
          This browser did not save this scan. Download it before closing the tab.{" "}
          <Button size="sm" onClick={() => download("scan.json", JSON.stringify(shown, null, 2), "application/json")}>Download</Button>
        </Panel>
      )}
      {!scanning && shown && <ScanResults key={shown.id} record={shown} />}
      {!scanning && !shown && <Panel>{open ? <>That scan is not saved in this browser. <a href="#scan">See the latest</a></> : "No saved scans yet."}</Panel>}
      {scans.length > 0 && (
        <section className="coder-stack" aria-label="Saved scans">
          <h2 className="coder-scan-title">Saved scans</h2>
          {state.notice && <p className="ui-label">{state.notice}</p>}
          <div className="coder-list">
            {scans.map((r) => (
              <div className="coder-row" key={r.id}>
                <div className="coder-name">
                  <Bubble icon="clock" size="sm" />
                  <div className="coder-saved">
                    <h3>{scanDate(r)}{r.simulated ? " · simulated" : ""}</h3>
                    <span className="ui-label">{r.vin ?? "No VIN"} · {codeTotal(r)} · {OUTCOME[r.outcome]}</span>
                  </div>
                </div>
                <Button size="sm" aria-pressed={r.id === shown?.id} onClick={() => { window.location.hash = `scan/${r.id}`; }}>Open</Button>
                <Button size="sm" variant="tertiary" icon="trash" disabled={!!scanning} onClick={() => remove(r.id)}>Delete</Button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
