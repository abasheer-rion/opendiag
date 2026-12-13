// Live gauges the person picks, with stale labels, a chart of recent readings and a recording that can be saved as CSV.
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Checkbox, Dialog, Grid, LineChart, Meter, Panel, RANGES, SearchInput, Select, Sparkline, Tabs, Value, toast } from "@opendiag/ui";
import type { Pt, RangeKey } from "@opendiag/ui";
import { BATTERY_WORD, GAUGES, MAX_ROWS, batteryHealth, Recording, freshness, pickGauges } from "./data/core.ts";
import type { Gauge, Sensor } from "./data/core.ts";
import { plainError } from "./data/errors.ts";
import { fileHref } from "./data/report.ts";
import type { DiagSource } from "./data/source.ts";
import { Note, Page } from "./bits.tsx";

const POLL_MS = 500;
const BATCH = 8;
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
  /** "record": the picker was opened to start a datalog. */
  const [choosing, setChoosing] = useState<"gauges" | "record">();
  const [query, setQuery] = useState("");
  const [sensors, setSensors] = useState<Sensor[]>();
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

  // The car is asked once which sensors it has.
  useEffect(() => {
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    // Ignition off, or a slow module: keep asking.
    const ask = () =>
      void s.sensors().then(
        (list) => live && setSensors(list),
        (e) => {
          if (!live) return;
          setErr(plainError(e));
          again = setTimeout(ask, 3000);
        },
      );
    ask();
    return () => {
      live = false;
      clearTimeout(again);
    };
  }, [s]);

  const has = new Set(sensors?.map((x) => x.pid));
  /** What is picked and this car has. */
  const chosen = pids.filter((p) => has.has(p));
  const asking = chosen.join(",");

  useEffect(() => {
    if (!asking) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const got = new Map<number, number>();
      try {
        // A few at a time, so the first ones show while a long list is still being read.
        for (let i = 0; i < chosen.length && live; i += BATCH) {
          const part = await s.live(chosen.slice(i, i + BATCH));
          for (const r of part) got.set(r.pid, r.number);
          const seen = Date.now();
          if (live && chosen.length > BATCH) setReadings((old) => new Map([...old, ...part.map((r) => [r.pid, { value: r.number, at: seen }] as const)]));
        }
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
        // A long list keeps the time each value actually arrived.
        if (chosen.length <= BATCH) for (const [pid, value] of got) next.set(pid, { value, at });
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
  }, [s, asking, recording]);

  const choose = (next: number[]) => {
    setPids(next);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
    } catch {
      // The choice then lasts until the screen is closed.
    }
  };
  const toggle = (pid: number) => choose(pids.includes(pid) ? pids.filter((p) => p !== pid) : [...pids, pid]);

  const start = () => {
    recorder.recording = new Recording(pickGauges(chosen));
    setChoosing(undefined);
    setRecording(true);
    toast("Recording started");
  };
  const stop = () => {
    setRecording(false);
    toast("Recording stopped");
  };

  const shown = pickGauges(chosen);
  const found = (sensors ?? []).filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()));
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
          <Button size="sm" icon="gauge" disabled={recording} onClick={() => setChoosing("gauges")}>Sensors</Button>
          <Button size="sm" variant={recording ? "secondary" : "primary"} icon={recording ? "stop" : "record"} onClick={recording ? stop : () => setChoosing("record")}>{recording ? "Stop" : "Start datalog"}</Button>
        </>
      }
    >
      <Dialog
        open={choosing !== undefined}
        onClose={() => setChoosing(undefined)}
        title={sensors ? `Sensors on this car · ${sensors.length}` : "Sensors on this car"}
        width={640}
        footer={
          <>
            <span className="app-pick-count">{chosen.length} picked</span>
            {choosing === "record" ? (
              <Button variant="primary" icon="record" disabled={chosen.length === 0} onClick={start}>Start datalog</Button>
            ) : (
              <Button variant="primary" onClick={() => setChoosing(undefined)}>Done</Button>
            )}
          </>
        }
      >
        {!sensors && <p>{err ?? "Asking the car…"}</p>}
        {sensors && (
          <>
            <div className="app-pick-tools">
              <SearchInput value={query} onChange={setQuery} placeholder="Search sensors" />
              <Button size="sm" onClick={() => choose([...new Set([...pids, ...found.map((x) => x.pid)])])}>All</Button>
              <Button size="sm" variant="tertiary" onClick={() => choose(pids.filter((p) => !found.some((x) => x.pid === p)))}>None</Button>
            </div>
            <table className="app-pick">
              <thead><tr><th scope="col">Sensor</th><th scope="col">Unit</th></tr></thead>
              <tbody>
                {found.map((x) => (
                  <tr key={x.pid}>
                    <td><Checkbox checked={pids.includes(x.pid)} onChange={() => toggle(x.pid)} label={x.name} /></td>
                    <td>{x.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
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
          <GaugeCard key={g.pid} g={g} rpm={readings.get(0x0c)} r={readings.get(g.pid)} pts={history.get(g.pid) ?? []} now={now} asked={asked} index={shown.findIndex((x) => x.pid === g.pid) % GAUGES.length} />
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

function GaugeCard({ g, r, pts, now, asked, index, rpm }: { rpm: Reading | undefined; g: Gauge; r: Reading | undefined; pts: Pt[]; now: number; asked: boolean; index: number }) {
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
  // Voltage is coloured only when engine speed says whether the engine is running.
  const volts = g.pid === 0x42 && r && !old;
  const running = rpm !== undefined && freshness(rpm.at, now) === "live" ? rpm.value > 400 : undefined;
  const health = volts && running !== undefined ? batteryHealth(r.value, running) : undefined;
  const word = health ? `${BATTERY_WORD[health]} (${running ? "engine running" : "engine off; anything switched on lowers it"})` : volts ? "Pick engine speed too, to rate the battery" : undefined;
  return (
    <section className={`ui-panel app-gauge${old ? " old" : ""}`} aria-label={g.name}>
      <div className="app-gauge-top">
        <span className="ui-stat-label">{g.name}</span>
        <Sparkline values={pts.slice(-60)} width={72} height={24} index={index} />
      </div>
      <div className={`app-gauge-num ui-stat-value ${health ?? ""}`.trim()}>
        {r ? <Value value={r.value} unit={g.unit} digits={g.decimals} /> : asked ? "-" : "..."}
      </div>
      <Meter value={part} label={`${g.name}: ${r ? r.value.toFixed(g.decimals) : "no value"} ${g.unit}`.trim()} />
      <div className="app-gauge-note">{note ?? word ?? "\u00a0"}</div>
    </section>
  );
}
