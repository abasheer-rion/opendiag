// The airbag module's investigation tab. Look only. It reads, shows the headline and every code with its raw bytes, and offers the
// full investigation page. It has no clear and no write, and an airbag row is never filtered out here.
import { useState } from "react";
import type { ProApi, SrsReply } from "../bridge.ts";
import { ageWord } from "./strip.ts";

export function SrsPane({ api, title, now, onOpen }: { api: ProApi; title: string; now: number; onOpen: () => void }) {
  const [reply, setReply] = useState<SrsReply>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  const read = () => {
    setBusy(true);
    setErr("");
    api.srsRead({ label: "re-check", save: false }).then(
      (r) => {
        setReply(r);
        setAt(Date.now());
        setBusy(false);
      },
      (e: unknown) => {
        setErr(e instanceof Error ? e.message : "read failed");
        setBusy(false);
      },
    );
  };
  const i = reply?.investigation;
  return (
    <>
      <p className="ex-line fl-head">
        <span>{title}</span>
        <span>airbag (SRS) investigation</span>
        <span className="ex-dim">look only: 0x19 and four identity blocks, nothing else</span>
      </p>
      <p className="ex-line">
        <button type="button" className="lk-btn" disabled={busy} onClick={read}>{busy ? "reading" : reply ? "read again" : "read the airbag module"}</button>{" "}
        <button type="button" className="lk-btn" onClick={onOpen}>open the full investigation</button>
      </p>
      {err && <p className="ex-line t-alert">FAIL  {err}</p>}
      {i && (
        <>
          <p className={`ex-line ${i.urgency === "red" ? "t-alert" : i.urgency === "yellow" ? "t-warn" : "t-ok"}`}>{i.urgency.toUpperCase()}  {i.headline}</p>
          <p className="ex-line">{i.airbagNow}</p>
          <table className="ex-table" aria-label="Airbag codes">
            <thead>
              <tr><th>code</th><th>st</th><th>state</th><th>family</th><th>basis</th></tr>
            </thead>
            <tbody>
              {i.codes.map((c, n) => (
                <tr key={`${c.raw}${n}`}>
                  <td className="ex-hex">{c.spaced}</td>
                  <td className="ex-hex">{c.statusHex}</td>
                  <td className={c.state === "active" || c.lampRequested ? "t-alert" : "t-warn"}>{c.stateWord}{c.lampRequested ? "  light requested" : ""}</td>
                  <td>{c.classification.known ? c.classification.title : "unknown, bytes only"}</td>
                  <td className="ex-dim">{c.classification.confidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {i.codes.length === 0 && <p className="ex-line ex-dim">{i.answered ? "none stored. A light with no code is still a fault." : "no answer. That is not the same as no codes."}</p>}
        </>
      )}
      <p className="ex-src">Read {at ? ageWord(now - at) : "not yet"}{reply ? `  ${reply.takenAt.slice(0, 16).replace("T", " ")} UTC` : ""}. The airbag module is read only here: no clear, no coding, no output test.</p>
    </>
  );
}
