import { useEffect, useRef, useState } from "react";
import { Button, DataTable, LineChart, Panel, type Column } from "@opendiag/ui";
import { download } from "./download.ts";
import { addSample, DEFAULT_SIGNALS, SIGNALS, takeSample, toCsv, type Sample } from "./logs.ts";

// Kept while the page is open, so a look at another tab does not lose the recording.
const kept: { picked: string[]; samples: Sample[]; startedAt: number } = { picked: DEFAULT_SIGNALS, samples: [], startedAt: 0 };

export function Logs() {
  const [picked, setPicked] = useState(kept.picked);
  const [samples, setSamples] = useState(kept.samples);
  const [running, setRunning] = useState(false);
  const [big, setBig] = useState<string>();
  const ids = useRef(picked);
  ids.current = picked;
  kept.picked = picked;
  kept.samples = samples;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setSamples((s) => addSample(s, takeSample(ids.current, kept.startedAt, Date.now())));
    }, 500);
    return () => window.clearInterval(timer);
  }, [running]);

  const start = () => {
    if (samples.length === 0) kept.startedAt = Date.now();
    setRunning(true);
  };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : SIGNALS.map((s) => s.id).filter((x) => x === id || p.includes(x))));
  const shown = SIGNALS.filter((s) => picked.includes(s.id));
  const columns: Column<Sample>[] = [
    { key: "t", header: "Seconds", sort: (r) => r.seconds, render: (r) => r.seconds.toFixed(1) },
    ...shown.map((s) => ({ key: s.id, header: `${s.name} (${s.unit})`, align: "right" as const, render: (r: Sample) => r.values[s.id] ?? "" })),
  ];

  return (
    <div className="coder-logs">
      <div className="coder-log-bar">
        <Button variant="primary" icon={running ? "stop" : "record"} disabled={!running && picked.length === 0} onClick={running ? () => setRunning(false) : start}>{running ? "Stop" : "Record"}</Button>
        <Button icon="download" disabled={samples.length === 0} onClick={() => download("simulated-log.csv", toCsv(samples), "text/csv")}>CSV</Button>
        <Button variant="tertiary" icon="trash" disabled={samples.length === 0 || running} onClick={() => setSamples([])}>Clear</Button>
        <span className="ui-label">{samples.length} readings · simulated</span>
      </div>
      <fieldset className="coder-chips">
        <legend className="coder-sr">Sensors</legend>
        {SIGNALS.map((s) => (
          <button type="button" key={s.id} aria-pressed={picked.includes(s.id)} onClick={() => toggle(s.id)}>{s.name}</button>
        ))}
        <Button size="sm" variant="tertiary" onClick={() => setPicked(picked.length === SIGNALS.length ? [] : SIGNALS.map((s) => s.id))}>{picked.length === SIGNALS.length ? "None" : "All"}</Button>
      </fieldset>
      {samples.length === 0 && <Panel>{picked.length ? "Press Record to start." : "Pick at least one sensor."}</Panel>}
      {samples.length > 0 && (
        <>
          <div className="coder-charts">
            {shown.map((s) => {
              const points = samples.filter((x) => s.id in x.values).map((x) => [x.seconds, x.values[s.id]!] as const);
              const last = points.at(-1);
              return (
                <section key={s.id} className={big === s.id ? "big" : ""} onDoubleClick={() => setBig(big === s.id ? undefined : s.id)}>
                  <header>
                    <h2>{s.name}</h2>
                    <b>{last ? `${last[1]} ${s.unit}` : ""}</b>
                    <Button size="sm" variant="tertiary" onClick={() => setBig(big === s.id ? undefined : s.id)}>{big === s.id ? "Smaller" : "Bigger"}</Button>
                  </header>
                  <LineChart label={`${s.name} over time`} height={big === s.id ? 320 : 150} series={[{ name: s.name, points }]} format={(v) => `${Math.round(v * 10) / 10}`} formatX={(t) => `${Math.round(t)} s`} />
                </section>
              );
            })}
          </div>
          {running ? <p className="ui-label">Stop to see the table.</p> : <DataTable rows={samples} columns={columns} rowKey={(r) => String(r.at)} caption="Recorded readings" dense />}
        </>
      )}
    </div>
  );
}
