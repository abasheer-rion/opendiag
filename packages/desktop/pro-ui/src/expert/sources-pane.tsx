// Datenquellen: where every name and layout in the app comes from, how sure we are, and under which licence. Read only:
// the tab lists and cannot load, switch or change a pack.
import { useEffect, useState } from "react";
import type { ProApi } from "../bridge.ts";
import { didHex } from "./did-rules.ts";
import { confidenceTone } from "./source-rules.ts";
import type { SourcesReply, Tally } from "./source-rules.ts";
import { ageWord } from "./strip.ts";

const Tallies = ({ rows }: { rows: readonly Tally[] }) => (
  <span className="so-tally">
    {rows.map((t) => (
      <span key={t.name} className={`t-${confidenceTone(t.name)}`}>
        {t.name} {t.count}
      </span>
    ))}
  </span>
);

export function SourcesPane({ api, now, resetKey }: { api: ProApi; now: number; resetKey: number }) {
  const [r, setR] = useState<SourcesReply>();
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    api.sourcesRead().then(
      (x) => live && setR(x),
      (e: unknown) => live && setErr(e instanceof Error ? e.message : "read failed"),
    );
    return () => {
      live = false;
    };
  }, [api, resetKey]);
  if (err) return <p className="ex-line t-alert">FAIL  {err}</p>;
  if (!r) return <p className="ex-line ex-dim">WAIT  reading the sources</p>;
  return (
    <>
      <p className="ex-line">
        read only  nothing on this tab loads, switches or edits a pack
      </p>
      <h2 className="fl-h2">coding packs</h2>
      <table className="ex-table so-table" aria-label="Coding packs">
        <thead>
          <tr>
            <th>pack</th>
            <th>ver</th>
            <th>licence</th>
            <th>module</th>
            <th>options</th>
            <th>checked</th>
            <th>use</th>
          </tr>
        </thead>
        <tbody>
          {r.packs.map((p) => (
            <tr key={p.id}>
              <td className="ex-hex">{p.id}</td>
              <td className="ex-hex">{p.version}</td>
              <td>{p.licence}</td>
              <td className="ex-hex">{p.module}</td>
              <td className="ex-hex">{p.options}</td>
              <td className={`t-${confidenceTone(p.confidence)}`}>{p.confidence}</td>
              <td className={p.simulatorOnly ? "ex-dim" : "t-warn"}>{p.simulatorOnly ? "simulator only" : "car candidate: a guess"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2 className="fl-h2">data identifiers a pack names</h2>
      {r.packDids.length === 0 ? (
        <p className="ex-line ex-dim">none</p>
      ) : (
        <table className="ex-table so-table" aria-label="Pack identifiers">
          <thead>
            <tr>
              <th>module</th>
              <th>id</th>
              <th>len</th>
              <th>name</th>
              <th>pack</th>
              <th>checked</th>
            </tr>
          </thead>
          <tbody>
            {r.packDids.map((d) => (
              <tr key={`${d.address}:${d.did}`}>
                <td className="ex-hex">0x{d.address.toString(16).toUpperCase().padStart(2, "0")}</td>
                <td className="ex-hex">{didHex(d.did)}</td>
                <td className="ex-hex">{d.length}</td>
                <td>{d.label}</td>
                <td className="ex-hex">{d.pack}</td>
                <td className={`t-${confidenceTone(d.confidence)}`}>{d.confidence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2 className="fl-h2">fault text</h2>
      <p className="ex-line">
        {r.dtcText.entries} lines  {r.dtcText.reviewed} reviewed  by source: {r.dtcText.bySource.map((t) => `${t.name} ${t.count}`).join("  ")}
      </p>
      <p className="ex-line">
        confidence <Tallies rows={r.dtcText.byConfidence} />
      </p>
      <p className="ex-line ex-dim">A line is shown only for an engine computer code (SAE layout). No German text is held.</p>
      <h2 className="fl-h2">module names</h2>
      <p className="ex-line">
        {r.modules.entries} rows  {r.modules.singleSource} from a single source
      </p>
      <p className="ex-line">
        confidence <Tallies rows={r.modules.byConfidence} />
      </p>
      <p className="ex-line">licences of the public sources: {r.modules.licences.map((t) => `${t.name} ${t.count}`).join("  ")}</p>
      <h2 className="fl-h2">identifiers without a pack</h2>
      <p className="ex-line">{r.standardDids} from the public identification list (ISO 14229-1 block F180 to F19F). Names ours. Whether a given module keeps to it is unverified.</p>
      <p className="ex-src">src pro:sources-read  age {ageWord(now - r.at)}</p>
    </>
  );
}
