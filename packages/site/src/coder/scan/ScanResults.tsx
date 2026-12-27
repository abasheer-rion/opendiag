// One scan, shown in full. Every value is what the car sent; what it did not send says so.
import { useState } from "react";
import { Badge, Button, Panel, toast, Bubble } from "@opendiag/ui";
import { modules } from "virtual:opendiag-data";
import { MAX_REPORT_NOTES, carReportFileName } from "../../../../core/src/car-report.ts";
import type { DtcDetail } from "../../../../core/src/dtc-detail.ts";
import type { ModuleRow } from "../../../../core/src/vehicles.ts";
import type { FaultRecords, ModuleFault, ModuleRead, ScanRecord } from "../car/scan.ts";
import { download } from "../../lib/download.ts";
import { usePrefs } from "../settings/prefs.ts";
import { canReport, carReportPage } from "../report/car-report.ts";
import {
  codesFirst, count, engineText, exactCode, faultText, lampText, makerLine, meaning, moduleCodes, moduleJob, moduleLine, moduleShort, moduleText,
  MODULES_NOTE, noLine, NOT_REPORTED, odometerText, OUTCOME, readingText, scanDate, scanText, type CodeText,
} from "./results.ts";
import { useCodeText } from "./useCarState.ts";

const hexByte = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
export const moduleRows = modules as unknown as readonly ModuleRow[];

export function copy(text: string) {
  if (!navigator.clipboard) return toast("This browser cannot copy. Use the download.");
  navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Could not copy"));
}

export const SimulatedBadge = () => <Badge tone="accent">Simulated car</Badge>;

function Records({ name, records }: { name: string; records: FaultRecords<{ records: readonly { recordNumber: number; hex?: string; identifiers?: readonly { did: number; hex: string }[] }[]; leftoverHex?: string }> | null }) {
  return (
    <div className="coder-scan-block">
      <h4>{name}</h4>
      {!records && <p className="ui-label">{NOT_REPORTED}</p>}
      {records?.decoded?.records.map((r) => (
        <div key={r.recordNumber}>
          <p>Record {hexByte(r.recordNumber)}{r.hex !== undefined && <>: <code>{r.hex || "empty"}</code></>}</p>
          {r.identifiers?.map((i) => <p key={i.did}>Identifier {hexByte(i.did >> 8)}{hexByte(i.did & 0xff)}: <code>{i.hex}</code></p>)}
        </div>
      ))}
      {records?.decoded?.leftoverHex && <p>Not split into values: <code>{records.decoded.leftoverHex}</code></p>}
      {records && <p className="ui-label">As sent: <code>{records.rawHex}</code></p>}
    </div>
  );
}

export function Fault({ d, table, vin }: { d: DtcDetail | ModuleFault; table: CodeText; vin?: string | null }) {
  const text = meaning(d, table);
  const maker = makerLine(d, table, vin);
  return (
    <details className="coder-fault">
      <summary><Bubble icon="alert" size="sm" /><span className="coder-code">{exactCode(d)}</span><span className="coder-fault-text">{text ?? (maker ? `BMW note (unreviewed): ${maker.title}` : "No description")}</span></summary>
      <div className="coder-scan-block">
        <p>{text ?? maker?.text ?? noLine(d)}</p>
        {maker?.ref && <p className="ui-label"><a href={maker.ref} target="_blank" rel="noreferrer">Public bulletin it comes from</a></p>}
        <dl className="coder-kv">
          <div><dt>Bytes</dt><dd><code>{d.rawHex}</code></dd></div>
          {d.udsHex && <div><dt>First two bytes as a standard code</dt><dd><code>{d.code}</code></dd></div>}
          {d.listedAs && <div><dt>List</dt><dd>{d.listedAs}</dd></div>}
        </dl>
      </div>
      {"bits" in d && (
        <>
          <div className="coder-scan-block">
            <h4>Status byte {d.status === undefined ? NOT_REPORTED : hexByte(d.status)}</h4>
            <ul className="coder-bits">
              {d.bits.map((b) => (
                <li key={b.bit} className={b.set ? "set" : undefined}><b>{b.set ? "Yes" : "No"}</b><span>{b.line}</span></li>
              ))}
            </ul>
          </div>
          <Records name="Snapshot" records={d.snapshot} />
          <Records name="Extended data" records={d.extended} />
        </>
      )}
      <div className="coder-links coder-scan-block"><Button size="sm" onClick={() => copy(faultText(d, table, vin))}>Copy code</Button></div>
    </details>
  );
}

export function Faults({ list, table, vin, none = "No codes." }: { list: readonly DtcDetail[] | null; table: CodeText; vin?: string | null; none?: string }) {
  if (!list) return <p className="ui-label">{NOT_REPORTED}</p>;
  if (!list.length) return <p className="ui-label">{none}</p>;
  return <div className="coder-list">{list.map((d, i) => <Fault key={`${exactCode(d)}-${i}`} d={d} table={table} vin={vin} />)}</div>;
}

export function Freeze({ record }: { record: ScanRecord }) {
  const { units } = usePrefs();
  const f = record.engine.freeze;
  return (
    <div className="coder-scan-block">
      <h4>Freeze frame{f?.dtc ? ` for ${f.dtc}` : ""}</h4>
      {!f && <p className="ui-label">{NOT_REPORTED}</p>}
      {f && (
        <dl className="coder-kv">
          {f.values.map((v) => <div key={v.pid}><dt>{v.name}</dt><dd>{readingText(v.value, v.unit, units)}</dd></div>)}
          {f.unknown.map((v) => <div key={v.pid}><dt>Number {hexByte(v.pid)} (raw)</dt><dd><code>{v.hex}</code></dd></div>)}
        </dl>
      )}
    </div>
  );
}

function Engine({ record, table }: { record: ScanRecord; table: CodeText }) {
  const { units } = usePrefs();
  const e = record.engine;
  const ready = e.readiness?.sinceClear;
  return (
    <details className="coder-module">
      <summary>
        <Bubble icon="engine" size="sm" />
        <span className="coder-module-name">Engine computer (OBD)</span>
        <span className="coder-module-count">{e.stored ? `${e.stored.length} stored` : NOT_REPORTED}</span>
      </summary>
      <div className="coder-module-body">
        {([["Stored codes", e.stored], ["Pending codes", e.pending], ["Permanent codes", e.permanent]] as const).map(([name, list]) => (
          <section key={name}><h3>{name}</h3><Faults list={list} table={table} /></section>
        ))}
        <Freeze record={record} />
        <div className="coder-scan-block">
          <h4>Readiness checks since codes were last cleared</h4>
          {!ready && <p className="ui-label">{NOT_REPORTED}</p>}
          {ready && (
            <dl className="coder-kv">
              {ready.monitors.filter((m) => m.available).map((m, i) => <div key={i}><dt>{m.name}</dt><dd>{m.complete ? "Finished" : "Not finished"}</dd></div>)}
            </dl>
          )}
        </div>
        <dl className="coder-kv">
          <div><dt>Calibration IDs</dt><dd>{e.calibrationIds?.join(", ") || NOT_REPORTED}</dd></div>
          <div><dt>Calibration check numbers</dt><dd>{e.cvns?.join(", ") || NOT_REPORTED}</dd></div>
        </dl>
        <div className="coder-links"><Button size="sm" onClick={() => copy(engineText(record, table, units))}>Copy engine computer</Button></div>
      </div>
    </details>
  );
}

function Module({ m, table, vin }: { m: ModuleRead; table: CodeText; vin: string | null }) {
  const job = moduleJob(m, moduleRows);
  return (
    <details className="coder-module">
      <summary>
        <Bubble icon="chip" size="sm" />
        <span className="coder-module-name">{job ?? moduleShort(m)}<small>{moduleLine(m, job)}</small></span>
        <span className="coder-module-count">{m.faults ? `${m.faults.length} ${m.faults.length === 1 ? "code" : "codes"}` : NOT_REPORTED}</span>
      </summary>
      <div className="coder-module-body">
        <dl className="coder-kv">
          {!m.identification.length && <div><dt>Identification</dt><dd>{NOT_REPORTED}</dd></div>}
          {m.identification.map((i) => <div key={i.did}><dt>{i.name}</dt><dd>{i.text ?? <code>{i.hex}</code>}</dd></div>)}
        </dl>
        <Faults list={m.faults} table={table} vin={vin} />
        {m.notRun.length > 0 && <p className="ui-label">Checks not yet run, not counted as faults: <code>{m.notRun.map(exactCode).join(", ")}</code></p>}
        {m.errors.map((e, i) => <p key={i} className="ui-label">{e}</p>)}
        <div className="coder-links"><Button size="sm" onClick={() => copy(moduleText(m, table, vin, moduleRows))}>Copy this computer</Button></div>
      </div>
    </details>
  );
}

export function ScanResults({ record }: { record: ScanRecord }) {
  const { units } = usePrefs();
  const table = useCodeText();
  const name = `${record.simulated ? "simulated-" : ""}scan-${record.started.slice(0, 10)}`;
  const [notes, setNotes] = useState("");
  const saveReport = () => {
    const made = new Date().toISOString();
    download(carReportFileName(made), carReportPage(record, table, { made, notes }), "text/html");
  };
  return (
    <div className="coder-stack">
      <Panel title={`Scan of ${scanDate(record)}`} actions={record.simulated ? <SimulatedBadge /> : undefined}>
        <dl className="coder-kv">
          <div><dt>VIN</dt><dd>{record.vin ?? NOT_REPORTED}</dd></div>
          <div><dt>Odometer</dt><dd>{odometerText(record, units)}</dd></div>
          <div><dt>Engine warning light</dt><dd>{lampText(record)}</dd></div>
          <div><dt>Result</dt><dd>{OUTCOME[record.outcome]}</dd></div>
          <div><dt>Engine codes (stored, pending, permanent)</dt><dd>{count(record.engine.stored)}, {count(record.engine.pending)}, {count(record.engine.permanent)}</dd></div>
          <div><dt>Other computers found</dt><dd>{record.modules.list.length}</dd></div>
          <div><dt>Codes in them</dt><dd>{moduleCodes(record)}</dd></div>
        </dl>
        <p className="ui-label">{MODULES_NOTE[record.modules.status]} Computer names come from public lists and are not verified on a car.</p>
        {record.errors.map((e, i) => <p key={i} className="ui-label">{e}</p>)}
        <div className="coder-links">
          <Button size="sm" onClick={() => copy(scanText(record, table, units, moduleRows))}>Copy all</Button>
          <Button size="sm" icon="download" onClick={() => download(`${name}.txt`, scanText(record, table, units, moduleRows), "text/plain")}>Text</Button>
          <Button size="sm" icon="download" onClick={() => download(`${name}.json`, JSON.stringify(record, null, 2), "application/json")}>Data (JSON)</Button>
        </div>
      </Panel>
      {canReport(record) ? (
        <Panel title="Car report">
          <p>One printable page of this scan: the car, date, modules found, codes worst first and the mileage if the car gave it. It is a read-only record and lists only what this scan read. Open the file in your browser and print it, or choose Save as PDF.</p>
          <label className="coder-notes">
            <span className="ui-label">Notes for the report. You type these. They are not read from the car.</span>
            <textarea className="ui-input" rows={4} maxLength={MAX_REPORT_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <div className="coder-links">
            <Button size="sm" icon="download" onClick={saveReport}>Save the car report</Button>
          </div>
        </Panel>
      ) : (
        <Panel title="Car report"><p>This scan did not finish, so there is no report for it. Scan again to make one.</p></Panel>
      )}
      <div className="coder-list">
        <Engine record={record} table={table} />
        {codesFirst(record.modules.list).map((m) => <Module key={m.address} m={m} table={table} vin={record.vin} />)}
      </div>
    </div>
  );
}
