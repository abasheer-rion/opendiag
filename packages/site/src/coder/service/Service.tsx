import { useCallback, useState } from "react";
import { Bubble, Button, IconButton, Panel } from "@opendiag/ui";
import type { ScanRecord } from "../car/index.ts";
import type { Vehicle } from "../garage/garage.ts";
import { LogDialog } from "./LogDialog.tsx";
import { readingsFor } from "./estimate.ts";
import { download } from "../../lib/download.ts";
import { readEntry, sortLog, toCsv, type LogEntry } from "./log.ts";
import { usePrefs } from "../settings/prefs.ts";
import { formatDistance, unitName } from "../settings/units.ts";
import { useRecords } from "../records/useRecords.ts";
import { localDate, readDoc } from "../records/vault.ts";

interface Props {
  car: Vehicle | undefined;
  /** How many cars are in the garage. */
  cars: number;
  scans: readonly ScanRecord[];
}

export function Service(props: Props) {
  return (
    <div className="coder-stack">
      <Log {...props} />
    </div>
  );
}

function Log({ car, cars, scans }: Props) {
  const { units } = usePrefs();
  const log = useRecords("log", readEntry);
  const docs = useRecords("docs", readDoc);
  const [logging, setLogging] = useState(false);
  const close = useCallback(() => setLogging(false), []);
  const docName = (id: string) => docs.items.find((d) => d.id === id)?.name;

  const list = sortLog(log.items);
  return (
    <section className="coder-stack" aria-labelledby="coder-log">
      <div className="coder-log-head">
        <h2 id="coder-log">My service log</h2>
        <Button size="sm" icon="download" disabled={list.length === 0} onClick={() => download(`service-log-${localDate()}.csv`, "﻿" + toCsv(list, docName, units), "text/csv")}>CSV</Button>
      </div>
      <div className="coder-svc-open">
        <Button variant="primary" icon="plus" disabled={!log.ready} onClick={() => setLogging(true)}>Log a service</Button>
      </div>
      {logging && (
        <LogDialog units={units} docs={docs.items} readings={readingsFor(car, cars, log.items, scans)} onClose={close}
          onSave={(entry) => log.put(car ? { ...entry, car: car.id } : entry)} />
      )}
      <span className="ui-label">Kept in this browser only, which can clear it. Save a CSV to keep your own copy.</span>
      {log.ready && !log.persisted && <Panel>This browser is not saving. The log lasts until you close the tab.</Panel>}
      {log.broken && <Panel>The stored log could not be read.</Panel>}
      {log.damaged > 0 && <Panel>{log.damaged} damaged {log.damaged === 1 ? "entry is" : "entries are"} not listed.</Panel>}
      {list.length > 0 && (
        <ul className="coder-list">
          {list.map((e: LogEntry) => {
            const doc = e.docId ? docs.items.find((d) => d.id === e.docId) : undefined;
            return (
              <li className="coder-doc" key={e.id}>
                <Bubble icon="wrench" size="sm" />
                <div className="coder-doc-text">
                  <h2>{e.what}</h2>
                  <span className="ui-label">{[e.date, e.km !== undefined && formatDistance(e.km, units), e.cost !== undefined && `cost ${e.cost}`].filter(Boolean).join(" · ")}</span>
                  {e.note && <p>{e.note}</p>}
                </div>
                <div className="coder-doc-actions">
                  {doc && <IconButton size={44} icon="download" label={`Download ${doc.title}`} onClick={() => download(doc.name, doc.blob)} />}
                  <IconButton size={44} icon="trash" label={`Delete ${e.what}`} onClick={() => void log.remove(e, "Entry")} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
