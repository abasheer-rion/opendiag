import { useEffect, useState, type PointerEvent } from "react";
import { Button, DataTable, Panel, SearchInput, Segmented, Select, type Column } from "@opendiag/ui";
import { download } from "../../lib/download.ts";
import { usePrefs } from "../settings/prefs.ts";
import { unitName } from "../settings/units.ts";
import {
  addLog, addSample, CHANNEL_GROUPS, indexAt, linePath, LOGS_KEY, PLOT_H, PLOT_W, place, range, readLogs, shownValue, signal, SIGNALS, takeSample, toCsv,
  type Sample, type SavedLog,
} from "./logs.ts";

const ALL = SIGNALS.map((s) => s.id);
/** Shown big while recording, in this order. */
const GAUGES = ["pid-0c", "boost", "pid-0b", "pid-10", "pid-0f", "pid-05", "pid-5c", "pid-11", "pid-04", "pid-0e", "pid-06", "pid-07", "pid-0d", "pid-42"];
const SPEEDS = [["1", "1x"], ["2", "2x"], ["4", "4x"]] as const;

// Kept while the page is open, so a look at another tab does not lose a recording.
const kept: { samples: Sample[]; startedAt: number } = { samples: [], startedAt: 0 };

const stored = (): SavedLog[] => {
  try { return readLogs(localStorage.getItem(LOGS_KEY)); } catch { return []; }
};

const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function Logs() {
  const { units } = usePrefs();
  const [logs, setLogs] = useState(stored);
  const [open, setOpen] = useState(0);
  const [samples, setSamples] = useState(kept.samples);
  const [running, setRunning] = useState(kept.samples.length > 0);
  kept.samples = running ? samples : [];

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setSamples((s) => addSample(s, takeSample(ALL, kept.startedAt, Date.now()))), 500);
    return () => window.clearInterval(timer);
  }, [running]);

  const keep = (next: SavedLog[]) => {
    setLogs(next);
    setOpen(0);
    // Storage can be full or switched off. The log then lasts as long as the page.
    try { localStorage.setItem(LOGS_KEY, JSON.stringify(next)); } catch { /* kept in memory */ }
  };
  const start = () => {
    kept.startedAt = Date.now();
    setSamples([takeSample(ALL, kept.startedAt, kept.startedAt)]);
    setRunning(true);
  };
  const stop = () => {
    keep(addLog(logs, { at: kept.startedAt, samples }));
    setSamples([]);
    setRunning(false);
  };

  if (running) return <Live samples={samples} onStop={stop} />;
  const log = logs[open] ?? logs[0];

  return (
    <div className="coder-logs">
      <div className="coder-log-bar">
        <Button variant="primary" icon="record" onClick={start}>Start datalog</Button>
        {log && <Select label="Saved logs" value={String(log.at)} onChange={(v) => setOpen(logs.findIndex((l) => String(l.at) === v))} options={logs.map((l) => [String(l.at), `${when(l.at)} · ${clock(l.samples.at(-1)!.seconds)}`] as const)} />}
        <span className="spacer" />
        {log && <Button icon="download" onClick={() => download("simulated-log.csv", toCsv(log.samples, units), "text/csv")}>CSV</Button>}
        {log && <Button variant="tertiary" icon="trash" onClick={() => keep(logs.filter((l) => l !== log))}>Delete</Button>}
      </div>
      {!log && <Panel>No logs yet. Press Start datalog. Readings are simulated.</Panel>}
      {log && <Viewer key={log.at} log={log} />}
    </div>
  );
}

function Live({ samples, onStop }: { samples: readonly Sample[]; onStop: () => void }) {
  const { units } = usePrefs();
  const last = samples.at(-1)!;
  return (
    <div className="coder-logs">
      <div className="coder-gauges">
        {GAUGES.map((id) => {
          const s = signal(id);
          const [lo, hi] = range(samples, id)!;
          const v = last.values[id]!;
          const share = hi === lo ? 50 : ((v - lo) / (hi - lo)) * 100;
          return (
            <div key={id} className={`coder-gauge${id === "pid-0c" || id === "boost" ? " wide" : ""}`} onDoubleClick={onStop}>
              <span>{s.name} · {unitName(s.unit, units)}</span>
              <b>{shownValue(id, v, units)}</b>
              <svg aria-hidden="true"><rect className="track" width="100%" height="4" /><rect className="fill" width={`${share}%`} height="4" /></svg>
              <small><span>min {shownValue(id, lo, units)}</span><span>max {shownValue(id, hi, units)}</span></small>
            </div>
          );
        })}
      </div>
      <div className="coder-stopbar">
        <Button variant="primary" icon="stop" onClick={onStop}>Stop datalog · {clock(last.seconds)}</Button>
      </div>
    </div>
  );
}

function Viewer({ log }: { log: SavedLog }) {
  const { units } = usePrefs();
  const { samples } = log;
  const end = samples.length - 1;
  const [at, setAt] = useState(end);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<"1" | "2" | "4">("1");
  const [view, setView] = useState<"chart" | "all" | "table">("chart");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setAt((i) => Math.min(end, i + 1)), 500 / Number(speed));
    return () => window.clearInterval(timer);
  }, [playing, speed, end]);
  useEffect(() => { if (at === end) setPlaying(false); }, [at, end]);

  const now = samples[at]!;
  const first = samples[0]!.seconds;
  const x = end ? ((now.seconds - first) / (samples[end]!.seconds - first)) * PLOT_W : 0;
  // A press or a drag anywhere on a plot moves the cursor there.
  const scrub = (e: PointerEvent<SVGSVGElement>) => {
    if (e.type === "pointermove" && e.buttons === 0) return;
    const box = e.currentTarget.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setPlaying(false);
    setAt(indexAt(samples, first + share * (samples[end]!.seconds - first)));
  };
  const toggle = (id: string) => setHidden((h) => new Set(h.has(id) ? [...h].filter((v) => v !== id) : [...h, id]));
  // Grouped draws a plot per group; overlaid draws every channel in one.
  const groups = view === "all" ? [{ name: "All channels", ids: ALL }] : CHANNEL_GROUPS;
  const listed = (id: string) => view !== "all" || signal(id).name.toLowerCase().includes(query.trim().toLowerCase());
  const columns: Column<Sample>[] = [
    { key: "t", header: "Seconds", sort: (r) => r.seconds, render: (r) => r.seconds.toFixed(1) },
    ...SIGNALS.filter((s) => !hidden.has(s.id)).map((s) => ({ key: s.id, header: `${s.name} (${unitName(s.unit, units)})`, align: "right" as const, render: (r: Sample) => shownValue(s.id, r.values[s.id], units) })),
  ];

  return (
    <>
      <div className="coder-log-bar">
        <Segmented size="sm" label="View" value={view} onChange={setView} options={[["chart", "Grouped"], ["all", "Overlaid"], ["table", "Table"]]} />
        <Button size="sm" variant="tertiary" icon="eye" onClick={() => setHidden(new Set())}>Show all</Button>
        <Button size="sm" variant="tertiary" icon="eyeOff" onClick={() => setHidden(new Set(ALL))}>Hide all</Button>
        <span className="ui-label">{samples.length} readings · simulated</span>
      </div>
      {view === "table" && <DataTable rows={samples} columns={columns} rowKey={(r) => String(r.at)} caption="Recorded readings" dense />}
      {view !== "table" && (
        <div className={`coder-viewer${view === "all" ? " all" : ""}`}>
          {groups.map((g) => (
            <section key={g.name}>
              <ul>
                <li><h2>{g.name}</h2></li>
                {view === "all" && <li><SearchInput value={query} onChange={setQuery} placeholder="Search channels" /></li>}
                {g.ids.map((id, i) => listed(id) && (
                  <li key={id}>
                    <button type="button" className={`coder-s${i % 8}`} aria-pressed={!hidden.has(id)} onClick={() => toggle(id)}>
                      <i /><span>{signal(id).name} {unitName(signal(id).unit, units)}</span><b>{shownValue(id, now.values[id], units)}</b>
                    </button>
                  </li>
                ))}
              </ul>
              <svg className="coder-plot" viewBox={`0 0 ${PLOT_W} ${PLOT_H}`} preserveAspectRatio="none" role="img" aria-label={`${g.name} over time`} onPointerDown={scrub} onPointerMove={scrub}>
                <line x1={x} x2={x} y1="0" y2={PLOT_H} />
                {g.ids.map((id, i) => {
                  const span = hidden.has(id) ? undefined : range(samples, id);
                  if (!span) return null;
                  return (
                    <g key={id} className={`coder-s${i % 8}`}>
                      <path d={linePath(samples, id)} />
                      {id in now.values && <path className="dot" d={`M${place(samples, id, at, span).join(" ")}h0`} />}
                    </g>
                  );
                })}
              </svg>
            </section>
          ))}
          <svg className="coder-overview" viewBox={`0 0 ${PLOT_W} ${PLOT_H}`} preserveAspectRatio="none" aria-hidden="true" onPointerDown={scrub} onPointerMove={scrub}>
            <path d={linePath(samples, "pid-11")} />
            <line x1={x} x2={x} y1="0" y2={PLOT_H} />
          </svg>
          <div className="coder-transport">
            <Button size="sm" icon={playing ? "stop" : "play"} onClick={() => { if (!playing && at === end) setAt(0); setPlaying(!playing); }}>{playing ? "Pause" : "Play"}</Button>
            <Segmented size="sm" label="Speed" value={speed} onChange={setSpeed} options={SPEEDS} />
            <Button size="sm" variant="tertiary" icon="chevronLeft" aria-label="Back one reading" disabled={at === 0} onClick={() => setAt(at - 1)} />
            <Button size="sm" variant="tertiary" icon="chevronRight" aria-label="Forward one reading" disabled={at === end} onClick={() => setAt(at + 1)} />
            <input type="range" aria-label="Time" min={0} max={end} value={at} onChange={(e) => { setPlaying(false); setAt(Number(e.target.value)); }} />
            <output>{clock(now.seconds)} / {clock(samples[end]!.seconds)}</output>
          </div>
        </div>
      )}
    </>
  );
}
