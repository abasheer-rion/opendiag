import { useEffect, useMemo, useState, type PointerEvent } from "react";
import { Button, Checkbox, DataTable, Dialog, Panel, SearchInput, Segmented, Select, type Column } from "@opendiag/ui";
import { download } from "../../lib/download.ts";
import { usePrefs } from "../settings/prefs.ts";
import { unitName } from "../settings/units.ts";
import {
  addLog, addSample, CHANNEL_GROUPS, dialPath, dialScale, dialShare, indexAt, linePath, LOGS_KEY, orderIds, PLOT_H, PLOT_W, place, range, readLogs, readSelection, SELECTION_KEY, shownValue, signal, SIGNALS, takeSample, toCsv,
  type Sample, type SavedLog,
} from "./logs.ts";

const SPEEDS = [["1", "1x"], ["2", "2x"], ["4", "4x"]] as const;

// Kept while the page is open, so a look at another tab does not lose a recording.
const kept: { samples: Sample[]; startedAt: number; ids: string[] } = { samples: [], startedAt: 0, ids: [] };

const stored = (): SavedLog[] => {
  try { return readLogs(localStorage.getItem(LOGS_KEY)); } catch { return []; }
};
const storedSelection = (): string[] => {
  try { return readSelection(localStorage.getItem(SELECTION_KEY)); } catch { return readSelection(null); }
};

const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function Logs() {
  const { units } = usePrefs();
  const [logs, setLogs] = useState(stored);
  const [open, setOpen] = useState(0);
  const [samples, setSamples] = useState(kept.samples);
  const [running, setRunning] = useState(kept.samples.length > 0);
  const [picked, setPicked] = useState(storedSelection);
  const [asking, setAsking] = useState(false);
  const [opened, setOpened] = useState(0);
  kept.samples = running ? samples : [];
  // What is being recorded stays what was chosen at the start.
  const ids = running ? kept.ids : picked;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setSamples((s) => addSample(s, takeSample(kept.ids, kept.startedAt, Date.now()))), 500);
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
    kept.ids = picked;
    setSamples([takeSample(picked, kept.startedAt, kept.startedAt)]);
    setRunning(true);
  };
  const stop = () => {
    keep(addLog(logs, { at: kept.startedAt, samples }));
    setSamples([]);
    setRunning(false);
  };
  const choose = (next: string[]) => {
    setPicked(next);
    setAsking(false);
    try { localStorage.setItem(SELECTION_KEY, JSON.stringify(next)); } catch { /* kept in memory */ }
  };
  const log = logs[open] ?? logs[0];

  return (
    <div className="coder-logs">
      <div className="coder-log-top">
        {running
          ? <Button variant="primary" icon="stop" onClick={stop}>Stop datalog · <span className="coder-clock">{clock(samples.at(-1)!.seconds)}</span></Button>
          : <Button variant="primary" icon="record" onClick={start}>Start datalog</Button>}
        <Button icon="sliders" aria-label={`Choose sensors, ${ids.length} chosen`} disabled={running} title={running ? "Locked while recording" : undefined} onClick={() => { setOpened(opened + 1); setAsking(true); }}><span className="coder-pick-word">Choose sensors</span><span className="coder-pick-n">{ids.length}</span></Button>
      </div>
      {!running && log && (
        <div className="coder-log-bar">
          <Select label="Saved logs" value={String(log.at)} onChange={(v) => setOpen(logs.findIndex((l) => String(l.at) === v))} options={logs.map((l) => [String(l.at), `${when(l.at)} · ${clock(l.samples.at(-1)!.seconds)}`] as const)} />
          <span className="spacer" />
          <Button icon="download" onClick={() => download("simulated-log.csv", toCsv(log.samples, units), "text/csv")}>CSV</Button>
          <Button variant="tertiary" icon="trash" onClick={() => keep(logs.filter((l) => l !== log))}>Delete</Button>
        </div>
      )}
      {running && <Review key="live" samples={samples} ids={ids} live />}
      {!running && log && <Review key={log.at} samples={log.samples} ids={ids} />}
      {!running && !log && <Idle ids={ids} />}
      <SensorPicker key={opened} open={asking} initial={picked} onClose={() => setAsking(false)} onApply={choose} />
    </div>
  );
}

/** Nothing recorded yet: a quiet frame where the graph will be, and empty dials below it. */
function Idle({ ids }: { ids: readonly string[] }) {
  return (
    <>
      <div className="coder-empty"><p>Press Start datalog</p><span className="ui-label">Readings are simulated.</span></div>
      <Gauges samples={[]} ids={ids} at={-1} />
    </>
  );
}

/** The graph, then the dashboard under it. A saved log has a cursor; a live one follows the newest reading. */
function Review({ samples, ids, live = false }: { samples: readonly Sample[]; ids: readonly string[]; live?: boolean }) {
  const [cursor, setCursor] = useState(samples.length - 1);
  const at = live ? samples.length - 1 : cursor;
  const present = useMemo(() => orderIds(ids.filter((id) => samples.some((s) => id in s.values))), [ids, samples]);
  if (!present.length) return <Panel>This log has none of the chosen sensors. Choose others, or pick a different log.</Panel>;
  return (
    <>
      <Graph samples={samples} ids={present} at={at} onAt={live ? undefined : setCursor} />
      <Gauges samples={samples} ids={present} at={at} />
    </>
  );
}

function SensorPicker({ open, initial, onClose, onApply }: { open: boolean; initial: readonly string[]; onClose: () => void; onApply: (ids: string[]) => void }) {
  const { units } = usePrefs();
  const [draft, setDraft] = useState(initial);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const flip = (id: string) => setDraft((d) => (d.includes(id) ? d.filter((v) => v !== id) : [...d, id]));
  const groups = CHANNEL_GROUPS.map((g) => ({ name: g.name, ids: g.ids.filter((id) => signal(id).name.toLowerCase().includes(q)) })).filter((g) => g.ids.length);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Choose sensors"
      width={520}
      footer={
        <>
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-md" onClick={onClose}>Cancel</button>
          <Button variant="primary" disabled={!draft.length} onClick={() => onApply(orderIds(draft))}>Apply</Button>
        </>
      }
    >
      <div className="coder-pick">
        <SearchInput value={query} onChange={setQuery} placeholder="Search sensors" />
        <div className="coder-pick-bar">
          <span className="ui-label" aria-live="polite">{draft.length ? `${draft.length} of ${SIGNALS.length} chosen` : "Choose at least one"}</span>
          <Button variant="tertiary" onClick={() => setDraft(SIGNALS.map((s) => s.id))}>Select all</Button>
          <Button variant="tertiary" onClick={() => setDraft([])}>Clear</Button>
        </div>
        <div className="coder-pick-list">
          {groups.map((g) => (
            <fieldset key={g.name}>
              <legend>{g.name}</legend>
              {g.ids.map((id) => <Checkbox key={id} checked={draft.includes(id)} onChange={() => flip(id)} label={<>{signal(id).name} <span className="ui-label">{unitName(signal(id).unit, units)}</span></>} />)}
            </fieldset>
          ))}
          {!groups.length && <p className="ui-label">No sensor matches.</p>}
        </div>
      </div>
    </Dialog>
  );
}

/** One dial per chosen sensor: now in the middle, the lowest and highest seen underneath. */
function Gauges({ samples, ids, at }: { samples: readonly Sample[]; ids: readonly string[]; at: number }) {
  const { units } = usePrefs();
  const now = samples[at];
  return (
    <section className="coder-gauges" aria-label="Dashboard">
      {ids.map((id) => {
        const s = signal(id);
        const span = range(samples, id);
        const v = now?.values[id];
        const unit = unitName(s.unit, units);
        const shown = (n: number | undefined) => (n === undefined ? "–" : String(shownValue(id, n, units)));
        return (
          <div key={id} className="coder-gauge" role="group" aria-label={`${s.name}: ${shown(v)} ${unit}`}>
            <span className="coder-gauge-name">{s.name}</span>
            <div className="coder-dial">
              <svg viewBox="0 0 100 80" aria-hidden="true">
                <path className="track" d={dialPath(1)} />
                <path className="fill" d={dialPath(dialShare(v, dialScale(id, samples)))} />
              </svg>
              <b>{shown(v)}</b>
              <i>{unit}</i>
            </div>
            <small><span>min {shown(span?.[0])}</span><span>max {shown(span?.[1])}</span></small>
          </div>
        );
      })}
    </section>
  );
}

/** The plots of the chosen sensors. With `onAt` there is a cursor and playback; without it the plots follow a live recording. */
function Graph({ samples, ids, at, onAt }: { samples: readonly Sample[]; ids: readonly string[]; at: number; onAt?: (i: number) => void }) {
  const { units } = usePrefs();
  const end = samples.length - 1;
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<"1" | "2" | "4">("1");
  const [view, setView] = useState<"chart" | "all" | "table">("chart");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => onAt?.(Math.min(end, at + 1)), 500 / Number(speed));
    return () => window.clearInterval(timer);
  }, [playing, speed, end, at, onAt]);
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
    onAt?.(indexAt(samples, first + share * (samples[end]!.seconds - first)));
  };
  const toggle = (id: string) => setHidden((h) => new Set(h.has(id) ? [...h].filter((v) => v !== id) : [...h, id]));
  // Grouped draws a plot per group; overlaid draws every channel in one.
  const groups = view === "all" ? [{ name: "All channels", ids }] : CHANNEL_GROUPS.map((g) => ({ name: g.name, ids: g.ids.filter((id) => ids.includes(id)) })).filter((g) => g.ids.length);
  const listed = (id: string) => view !== "all" || signal(id).name.toLowerCase().includes(query.trim().toLowerCase());
  const columns: Column<Sample>[] = [
    { key: "t", header: "Seconds", sort: (r) => r.seconds, render: (r) => r.seconds.toFixed(1) },
    ...ids.filter((id) => !hidden.has(id)).map(signal).map((s) => ({ key: s.id, header: `${s.name} (${unitName(s.unit, units)})`, align: "right" as const, render: (r: Sample) => shownValue(s.id, r.values[s.id], units) })),
  ];

  return (
    <>
      <div className="coder-log-bar">
        <Segmented size="sm" label="View" value={view} onChange={setView} options={onAt ? [["chart", "Grouped"], ["all", "Overlaid"], ["table", "Table"]] : [["chart", "Grouped"], ["all", "Overlaid"]]} />
        <Button size="sm" variant="tertiary" icon="eye" onClick={() => setHidden(new Set())}>Show all</Button>
        <Button size="sm" variant="tertiary" icon="eyeOff" onClick={() => setHidden(new Set(ids))}>Hide all</Button>
        <span className="ui-label">{onAt ? "" : "Live · "}{samples.length} readings · simulated</span>
      </div>
      {view === "table" && <DataTable rows={samples as Sample[]} columns={columns} rowKey={(r) => String(r.at)} caption="Recorded readings" dense />}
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
            <path d={linePath(samples, ids[0]!)} />
            <line x1={x} x2={x} y1="0" y2={PLOT_H} />
          </svg>
          {onAt && (
            <div className="coder-transport">
              <Button size="sm" icon={playing ? "stop" : "play"} onClick={() => { if (!playing && at === end) onAt!(0); setPlaying(!playing); }}>{playing ? "Pause" : "Play"}</Button>
              <Segmented size="sm" label="Speed" value={speed} onChange={setSpeed} options={SPEEDS} />
              <Button size="sm" variant="tertiary" icon="chevronLeft" aria-label="Back one reading" disabled={at === 0} onClick={() => onAt!(at - 1)} />
              <Button size="sm" variant="tertiary" icon="chevronRight" aria-label="Forward one reading" disabled={at === end} onClick={() => onAt!(at + 1)} />
              <input type="range" aria-label="Time" min={0} max={end} value={at} onChange={(e) => { setPlaying(false); onAt!(Number(e.target.value)); }} />
              <output>{clock(now.seconds)} / {clock(samples[end]!.seconds)}</output>
            </div>
          )}
        </div>
      )}
    </>
  );
}
