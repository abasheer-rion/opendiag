// The car history screen: what each scan found, when a code first appeared, when we cleared it, when it came back, the mileage the car
// reported and who last coded each module. Look only. It can ask for a new scan (reads), and nothing here writes to a car.
import { useCallback, useEffect, useState } from "react";
import { Animate, Badge, Button, EmptyState, Icon, PageHeader, Panel, Tile, staggerDelay } from "@opendiag/ui";
import { MAX_REPORT_NOTES } from "../../../core/src/car-report.ts";
import type { CompareReply } from "../../../core/src/pro/index.ts";
import type { HistoryViewReply, ProApi } from "./bridge.ts";
import { Info } from "./bits.tsx";
import { FAULT_WORD, KIND_WORD, MARKER_WORD, TRIGGER_WORD, backupTone, checkLine, kmText, noticeTone, pickScan, whenText } from "./history-rules.ts";
import "./history.css";

type Fail = (e: unknown) => void;

export function History({ api, onError }: { api: ProApi; onError: Fail }) {
  const [r, setR] = useState<HistoryViewReply>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [cmp, setCmp] = useState<CompareReply>();
  const load = useCallback(() => api.historyView().then(setR, onError), [api, onError]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (picked.length !== 2) return setCmp(undefined);
    void api.historyCompare({ a: picked[0] as number, b: picked[1] as number }).then(setCmp, onError);
  }, [api, picked, onError]);
  const scan = () => {
    setBusy(true);
    api.historyScan().then((x) => { setNote(x.message); void load(); }, onError).finally(() => setBusy(false));
  };
  const report = () => {
    setSaving(true);
    api.historyReport({ notes }).then((x) => setNote(x.message), onError).finally(() => setSaving(false));
  };
  const v = r?.view;
  const line = checkLine(r?.check);
  return (
    <div className="pro-stack">
      <PageHeader title="Car history" description="What the car held each time we looked. Kept on this computer only." icon="clock" actions={<><Button icon="refresh" loading={busy} disabled={!r?.connected} onClick={scan}>Scan the car now</Button><Info title="About the history"><p>Every scan is kept, with the codes exactly as the module gave them, the mileage the car reported and the time. Nothing is ever hidden or edited.</p><p>Clearing codes is allowed. The list from before the clear stays here.</p><p>The mileage is only read and written down. This app never changes it.</p></Info></>} />
      <p className={`hs-line ${line.tone}`} role="status"><Icon name={line.icon} size={14} /> {line.text}</p>
      {note && <p className="pro-note" role="status">{note}</p>}
      {r && !r.connected && <EmptyState title="No car connected" icon="car">Connect a car, or use the practice car, to see its history.</EmptyState>}
      {v && (
        <>
          <div className="pro-tiles">
            <Tile icon="list" label="Scans">{v.scans.length}</Tile>
            <Tile icon="alert" label="Codes in memory" warn={v.faults.some((f) => f.state === "present")}>{v.faults.filter((f) => f.state === "present").length}</Tile>
            <Tile icon="alert" label="Failing now" warn={v.faults.some((f) => f.state === "present" && f.kind === "active")}>{v.faults.filter((f) => f.state === "present" && f.kind === "active").length}</Tile>
            <Tile icon="gauge" label="Latest mileage">{kmText(v.mileage.points[v.mileage.points.length - 1]?.km)}</Tile>
          </div>
          {v.mileage.notices.map((n) => (
            <p key={`${n.fromSeq}-${n.toSeq}`} className={`hs-line ${noticeTone(n)}`} role="alert"><Icon name="alert" size={14} /> {n.text}</p>
          ))}
          <Panel title="Codes over time" icon="alert" flush>
            {v.faults.length === 0 && <p className="pro-muted hs-pad">No codes have been listed in any scan.</p>}
            {v.faults.map((f, i) => {
              const w = f.state === "present" ? KIND_WORD[f.kind] : FAULT_WORD[f.state];
              return (
                <Animate key={`${f.address}${f.code}`} delay={staggerDelay(i)}>
                  <div className="pro-fault">
                    <span className="pro-code">{f.code}<br /><span className="pro-muted pro-mono">{f.raw}</span></span>
                    <span><strong>{f.module}</strong> <span className="pro-muted">{f.text}</span><br /><span className="pro-muted">First seen {whenText(f.firstSeen.t)}, last seen {whenText(f.lastSeen.t)}, in {f.seen} scan{f.seen === 1 ? "" : "s"}{f.returned ? `, came back ${f.returned} time${f.returned === 1 ? "" : "s"}` : ""}. Status {f.lastStatusHex}{f.lampRequested ? ", warning lamp requested" : ""}{f.permanent ? ", emissions permanent code" : ""}.</span></span>
                    <span className="pro-badges"><Badge tone={w.tone === "alert" ? "alert" : w.tone === "warn" ? "warn" : "neutral"} icon={w.icon}>{w.word}</Badge></span>
                  </div>
                </Animate>
              );
            })}
          </Panel>
          <Panel title="Who last coded what" icon="sliders" flush>
            {v.markers.length === 0 && <p className="pro-muted hs-pad">No coding blocks have been read yet.</p>}
            {v.markers.map((m) => {
              const w = MARKER_WORD[m.state];
              return (
                <div className="pro-fault" key={`${m.address}${m.did}`}>
                  <span className="pro-mono">{m.address.toString(16).toUpperCase().padStart(2, "0")}</span>
                  <span><strong>{m.module}</strong><br /><span className="pro-muted">{m.text}</span></span>
                  <span className="pro-badges"><Badge tone={w.tone === "ok" ? "neutral" : w.tone === "warn" ? "warn" : "neutral"} icon={w.icon}>{w.word}</Badge></span>
                </div>
              );
            })}
          </Panel>
          <Panel title="Car report" icon="download" footer={<span className="pro-muted">A read-only record of the newest finished scan. It lists only what that scan read, and says so.</span>}>
            <div className="hs-form">
              <p className="hs-pad">Saves one web page with the car, VIN, date, modules found, codes worst first and the mileage if the car gave it. Open it in a browser and print it, or choose Save as PDF.</p>
              <label className="ui-field">
                <span className="ui-field-label">Notes for the report (typed by you, not read from the car)</span>
                <textarea className="ui-input hs-notes" rows={4} maxLength={MAX_REPORT_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
              <div><Button icon="download" loading={saving} disabled={!r?.connected || v.scans.length === 0} onClick={report}>Save the car report</Button></div>
            </div>
          </Panel>
          <Panel title="Scans" icon="list" flush footer={<span className="pro-muted">Tick two scans to compare them.</span>}>
            {[...v.scans].reverse().map((s) => (
              <label className="hs-scan" key={s.seq}>
                <input type="checkbox" checked={picked.includes(s.seq)} onChange={() => setPicked(pickScan(picked, s.seq))} aria-label={`Scan ${s.seq}`} />
                <span className="pro-mono">#{s.seq}</span>
                <span>{whenText(s.t)}<br /><span className="pro-muted">{TRIGGER_WORD[s.trigger]}, {s.mode === "real-car" ? "real car" : "practice car"}, {s.codes} code{s.codes === 1 ? "" : "s"}, {kmText(s.km)}</span></span>
                {!s.complete && <Badge tone="warn" icon="info">Partly read</Badge>}
              </label>
            ))}
          </Panel>
          {cmp && (
            <Panel title={`Scan ${cmp.a.seq} and scan ${cmp.b.seq}`} icon="compare">
              <p className={`hs-line ${cmp.odometer.tone}`}>{cmp.odometer.note}</p>
              <ul className="hs-list">
                {cmp.added.map((x) => <li key={`a${x.address}${x.code}`}><Badge tone="alert" icon="plus">New</Badge> {x.code} in {x.module}. {x.text}</li>)}
                {cmp.removed.map((x) => <li key={`r${x.address}${x.code}`}><Badge tone="neutral" icon="check">Gone</Badge> {x.code} in {x.module}. {x.text}</li>)}
                {cmp.changed.map((x) => <li key={`c${x.address}${x.code}`}><Badge tone="warn" icon="info">Changed</Badge> {x.code} status {x.from} to {x.to}</li>)}
                {cmp.identChanged.map((x) => <li key={`i${x.address}${x.id}`}><Badge tone="warn" icon="info">Version</Badge> {x.module} {x.id}: {x.from} to {x.to}</li>)}
                {cmp.notComparable.map((x) => <li key={`n${x.address}`}><Badge tone="warn" icon="info">Not compared</Badge> {x.module} {x.why}</li>)}
                {cmp.coding.filter((x) => !x.same).map((x) => <li key={`k${x.address}${x.did}`}><Badge tone="warn" icon="sliders">Coding differs</Badge> module {x.address.toString(16).toUpperCase()}</li>)}
              </ul>
              <p className="pro-muted">{cmp.kept} code{cmp.kept === 1 ? "" : "s"} in both.</p>
            </Panel>
          )}
          {v.events.length > 0 && (
            <Panel title="Jobs and backups" icon="backup" flush>
              {[...v.events].reverse().map((e) => (
                <div className="pro-fault" key={e.seq}>
                  <span className="pro-mono">#{e.seq}</span>
                  <span>{e.text}<br /><span className="pro-muted">{whenText(e.t)}</span></span>
                  <span className="pro-badges"><Badge tone={e.tone === "alert" ? "alert" : e.tone === "warn" ? "warn" : "neutral"}>{e.kind}</Badge></span>
                </div>
              ))}
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

export function BackupAtConnect({ api, onError }: { api: ProApi; onError: Fail }) {
  const [b, setB] = useState<Awaited<ReturnType<ProApi["historyStatus"]>>["connectBackup"]>();
  useEffect(() => void api.historyStatus().then((s) => setB(s.connectBackup), onError), [api, onError]);
  if (!b || b.state === "not-yet") return null;
  return <p className={`hs-line ${backupTone(b)}`} role="status"><Icon name="backup" size={14} /> {b.message}</p>;
}
