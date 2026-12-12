import { useEffect, useRef, useState } from "react";
import { Badge, Button, Dialog, IconButton, Panel, SearchInput, Select, toast } from "@opendiag/ui";
import { download } from "./download.ts";
import { readEntry } from "./log.ts";
import { useRecords } from "./useRecords.ts";
import { MAX_FILE, MAX_TOTAL, TAGS, exportVault, faultReport, formatSize, isDate, localDate, makeDoc, readDoc, refuse, searchDocs, viewKind, type Doc, type Tag } from "./vault.ts";
import { SIM_VIN } from "./vin.ts";

const TEXT_LIMIT = 200 * 1024;

export function Documents() {
  const docs = useRecords("docs", readDoc);
  const log = useRecords("log", readEntry);
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState<Doc>();
  const [view, setView] = useState<Doc>();
  const [gone, setGone] = useState<Doc>();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // A file dropped beside the box must not replace the page.
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  const room = (doc: Doc) => (have: Doc[]) => refuse({ name: doc.name, size: doc.blob.size }, have);

  const add = async (files: readonly File[]) => {
    for (const file of files) {
      // Empty or oversized files are turned away before they are read.
      const why = refuse(file, []);
      if (why) {
        toast(why, { ms: 8000 });
        continue;
      }
      let doc: Doc;
      try {
        // Read it now, so a folder or an unreadable file fails here and not later.
        doc = makeDoc(file.name, new Blob([await file.arrayBuffer()]));
      } catch {
        toast("That file could not be read.");
        continue;
      }
      const r = await docs.add(doc, room(doc));
      if (r === "failed") break;
      if (r === "refused") continue;
      if (files.length === 1) setEdit(doc);
      else toast(`Added ${doc.name}`);
    }
  };

  const saveReport = async () => {
    const text = new Blob([faultReport(SIM_VIN)]);
    const doc = { ...makeDoc(`simulated-fault-report-${localDate()}.txt`, text, new Date(), "Error report"), title: "Simulated fault report" };
    if ((await docs.add(doc, room(doc))) === "added") toast("Fault report saved");
  };

  const shown = searchDocs(docs.items, query);
  const used = docs.items.reduce((n, d) => n + d.blob.size, 0);

  return (
    <div className="coder-stack">
      <div
        className={`coder-drop ${over ? "over" : ""}`.trim()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files]); }}
      >
        <p><strong>Drop files here</strong> <span className="ui-label">Logs, reports, PDFs, pictures, text. Up to {formatSize(MAX_FILE)} each.</span></p>
        <div className="coder-links">
          <Button variant="primary" icon="upload" disabled={!docs.ready} onClick={() => input.current?.click()}>Add files</Button>
          <Button icon="report" disabled={!docs.ready} onClick={() => void saveReport()}>Save current fault report</Button>
        </div>
        <input ref={input} type="file" multiple hidden aria-label="Add files" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void add(f); }} />
      </div>

      {docs.ready && !docs.persisted && <Panel>This browser is not saving. Files last until you close the tab.</Panel>}
      {docs.broken && <Panel>The stored files could not be read.</Panel>}
      {docs.damaged > 0 && <Panel>{docs.damaged} damaged {docs.damaged === 1 ? "entry is" : "entries are"} not listed.</Panel>}

      <div className="coder-tools">
        <SearchInput value={query} onChange={setQuery} placeholder="Search documents" />
        <Button
          icon="download"
          disabled={docs.items.length + log.items.length === 0}
          onClick={async () => {
            try {
              download(`opendiag-vault-${localDate()}.json`, await exportVault(docs.items, log.items), "application/json");
            } catch {
              toast("Could not build the export.");
            }
          }}
        >
          Export all
        </Button>
      </div>

      {docs.ready && shown.length === 0 && <Panel>{docs.items.length === 0 ? "No files yet." : "Nothing matches."}</Panel>}
      {shown.length > 0 && (
        <ul className="coder-list">
          {shown.map((d) => (
            <li className="coder-doc" key={d.id}>
              <div className="coder-doc-text">
                <h2>{d.title}</h2>
                <span className="ui-label">{d.date} · {formatSize(d.blob.size)}{d.title === d.name ? "" : ` · ${d.name}`}</span>
                {d.note && <p>{d.note}</p>}
              </div>
              <Badge>{d.tag}</Badge>
              <div className="coder-doc-actions">
                {viewKind(d.name).kind !== "none" && <IconButton size={44} icon="eye" label={`Open ${d.title}`} onClick={() => setView(d)} />}
                <IconButton size={44} icon="download" label={`Download ${d.title}`} onClick={() => download(d.name, d.blob)} />
                <IconButton size={44} icon="pencil" label={`Edit ${d.title}`} onClick={() => setEdit(d)} />
                <IconButton size={44} icon="trash" label={`Delete ${d.title}`} onClick={() => setGone(d)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="ui-label">{formatSize(used)} of {formatSize(MAX_TOTAL)} used. Kept in this browser only, never uploaded. The browser can still clear it, so keep your own copies. An export cannot be loaded back yet.</p>

      {edit && <EditDoc key={edit.id} doc={edit} onClose={() => setEdit(undefined)} onSave={async (d) => { if (await docs.put(d)) setEdit(undefined); }} />}
      {view && <ViewDoc key={view.id} doc={view} onClose={() => setView(undefined)} />}
      <Dialog
        open={gone !== undefined}
        onClose={() => setGone(undefined)}
        title="Delete this file?"
        footer={
          <>
            <Button variant="tertiary" onClick={() => setGone(undefined)}>Cancel</Button>
            <Button variant="primary" onClick={() => { const d = gone!; setGone(undefined); void docs.remove(d, "File", room(d)); }}>Delete</Button>
          </>
        }
      >
        <p>{gone?.title}</p>
      </Dialog>
    </div>
  );
}

function EditDoc({ doc, onClose, onSave }: { doc: Doc; onClose: () => void; onSave: (d: Doc) => void }) {
  const [d, setD] = useState(doc);
  const set = (patch: Partial<Doc>) => setD((x) => ({ ...x, ...patch }));
  return (
    <Dialog
      open
      onClose={onClose}
      title="File details"
      footer={
        <>
          <Button variant="tertiary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!isDate(d.date)} onClick={() => onSave({ ...d, title: d.title.trim() || d.name })}>Save</Button>
        </>
      }
    >
      <div className="coder-form">
        <label><span>Title</span><input className="ui-input" value={d.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} /></label>
        <label><span>Date</span><input className="ui-input" type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} /></label>
        <div><span>Tag</span><Select label="Tag" value={d.tag} onChange={(v) => set({ tag: v as Tag })} options={TAGS.map((t) => [t, t] as const)} /></div>
        <label className="wide"><span>Note</span><textarea className="ui-input" rows={3} value={d.note} maxLength={1000} onChange={(e) => set({ note: e.target.value })} /></label>
      </div>
    </Dialog>
  );
}

/** A picture, or the file's text as text. Markup is shown as source and never run. */
function ViewDoc({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const kind = viewKind(doc.name);
  const [url, setUrl] = useState<string>();
  const [text, setText] = useState<string>();
  useEffect(() => {
    let live = true;
    let made: string | undefined;
    if (kind.kind === "image") setUrl((made = URL.createObjectURL(new Blob([doc.blob], { type: kind.type }))));
    else doc.blob.slice(0, TEXT_LIMIT).text().then((t) => live && setText(t), () => live && setText("This file could not be read."));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);
  return (
    <Dialog open onClose={onClose} title={doc.title} width={760} footer={<Button icon="download" onClick={() => download(doc.name, doc.blob)}>Download</Button>}>
      {url && <img className="coder-preview-img" src={url} alt={doc.title} />}
      {text !== undefined && <pre className="coder-preview-text" tabIndex={0}>{text}</pre>}
      {kind.kind === "text" && doc.blob.size > TEXT_LIMIT && <p className="ui-label">Only the start is shown. Download for the rest.</p>}
    </Dialog>
  );
}
