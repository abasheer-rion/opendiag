// Live gauges the person picks, with stale labels, a chart of recent readings and a recording that can be saved as CSV.
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Checkbox, Dialog, Grid, LineChart, Meter, Panel, RANGES, Select, Sparkline, Tabs, Value, toast } from "@opendiag/ui";
import type { Pt, RangeKey } from "@opendiag/ui";
import { GAUGES, MAX_ROWS, Recording, freshness, pickGauges } from "./data/core.ts";
import type { Gauge } from "./data/core.ts";
import { plainError } from "./data/errors.ts";
import { fileHref } from "./data/report.ts";
import type { DiagSource } from "./data/source.ts";
import { Note, Page } from "./bits.tsx";

const POLL_MS = 500;
const STORE_KEY = "opendiag.gauges";
/** Readings kept per gauge for the chart: about five minutes. */
const KEEP = 600;

/** Kept while the person moves between screens, so a recording is not lost by looking elsewhere. */
export interface Recorder {
  recording?: Recording | undefined;
}

function savedPids(): number[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null");
    const picked = Array.isArray(v) ? pickGauges(v) : [];
    if (picked.length) return picked.map((g) => g.pid);
  } catch {
    // Storage off or damaged: show everything.
  }
  return GAUGES.map((g) => g.pid);
}

interface Reading {
  value: number;
  at: number;
}

export function Live({ s, recorder, back }: { s: DiagSource; recorder: Recorder; back: (() => void) | undefined }) {
  const [pids, setPids] = useState(savedPids);
  const [choosing, setChoosing] = useState(false);
  const [readings, setReadings] = useState<ReadonlyMap<number, Reading>>(new Map());
  const [history, setHistory] = useState<ReadonlyMap<number, Pt[]>>(new Map());
  const [asked, setAsked] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [err, setErr] = useState<string>();
  const [recording, setRecording] = useState(false);
  const [chartPid, setChartPid] = useState<number>();
  const [range, setRange] = useState<RangeKey>("1m");
  const t0 = useRef(Date.now());
  const rec = recorder.recording;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const got = new Map<number, number>();
      try {
        for (const r of await s.live(pids)) got.set(r.pid, r.number);
        if (live) setErr(undefined);
      } catch (e) {
        if (live) setErr(plainError(e));
      }
      if (!live) return;
      const at = Date.now();
      if (recording) {
        recorder.recording?.add(at, got);
        if (recorder.recording?.full) setRecording(false);
      }
      setReadings((old) => {
        const next = new Map(old);
        for (const [pid, value] of got) next.set(pid, { value, at });
        return next;
      });
      setHistory((old) => {
        const next = new Map(old);
        for (const [pid, value] of got) next.set(pid, [...(old.get(pid) ?? []), [(at - t0.current) / 1000, value] as const].slice(-KEEP));
        return next;
      });
      setAsked(true);
      setNow(at);
      timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [s, pids, recording]);

  const toggle = (pid: number) => {
    const next = pids.includes(pid) ? pids.filter((p) => p !== pid) : [...pids, pid];
    if (!next.length) return;
    setPids(next);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
    } catch {
      // The choice then lasts until the screen is closed.
    }
  };

  const start = () => {
    recorder.recording = new Recording(pickGauges(pids));
    setChoosing(false);
    setRecording(true);
    toast("Recording started");
  };
  const stop = () => {
    setRecording(false);
    toast("Recording stopped");
  };

  const shown = pickGauges(pids);
  const chartGauge = shown.find((g) => g.pid === chartPid) ?? shown[0];
  const chartPts = chartGauge ? (history.get(chartGauge.pid) ?? []) : [];

  return (
    <Page
      title="Live"
      back={back}
      info={
        <>
          <p>Read about twice a second. Dimmed after 2 seconds without a reading, stopped after 10.</p>
          <p>Record keeps up to {MAX_ROWS} readings. Leaving this screen stops it.</p>
        </>
      }
      actions={
        <>
          <Button size="sm" icon="gauge" disabled={recording} onClick={() => setChoosing(true)}>Gauges</Button>
          <Button size="sm" variant={recording ? "secondary" : "primary"} icon={recording ? "stop" : "record"} onClick={recording ? stop : start}>{recording ? "Stop" : "Record"}</Button>
        </>
      }
    >
      <Dialog open={choosing} onClose={() => setChoosing(false)} title="Gauges" width={420}>
        <div className="app-gauge-pick">
          {GAUGES.map((g) => (
            <Checkbox key={g.pid} checked={pids.includes(g.pid)} onChange={() => toggle(g.pid)} label={g.name} />
          ))}
        </div>
      </Dialog>
      {err && <Note tone="bad">Could not read: {err}</Note>}
      {rec && rec.rows > 0 && (
        <div className="app-rec" role="status">
          <Badge tone={recording ? "alert" : "neutral"} icon={recording ? "record" : "check"}>{recording ? "Recording" : "Recorded"}</Badge>
          <span>{rec.rows} readings</span>
          {!recording && (
            <Button size="sm" icon="download" download={`opendiag-live-${new Date(rec.startedAt ?? 0).toISOString().slice(0, 10)}.csv`} href={fileHref("text/csv", rec.toCsv())}>Save CSV</Button>
          )}
        </div>
      )}
      <Grid cols={3}>
        {shown.map((g) => (
          <GaugeCard key={g.pid} g={g} r={readings.get(g.pid)} pts={history.get(g.pid) ?? []} now={now} asked={asked} index={GAUGES.findIndex((x) => x.pid === g.pid)} />
        ))}
      </Grid>
      {chartGauge && (
        <Panel
          title="Recent readings"
          actions={
            <div className="app-chart-ctl">
              <Select<string> label="Gauge" value={String(chartGauge.pid)} onChange={(v) => setChartPid(Number(v))} options={shown.map((g) => [String(g.pid), g.name] as const)} />
              <Tabs<RangeKey> label="Time range" value={range} onChange={setRange} tabs={RANGES.map((r) => r[0])} />
            </div>
          }
        >
          <LineChart
            label={`${chartGauge.name}, recent readings`}
            series={[{ name: `${chartGauge.name} (${chartGauge.unit})`, points: chartPts }]}
            range={range}
            format={(v) => v.toFixed(chartGauge.decimals)}
            height={220}
          />
        </Panel>
      )}
    </Page>
  );
}

function GaugeCard({ g, r, pts, now, asked, index }: { g: Gauge; r: Reading | undefined; pts: Pt[]; now: number; asked: boolean; index: number }) {
  const state = r ? freshness(r.at, now) : undefined;
  const part = r ? Math.min(1, Math.max(0, (r.value - g.min) / (g.max - g.min))) : 0;
  const note = !r
    ? asked ? "No answer" : undefined
    : state === "stale"
      ? `No data for ${Math.floor((now - r.at) / 1000)} s`
      : state === "stopped"
        ? `Stopped. Last value at ${new Date(r.at).toLocaleTimeString()}`
        : undefined;
  const old = state !== undefined && state !== "live";
  return (
    <section className={`ui-panel app-gauge${old ? " old" : ""}`} aria-label={g.name}>
      <div className="app-gauge-top">
        <span className="ui-stat-label">{g.name}</span>
        <Sparkline values={pts.slice(-60)} width={72} height={24} index={index} />
      </div>
      <div className="app-gauge-num ui-stat-value">
        {r ? <Value value={r.value} unit={g.unit} digits={g.decimals} /> : asked ? "-" : "..."}
      </div>
      <Meter value={part} label={`${g.name}: ${r ? r.value.toFixed(g.decimals) : "no value"} ${g.unit}`.trim()} />
      <div className="app-gauge-note">{note ?? "\u00a0"}</div>
    </section>
  );
}
