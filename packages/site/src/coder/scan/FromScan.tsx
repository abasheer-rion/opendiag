// The Faults pages and Overview, filled from the last scan.
import { Button, Panel } from "@opendiag/ui";
import type { ScanRecord } from "../car/index.ts";
import type { GroupId } from "../coding/catalogue.ts";
import { usePrefs } from "../settings/prefs.ts";
import { codesFirst, count, lampText, moduleCodes, moduleJob, moduleShort, NOT_REPORTED, odometerText, scanDate } from "./results.ts";
import { Faults, Freeze, moduleRows, SimulatedBadge } from "./ScanResults.tsx";
import { useCodeText } from "./useCarState.ts";
import "./car.css";

export const SCAN_PAGES: readonly GroupId[] = ["engine", "info", "permanent", "pending"];

export function ScanFaults({ group, record }: { group: GroupId; record: ScanRecord }) {
  const table = useCodeText();
  const quiet = record.modules.list.filter((m) => m.faults?.length === 0);
  const title = (m: (typeof record.modules.list)[number]) => {
    const job = moduleJob(m, moduleRows);
    return job ? `${job} (${moduleShort(m)})` : m.label;
  };
  return (
    <div className="coder-stack">
      <div className="coder-log-bar">
        <span className="ui-label">From the scan of {scanDate(record)}. Not live.</span>
        {record.simulated && <SimulatedBadge />}
        <span className="spacer" />
        <Button size="sm" href="#scan">Open the scan</Button>
      </div>
      {group === "engine" && <><Faults list={record.engine.stored} table={table} /><Panel><Freeze record={record} /></Panel></>}
      {group === "pending" && <Faults list={record.engine.pending} table={table} />}
      {group === "permanent" && <Faults list={record.engine.permanent} table={table} />}
      {group === "info" && (
        <>
          <Panel>{NOT_REPORTED}. The car does not say which codes are information entries.</Panel>
          <h2 className="coder-scan-title">Codes from other computers</h2>
          {record.modules.list.length > 0 && <p className="ui-label">Computer names come from public lists and are not verified on a car.</p>}
          {record.modules.list.length === 0 && <p className="ui-label">{NOT_REPORTED}</p>}
          {codesFirst(record.modules.list).filter((m) => m.faults?.length !== 0).map((m) => (
            <section key={m.address} className="coder-stack">
              <h3 className="coder-scan-title">{title(m)}</h3>
              <Faults list={m.faults} table={table} vin={record.vin} />
            </section>
          ))}
          {quiet.length > 0 && <p className="ui-label">No codes in: {quiet.map(title).join("; ")}.</p>}
        </>
      )}
    </div>
  );
}

export function LastScan({ record }: { record: ScanRecord }) {
  const { units } = usePrefs();
  return (
    <Panel icon="clock" title={`Last scan, ${scanDate(record)}`} actions={record.simulated ? <SimulatedBadge /> : undefined}>
      <dl className="coder-kv">
        <div><dt>VIN</dt><dd>{record.vin ?? NOT_REPORTED}</dd></div>
        <div><dt>Odometer</dt><dd>{odometerText(record, units)}</dd></div>
        <div><dt>Engine warning light</dt><dd>{lampText(record)}</dd></div>
        <div><dt>Engine stored codes</dt><dd>{count(record.engine.stored)}</dd></div>
        <div><dt>Codes in other computers</dt><dd>{moduleCodes(record)}</dd></div>
      </dl>
      <div className="coder-links"><Button size="sm" href="#scan">Open the scan</Button></div>
    </Panel>
  );
}
