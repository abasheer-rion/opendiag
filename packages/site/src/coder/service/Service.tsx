import { useState } from "react";
import { Button, IconButton, Panel, Select } from "@opendiag/ui";
import { download } from "../../lib/download.ts";
import { checkEntry, readEntry, sortLog, toCsv, type LogEntry, type LogForm } from "./log.ts";
import { usePrefs } from "../settings/prefs.ts";
import { formatDistance, unitName } from "../settings/units.ts";
import { useRecords } from "../records/useRecords.ts";
import { localDate, newId, readDoc } from "../records/vault.ts";

const blank = (): LogForm => ({ date: localDate(), km: "", what: "", cost: "", note: "", docId: "" });

export function Service() {
  return (
    <div className="coder-stack">
      <Log />
    </div>
  );
}

function Log() {
  const { units } = usePrefs();
  const log = useRecords("log", readEntry);
  const docs = useRecords("docs", readDoc);
  const [form, setForm] = useState<LogForm>(blank);
  const [error, setError] = useState("");
  const set = (patch: Partial<LogForm>) => setForm((f) => ({ ...f, ...patch }));
  const docName = (id: string) => docs.items.find((d) => d.id === id)?.name;
  const field = (key: "date" | "km" | "what" | "cost" | "note", label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = false) => (
    <label className={wide ? "wide" : ""}><span>{label}</span><input className="ui-input" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} {...extra} /></label>
  );

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = checkEntry(form, newId(), units);
    if ("error" in r) return setError(r.error);
    setError("");
    if (await log.put(r.entry)) setForm(blank());
  };

  const list = sortLog(log.items);
  return (
    <section className="coder-stack" aria-labelledby="coder-log">
      <div className="coder-log-head">
        <h2 id="coder-log">My service log</h2>
        <Button size="sm" icon="download" disabled={list.length === 0} onClick={() => download(`service-log-${localDate()}.csv`, "﻿" + toCsv(list, docName, units), "text/csv")}>CSV</Button>
      </div>
      <span className="ui-label">Kept in this browser only, which can clear it. Save a CSV to keep your own copy.</span>
      {log.ready && !log.persisted && <Panel>This browser is not saving. The log lasts until you close the tab.</Panel>}
      {log.broken && <Panel>The stored log could not be read.</Panel>}
      {log.damaged > 0 && <Panel>{log.damaged} damaged {log.damaged === 1 ? "entry is" : "entries are"} not listed.</Panel>}
      {/* noValidate: the message below says what is wrong. */}
      <form className="coder-form coder-panel" noValidate onSubmit={(e) => void add(e)}>
        {field("what", "What was done", { maxLength: 120, placeholder: "Oil and filter change" }, true)}
        {field("date", "Date", { type: "date" })}
        {field("km", `Mileage (${unitName("km", units)})`, { inputMode: "numeric" })}
        {field("cost", "Cost", { inputMode: "decimal" })}
        <div>
          <span>Vault file</span>
          <Select label="Vault file" value={form.docId} onChange={(v) => set({ docId: v })} options={[["", "None"], ...docs.items.map((d) => [d.id, d.title] as const)]} />
        </div>
        {field("note", "Note", { maxLength: 1000 }, true)}
        <div className="wide coder-form-foot">
          <Button type="submit" variant="primary" icon="plus" disabled={!log.ready}>Add to log</Button>
          <span role="alert">{error}</span>
        </div>
      </form>
      {list.length > 0 && (
        <ul className="coder-list">
          {list.map((e: LogEntry) => {
            const doc = e.docId ? docs.items.find((d) => d.id === e.docId) : undefined;
            return (
              <li className="coder-doc" key={e.id}>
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
