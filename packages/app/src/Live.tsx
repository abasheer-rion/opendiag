// Live gauges the person picks, with stale labels and a recording that can be saved as CSV.
import { useEffect, useState } from "react";
import { GAUGES, MAX_ROWS, Recording, freshness, pickGauges } from "./data/core.ts";
import type { Gauge } from "./data/core.ts";
import { plainError } from "./data/errors.ts";
import { fileHref } from "./data/report.ts";
import type { DiagSource } from "./data/source.ts";
import { Header, List } from "./ui.tsx";

const POLL_MS = 500;
const STORE_KEY = "opendiag.gauges";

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
  const [asked, setAsked] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [err, setErr] = useState<string>();
  const [recording, setRecording] = useState(false);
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
  };

  return (
    <>
      <Header
        title="Live"
        onBack={back}
        info={
          <>
            <p>Read about twice a second. Gauges picks what to show, and your pick is remembered on this computer.</p>
            <p>A value with no new reading for 2 seconds is dimmed. After 10 seconds it is marked stopped.</p>
            <p>Record keeps the shown gauges, up to {MAX_ROWS} readings. A reading that did not arrive is left empty in the file.</p>
            <p>Recording stops when you leave this screen. A new recording replaces the last one.</p>
          </>
        }
      />
      <div className="actions">
        <button className="act" aria-expanded={choosing} disabled={recording} onClick={() => setChoosing((c) => !c)}>Gauges</button>
        <button className="act" onClick={recording ? () => setRecording(false) : start}>{recording ? "Stop" : "Record"}</button>
      </div>
      {choosing && (
        <List>
          {GAUGES.map((g) => (
            <label className="row" key={g.pid}>
              <input type="checkbox" checked={pids.includes(g.pid)} onChange={() => toggle(g.pid)} />
              <div className="l">{g.name}</div>
            </label>
          ))}
        </List>
      )}
      {err && <p className="note bad" role="alert">Could not read: {err}</p>}
      {rec && rec.rows > 0 && (
        <p className="rec" role="status">
          {recording ? "Recording" : "Recorded"} {rec.rows} readings
          {!recording && (
            <a className="save" download={`opendiag-live-${new Date(rec.startedAt ?? 0).toISOString().slice(0, 10)}.csv`} href={fileHref("text/csv", rec.toCsv())}>Save CSV</a>
          )}
        </p>
      )}
      <ul className="gauges">
        {pickGauges(pids).map((g) => (
          <GaugeTile key={g.pid} g={g} r={readings.get(g.pid)} now={now} asked={asked} />
        ))}
      </ul>
    </>
  );
}

function GaugeTile({ g, r, now, asked }: { g: Gauge; r: Reading | undefined; now: number; asked: boolean }) {
  const state = r ? freshness(r.at, now) : undefined;
  const text = r ? r.value.toFixed(g.decimals) : asked ? "-" : "...";
  const part = r ? Math.min(1, Math.max(0, (r.value - g.min) / (g.max - g.min))) : 0;
  const note = !r
    ? asked ? "No answer" : undefined
    : state === "stale"
      ? `No data for ${Math.floor((now - r.at) / 1000)} s`
      : state === "stopped"
        ? `Stopped. Last value at ${new Date(r.at).toLocaleTimeString()}`
        : undefined;
  return (
    <li className={state && state !== "live" ? "gauge old" : "gauge"}>
      <span className="name">{g.name}</span>
      <span className="num">
        {text} <small>{g.unit}</small>
      </span>
      <span className="bar" role="meter" aria-label={g.name} aria-valuemin={g.min} aria-valuemax={g.max} aria-valuenow={r?.value} aria-valuetext={r ? `${text} ${g.unit}${note ? `, ${note}` : ""}` : "no value"}>
        <span style={{ transform: `scaleX(${part})` }} />
      </span>
      {note && <span className="age">{note}</span>}
    </li>
  );
}
