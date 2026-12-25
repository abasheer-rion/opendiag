// Read-only history pane for the Expert window. It only looks: no scan button, no clear, nothing is sent to the car.
import { useEffect, useState } from "react";
import type { HistoryViewReply, ProApi } from "../bridge.ts";

const km = (n: number | null | undefined): string => (n === null || n === undefined ? "unknown" : `${n.toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`);
const STATE: Record<string, { word: string; cls: string }> = {
  present: { word: "present", cls: "t-alert" },
  "cleared-by-us": { word: "cleared by OpenDiag", cls: "t-warn" },
  "not-seen-now": { word: "not in latest scan", cls: "t-warn" },
};
const MARK: Record<string, { word: string; cls: string }> = {
  ours: { word: "coded by OpenDiag", cls: "" },
  "ours-unverified": { word: "coded by OpenDiag, not read back", cls: "t-warn" },
  elsewhere: { word: "coded elsewhere or unknown", cls: "t-warn" },
  unknown: { word: "not coded by OpenDiag", cls: "ex-dim" },
};

export function HistoryPane({ api, resetKey }: { api: ProApi; resetKey: number }) {
  const [r, setR] = useState<HistoryViewReply>();
  const [err, setErr] = useState("");
  useEffect(() => {
    api.historyView().then(setR, (e: unknown) => setErr(e instanceof Error ? e.message : "could not read the history"));
  }, [api, resetKey]);
  const c = r?.check;
  const lineCls = !c ? "ex-dim" : !c.ok || c.full ? "t-alert" : c.nearFull || !c.writable ? "t-warn" : "t-ok";
  const lineText = c ? c.line : "connect a car to see its history";
  const v = r?.view;
  return (
    <>
      <p className="ex-line fl-head"><span>car history</span><span className="ex-dim">look only, this computer's files</span></p>
      {err && <p className="ex-line t-alert">FAIL  {err}</p>}
      <p className={`ex-line ${lineCls}`}>{lineText}</p>
      {v?.mileage.notices.map((n) => <p key={`${n.fromSeq}${n.toSeq}`} className={`ex-line ${n.tone === "alert" ? "t-alert" : "t-warn"}`}>{n.text}</p>)}
      {v && (
        <>
          <table className="ex-table" aria-label="Codes over time">
            <thead><tr><th>code</th><th>module</th><th>state</th><th>first</th><th>last</th><th>seen</th><th>back</th></tr></thead>
            <tbody>
              {v.faults.map((f) => (
                <tr key={`${f.address}${f.code}`}>
                  <td className="ex-hex">{f.code}</td><td>{f.hex} {f.module}</td>
                  <td className={STATE[f.state]?.cls ?? ""}>{STATE[f.state]?.word ?? f.state}</td>
                  <td className="ex-dim">{f.firstSeen.t.slice(0, 16).replace("T", " ")}</td><td className="ex-dim">{f.lastSeen.t.slice(0, 16).replace("T", " ")}</td><td>{f.seen}</td><td>{f.returned}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {v.faults.length === 0 && <p className="ex-line ex-dim">no codes in any scan</p>}
          <table className="ex-table" aria-label="Coding markers">
            <thead><tr><th>module</th><th>marker</th><th>detail</th></tr></thead>
            <tbody>{v.markers.map((m) => <tr key={`${m.address}${m.did}`}><td>{m.module}</td><td className={MARK[m.state]?.cls ?? ""}>{MARK[m.state]?.word ?? m.state}</td><td className="ex-dim">{m.text}</td></tr>)}</tbody>
          </table>
          <table className="ex-table" aria-label="Scans">
            <thead><tr><th>#</th><th>time (UTC)</th><th>codes</th><th>mileage</th></tr></thead>
            <tbody>{[...v.scans].reverse().slice(0, 40).map((s) => <tr key={s.seq}><td>{s.seq}</td><td className="ex-dim">{s.t.slice(0, 16).replace("T", " ")}</td><td>{s.codes}</td><td>{km(s.km)}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </>
  );
}
