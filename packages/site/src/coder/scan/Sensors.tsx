import { useEffect, useState } from "react";
import { Button, Checkbox, Panel, SearchInput, toast } from "@opendiag/ui";
import { ConnectCar } from "../connect/ConnectCar.tsx";
import type { CarSource } from "./car-ui.ts";
import { download } from "../../lib/download.ts";
import { usePrefs } from "../settings/prefs.ts";
import { liveCsv, readSelection, SENSORS_KEY, rawHex } from "./results.ts";
import { SimulatedBadge } from "./ScanResults.tsx";
import { convert } from "../settings/units.ts";
import { useCarState } from "./useCarState.ts";
import "./car.css";

const storedSelection = (): number[] => {
  try { return readSelection(localStorage.getItem(SENSORS_KEY)); } catch { return []; }
};

export function Sensors({ source }: { source: CarSource }) {
  const state = useCarState(source);
  const { units } = usePrefs();
  const [picked, setPicked] = useState(storedSelection);
  const [query, setQuery] = useState("");
  const connected = state.link.status === "connected";
  const { sensors, live } = state;
  const running = live?.running === true;
  const scanning = !!state.scanning;

  // While a scan has the car, asking waits for it.
  useEffect(() => {
    if (connected && !sensors) void source.loadSensors();
  }, [connected, sensors, source]);

  const pick = (next: number[]) => {
    setPicked(next);
    try { localStorage.setItem(SENSORS_KEY, JSON.stringify(next)); } catch { /* kept until the page closes */ }
  };
  const chosen = sensors?.filter((s) => picked.includes(s.pid)) ?? [];
  const listed = sensors?.filter((s) => s.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const show = (v: number | null, unit: string, samples: number) => (v === null ? (samples ? "no reply" : "—") : convert(v, unit, units).value.toFixed(decimals(unit)));

  const clear = () => {
    const undo = source.clearRecording();
    toast("Rows cleared", { ms: 10_000, action: { label: "Undo", run: undo } });
  };

  return (
    <div className="coder-stack">
      <ConnectCar source={source} state={state} />
      {connected && !sensors && <Panel>Asking the car which sensors it has…</Panel>}
      {connected && sensors && (
        <Panel title={`Choose sensors (${chosen.length} of ${sensors.length})`}>
          <div className="coder-tools">
            <SearchInput value={query} onChange={setQuery} placeholder="Search sensors" />
            <Button size="sm" variant="tertiary" disabled={running} onClick={() => pick([...new Set([...picked, ...listed.map((s) => s.pid)])])}>Tick all</Button>
            <Button size="sm" variant="tertiary" disabled={running} onClick={() => pick([])}>Untick all</Button>
          </div>
          <div className="coder-picker">
            {listed.map((s) => (
              <fieldset key={s.pid} disabled={running}>
                <Checkbox checked={picked.includes(s.pid)} label={s.name} onChange={(on) => pick(on ? [...picked, s.pid] : picked.filter((p) => p !== s.pid))} />
              </fieldset>
            ))}
            {!listed.length && <p className="ui-label">{sensors.length ? "Nothing matches." : "Not reported."}</p>}
          </div>
          <p className="ui-label coder-hint">{running ? "Stop to change the list." : " "}</p>
        </Panel>
      )}
      {(connected || live) && (
        <div className="coder-log-bar">
          {running
            ? <Button className="coder-fixed" variant="primary" icon="stop" onClick={() => source.stopLive()}>Stop</Button>
            : <Button className="coder-fixed" variant="primary" icon="play" disabled={!connected || !chosen.length || scanning} onClick={() => source.startLive(chosen.map((s) => s.pid))}>Start</Button>}
          <Button icon="refresh" disabled={!live} onClick={() => source.reset()}>Reset low and high</Button>
          <Button className="coder-fixed" icon="record" disabled={!running} onClick={() => source.record(!state.recording)}>{state.recording ? "Stop recording" : "Record"}</Button>
          <Button icon="download" disabled={!state.samples.length} onClick={() => download(`${source.simulated ? "simulated-" : ""}sensors.csv`, liveCsv(state.samples, state.recorded, source.simulated, units), "text/csv")}>CSV</Button>
          <Button variant="tertiary" icon="trash" disabled={!state.samples.length || state.recording} onClick={clear}>Clear rows</Button>
          <span className="coder-count">{state.samples.length} rows</span>
        </div>
      )}
      {(connected || live) && (
        <p className="coder-status-line" role="status">{scanning ? "Scanning. Live values are stopped." : state.paused ? "Stopped for the scan. Press Start to resume." : connected ? state.problem : ""}</p>
      )}
      {live && (
        <Panel title={running ? "Live values" : "Last values"} actions={live.simulated ? <SimulatedBadge /> : undefined}>
          <table className="coder-live">
            <thead><tr><th scope="col">Sensor</th><th scope="col">Now</th><th scope="col">Low</th><th scope="col">High</th></tr></thead>
            <tbody>
              {live.rows.map((r) => (
                <tr key={r.pid}>
                  <th scope="row">{r.name}<small>{convert(0, r.unit, units).unit}</small></th>
                  {r.unit === "raw"
                    ? <td colSpan={3}>{r.current === null ? show(null, r.unit, r.samples) : rawHex(r.current, r.size)}</td>
                    : [r.current, r.low, r.high].map((v, i) => <td key={i}>{show(v, r.unit, r.samples)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  );
}

/** A fixed number of decimals per unit, so digits do not jump as values change. */
const decimals = (unit: string): number => (["rpm", "km/h", "km", "s", "min", "raw", ""].includes(unit) ? 0 : unit === "V" || unit === "λ" ? 2 : 1);
