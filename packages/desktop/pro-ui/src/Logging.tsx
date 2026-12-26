// The Logging screens: pick a profile and log, watch the values and a chart, keep recordings, and look at them again as replays with
// the threshold tests. A live log and a replay never share a look: the live one is green and says "Live", a replay is dashed and
// says "Replay ... Not a live car". Everything here only reads; nothing writes to a car.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, EmptyState, Icon, Input, LineChart, PageHeader, Panel, Segmented, Select, Tile } from "@opendiag/ui";
import type { ProApi } from "./bridge.ts";
import { Info } from "./bits.tsx";
import { ORIGIN_WORD, PROFILE_STATUS_WORD, QUALITY_WORD, STATE_WORD, STOP_WORD, VERDICT_WORD, clockText, iconFor, limitFields, limitNow, parseLimits, rateText, valueText } from "./log-rules.ts";
import type { LogLiveView, LogListView, LogProfilesView, LogReplayView, SeriesView } from "./log-rules.ts";
import "./log.css";

type Fail = (e: unknown) => void;
type Open = { file?: string; builtin?: string };

const toneOf = (t: string): "ok" | "warn" | "alert" | "neutral" => (t === "ok" ? "ok" : t === "warn" ? "warn" : t === "alert" ? "alert" : "neutral");
const whenText = (t: string): string => `${t.slice(0, 16).replace("T", " ")} UTC`;
const mb = (n: number): string => `${(n / 1048576).toFixed(1)} MB`;

export function Logging({ api, onError }: { api: ProApi; onError: Fail }) {
  const [tab, setTab] = useState<"now" | "recordings">("now");
  const [open, setOpen] = useState<Open>();
  if (open) return <Replay api={api} target={open} onBack={() => setOpen(undefined)} onError={onError} />;
  return (
    <div className="pro-stack">
      <PageHeader title="Logging" description="Record sensor values from the car, keep them, and test them against limits. Look only: nothing here changes the car." icon="graph" />
      <Segmented value={tab} onChange={setTab} label="Logging" options={[["now", "Log now"], ["recordings", "Recordings"]]} />
      {tab === "now" ? <LogNow api={api} onError={onError} onOpen={setOpen} /> : <Recordings api={api} onError={onError} onOpen={setOpen} />}
    </div>
  );
}

/* ------------------------------------------------------------------ log now */

function LogNow({ api, onError, onOpen }: { api: ProApi; onError: Fail; onOpen: (o: Open) => void }) {
  const [profiles, setProfiles] = useState<LogProfilesView>();
  const [pick, setPick] = useState("idle-check");
  const [live, setLive] = useState<LogLiveView>();
  const [chart, setChart] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const loadProfiles = useCallback(() => api.logProfiles().then((p) => alive.current && setProfiles(p), onError), [api, onError]);
  useEffect(() => void loadProfiles(), [loadProfiles]);
  useEffect(() => void api.logLive().then((l) => alive.current && setLive(l), onError), [api, onError]);
  // While a log runs, ask for its values once a second.
  const running = live?.running === true;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void api.logLive().then((l) => alive.current && setLive(l), () => undefined), 1000);
    return () => clearInterval(t);
  }, [api, running]);
  const profile = profiles?.profiles.find((p) => p.id === pick);
  const start = () => {
    setBusy(true);
    api.logStart({ profile: pick }).then(setLive, onError).finally(() => setBusy(false));
  };
  const stop = () => void api.logStop().then(() => api.logLive().then(setLive), onError);
  const shown = live?.series.find((s) => s.id === chart) ?? live?.series[0];
  return (
    <>
      {live && live.source && (
        <p className={`lg-banner ${running ? "live" : live.stop && STOP_WORD[live.stop].tone !== "ok" ? STOP_WORD[live.stop].tone : "live"}`} role="status">
          <Icon name={running ? "record" : "check"} size={14} />
          <span>
            <strong>{live.banner}.</strong> {live.profile?.name}
            {running ? "" : live.why ? ` ${live.why}` : ""}
          </span>
        </p>
      )}
      {!live?.source && (
        <p className="lg-banner" role="status">
          <Icon name="info" size={14} /> {live?.banner ?? "Not logging."}
        </p>
      )}
      <Panel title="Profile" icon="list" actions={running ? <Button icon="stop" variant="primary" onClick={stop}>Stop</Button> : <Button icon="play" variant="primary" loading={busy} disabled={!profile} onClick={start}>Start logging</Button>}>
        {profiles && (
          <div className="lg-form">
            <Select value={pick} onChange={setPick} label="Profile" options={profiles.profiles.map((p) => [p.id, p.name] as const)} />
          </div>
        )}
        {profile && (
          <>
            <p className="pro-muted">{profile.description}</p>
            <p>
              <Badge tone={profile.status === "unverified" ? "warn" : "ok"} icon={profile.status === "unverified" ? "alert" : "check"}>{PROFILE_STATUS_WORD[profile.status]}</Badge>{" "}
              <Badge tone="neutral" icon="clock">{profile.durationS === null ? "Until you stop it" : `${clockText(profile.durationS)} long`}</Badge>{" "}
              <Badge tone="neutral" icon="list">{profile.signals.length} signal{profile.signals.length === 1 ? "" : "s"}</Badge>
            </p>
            <table className="lg-table" aria-label="Signals in this profile">
              <thead><tr><th>Signal</th><th>Module</th><th>Asked</th><th>Unit</th></tr></thead>
              <tbody>
                {profile.signals.map((s) => (
                  <tr key={s.id}><td>{s.label}</td><td className="pro-mono">{s.module.toString(16).toUpperCase().padStart(2, "0")}</td><td>{s.hz} per second</td><td>{s.decode.unit}</td></tr>
                ))}
              </tbody>
            </table>
            <Info>Asking more than {profiles?.limits.budgetHz} times a second in all is never done. A profile that wants more is slowed down, and the recording says so. If the car answers slowly or not at all, logging slows down further and then stops.</Info>
          </>
        )}
      </Panel>
      {live && live.values.length > 0 && (
        <>
          <div className="pro-tiles">
            <Tile icon="clock" label="Time">{clockText(live.elapsedMs / 1000)}{live.durationS ? ` of ${clockText(live.durationS)}` : ""}</Tile>
            <Tile icon="file" label="Recording size" warn={live.nearCap}>{mb(live.bytes)}</Tile>
            <Tile icon="pulse" label="Pace" warn={live.slowedBy > 1}>{live.slowedBy > 1 ? `Slowed to 1 in ${live.slowedBy}` : "As planned"}</Tile>
            <Tile icon="flag" label="Markers">{live.markers.length}</Tile>
          </div>
          {live.warnings.map((w) => <p key={w} className="lg-banner warn" role="alert"><Icon name="alert" size={14} /> {w}</p>)}
          <div className="lg-grid">
            {live.values.map((v) => (
              <div key={v.id} className={`lg-value ${v.skipped || v.dropped || v.lastQuality === "no-answer" ? "gap" : ""}`}>
                <span className="lg-value-head"><Icon name={iconFor(v.unit)} size={16} /> {v.label}</span>
                <span className={`lg-value-big ${v.last === undefined ? "none" : ""}`}>{v.skipped ? "not asked" : valueText(v.last, v.unit)}</span>
                <p className="lg-sub">{v.min === undefined ? "" : `Lowest ${valueText(v.min, v.unit)}, highest ${valueText(v.max, v.unit)}. `}{rateText(v)}</p>
                {v.lastQuality && v.lastQuality !== "ok" && <p className="lg-sub">Last answer: {QUALITY_WORD[v.lastQuality]}</p>}
                {v.dropped && <p className="lg-sub">{v.dropped}</p>}
              </div>
            ))}
          </div>
          {shown && (
            <Panel title="Chart" icon="graph" actions={<Select value={shown.id} onChange={setChart} label="Signal" options={live.series.map((s) => [s.id, s.label] as const)} />}>
              <Chart series={shown} />
            </Panel>
          )}
          {live.markers.length > 0 && (
            <Panel title="Markers" icon="flag" flush>
              <ul className="lg-list lg-pad">{live.markers.map((m, i) => <li key={`${m.t}${i}`}>{clockText(m.t)}  {m.text}</li>)}</ul>
            </Panel>
          )}
          {!running && live.file && (
            <p><Button icon="eye" onClick={() => onOpen({ file: live.file as string })}>Look at this recording and run its tests</Button></p>
          )}
        </>
      )}
      {profiles && (
        <Panel title="Your own profiles" icon="file">
          <p className="pro-muted">Put your own profiles in this file, as JSON. Each one is checked when it is loaded and again when it runs. A profile can only name a module, a data identifier to read, how to turn the answer into a number, and how often to ask. It cannot name anything that writes, and a file that tries is refused with the reason.</p>
          <p className="pro-mono lg-pad">{profiles.file}</p>
          {profiles.problems.map((p) => <p key={p} className="lg-banner alert" role="alert"><Icon name="alert" size={14} /> {p}</p>)}
          <Button icon="refresh" onClick={() => void loadProfiles()}>Read the file again</Button>
        </Panel>
      )}
    </>
  );
}

function Chart({ series }: { series: SeriesView }) {
  const points = useMemo(() => series.points, [series]);
  if (points.length < 2) return <p className="pro-muted">Waiting for readings of {series.label}.</p>;
  return <LineChart series={[{ name: `${series.label} (${series.unit})`, points }]} height={220} format={(v) => valueText(v, series.unit)} formatX={clockText} label={`${series.label} over time`} />;
}

/* ------------------------------------------------------------------ recordings */

function Recordings({ api, onError, onOpen }: { api: ProApi; onError: Fail; onOpen: (o: Open) => void }) {
  const [l, setL] = useState<LogListView>();
  useEffect(() => void api.logList().then(setL, onError), [api, onError]);
  if (!l) return null;
  return (
    <>
      {l.warning && <p className="lg-banner warn" role="alert"><Icon name="alert" size={14} /> {l.warning}</p>}
      {l.problems.map((p) => <p key={p} className="lg-banner warn" role="alert"><Icon name="alert" size={14} /> {p}</p>)}
      <Panel title="Your recordings" icon="file" flush footer={<span className="pro-muted">{mb(l.folderBytes)} of {mb(l.folderCapBytes)} used. Nothing is ever deleted for you.</span>}>
        {l.recordings.length === 0 && <p className="pro-muted lg-pad">No recordings yet. Start a log on the Log now tab.</p>}
        {l.recordings.map((r) => (
          <div className="lg-row" key={r.file}>
            <Button variant="tertiary" className="lg-open" onClick={() => onOpen({ file: r.file })} aria-label={`Open ${r.profileName} from ${whenText(r.startedUtc)}`}>
              <strong>{r.profileName}</strong>
              <span className="pro-muted">{whenText(r.startedUtc)}, {ORIGIN_WORD[r.source]}, {r.state === "complete" ? `${clockText(r.durationMs / 1000)}, ${r.rows} entries` : "no end marker"}{r.thisCar ? "" : ", another car"}</span>
            </Button>
            <span className="pro-badges">
              <Badge tone={r.state === "complete" ? (r.stop ? toneOf(STOP_WORD[r.stop].tone) : "ok") : "warn"} icon={r.state === "complete" ? "check" : "alert"}>{r.state === "complete" ? (r.stop ? STOP_WORD[r.stop].word : "Complete") : "Interrupted"}</Badge>
              {r.profileStatus === "unverified" && <Badge tone="warn" icon="alert">Not read on a real car yet</Badge>}
            </span>
          </div>
        ))}
      </Panel>
      <Panel title="Try it without a car" icon="flask" flush footer={<span className="pro-muted">These are made up by the app, so the screens and tests can be tried. They say nothing about any car.</span>}>
        {l.simulated.map((s) => (
          <div className="lg-row" key={s.id}>
            <Button variant="tertiary" className="lg-open" onClick={() => onOpen({ builtin: s.id })} aria-label={`Open the made-up recording ${s.name}`}>
              <strong>{s.name}</strong>
              <span className="pro-muted">{s.about}</span>
            </Button>
            <Badge tone="neutral" icon="flask">Made up</Badge>
          </div>
        ))}
      </Panel>
    </>
  );
}

/* ------------------------------------------------------------------ replay */

function Replay({ api, target, onBack, onError }: { api: ProApi; target: Open; onBack: () => void; onError: Fail }) {
  const [v, setV] = useState<LogReplayView>();
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [chart, setChart] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback((limits?: Record<string, Record<string, number>>) => api.logOpen({ ...target, ...(limits && Object.keys(limits).length ? { limits } : {}) }).then(setV, (e: unknown) => { onError(e); onBack(); }), [api, target, onError, onBack]);
  useEffect(() => void load(), [load]);
  if (!v) return null;
  const unitOf = (id: string): string => v.signals.find((s) => s.id === id)?.unit ?? "";
  const shown = v.series.find((s) => s.id === chart) ?? v.series[0];
  const st = STATE_WORD[v.state];
  const apply = () => {
    const p = parseLimits(v.checkDefs, edits);
    if (!p.ok) return onError(new Error(p.why));
    void load(p.limits);
  };
  const exportCsv = () => void api.logExport(target).then((r) => setNote(r.message), onError);
  return (
    <div className="pro-stack">
      <PageHeader title={v.profile.name} description={`Recorded ${whenText(v.startedUtc)}, ${clockText(v.durationMs / 1000)} long.`} icon="eye" actions={<><Button icon="download" onClick={exportCsv}>Save as spreadsheet file</Button><Button icon="close" onClick={onBack}>Back</Button></>} />
      <p className="lg-banner replay" role="status"><Icon name="eye" size={14} /> <span><strong>Replay.</strong> {v.banner}</span></p>
      {note && <p className="pro-note" role="status">{note}</p>}
      <p>
        <Badge tone={toneOf(st.tone)} icon={v.state === "complete" ? "check" : "alert"}>{st.word}</Badge>{" "}
        {v.stop && <Badge tone={toneOf(STOP_WORD[v.stop].tone)}>{STOP_WORD[v.stop].word}</Badge>}{" "}
        <Badge tone="neutral" icon="info">Recorded from: {ORIGIN_WORD[v.origin]}</Badge>{" "}
        {v.profile.status === "unverified" && <Badge tone="warn" icon="alert">{PROFILE_STATUS_WORD.unverified}</Badge>}
      </p>
      {v.problems.map((p) => <p key={p} className="lg-banner alert" role="alert"><Icon name="alert" size={14} /> {p}</p>)}
      {v.warnings.map((p) => <p key={p} className="lg-banner warn" role="alert"><Icon name="alert" size={14} /> {p}</p>)}
      {shown && (
        <Panel title="Chart" icon="graph" actions={<Select value={shown.id} onChange={setChart} label="Signal" options={v.series.map((s) => [s.id, s.label] as const)} />}>
          <Chart series={shown} />
          {v.markers.length > 0 && <ul className="lg-list">{v.markers.map((m, i) => <li key={`${m.t}${i}`}><Icon name="flag" size={12} /> {clockText(m.t)}  {m.text}</li>)}</ul>}
        </Panel>
      )}
      <Panel title="Values" icon="table" flush>
        <table className="lg-table" aria-label="Values in this recording">
          <thead><tr><th>Signal</th><th>Lowest</th><th>Highest</th><th>Average</th><th>Readings</th><th>No answer</th><th>Refused</th><th>Real rate</th></tr></thead>
          <tbody>
            {v.signals.map((s) => (
              <tr key={s.id}>
                <td>{s.label}</td>
                <td>{valueText(s.min, s.unit)}</td><td>{valueText(s.max, s.unit)}</td><td>{valueText(s.mean, s.unit)}</td>
                <td>{s.count}</td><td>{s.noAnswer}</td><td>{s.refused}</td>
                <td>{s.achievedHz === undefined ? "not recorded" : `${s.achievedHz.toFixed(2)} of ${s.plannedHz.toFixed(2)} per second`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="Tests" icon="check" flush actions={v.checkDefs.length ? <Button icon="refresh" onClick={apply}>Run again with my limits</Button> : undefined} footer={<span className="pro-muted">A test says what was measured against a limit. It never says what is wrong with the car.</span>}>
        {v.checks.length === 0 && <EmptyState title="No tests" icon="info">This profile has no tests.</EmptyState>}
        {v.checks.map((c) => {
          const w = VERDICT_WORD[c.verdict];
          const def = v.checkDefs.find((d) => d.id === c.id);
          return (
            <div className="lg-check" key={c.id}>
              <div className="lg-check-head">
                <strong>{c.name}</strong>
                <span className="pro-badges">
                  <Badge tone={toneOf(w.tone)} icon={w.icon}>{w.word}</Badge>
                  {c.limitsAreGuesses && <Badge tone="warn" icon="alert">Limit is a guess</Badge>}
                </span>
              </div>
              <p className="lg-sub">Limit: {c.limit}.</p>
              <p className="lg-pad">{c.measured}</p>
              {c.broke.length > 0 && (
                <>
                  <p className="lg-sub">Readings outside the limit ({c.brokeCount} in all{c.brokeCount > c.broke.length ? `, first ${c.broke.length} shown` : ""}):</p>
                  <ul className="lg-broke">{c.broke.map((b, i) => <li key={`${b.t}${i}`}>{clockText(b.t)}  {valueText(b.value, c.numbers.unit)}{b.note ? `  (${b.note})` : ""}</li>)}</ul>
                </>
              )}
              {def && (
                <div className="lg-limits">
                  {limitFields(def, unitOf).map((f) => (
                    <Input key={f.key} label={`${f.label} (${f.unit})`} type="number" value={edits[c.id]?.[f.key] ?? ""} placeholder={String(limitNow(def, f.key) ?? "")} onChange={(t) => setEdits((e) => ({ ...e, [c.id]: { ...e[c.id], [f.key]: t } }))} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </Panel>
    </div>
  );
}
