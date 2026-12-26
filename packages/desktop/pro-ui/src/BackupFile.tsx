// The encrypted backup file: export, preview and import. The passphrase is typed here, sent once to the main process and kept nowhere.
// The window never picks a file path: the system's own save and open dialogs do. Restoring only puts files in the backup folder.
import { useEffect, useState } from "react";
import { Badge, Button, Checkbox, EmptyState, Icon, Input, Meter, PageHeader, Panel, Tile } from "@opendiag/ui";
import type { BackupListReply, ExportReply, ImportReply, PreviewReply, ProApi } from "./bridge.ts";
import { Info } from "./bits.tsx";
import { STRENGTH, exportWhy, passphraseCheck, whenText } from "./history-rules.ts";
import "./history.css";

type Fail = (e: unknown) => void;

export function BackupFile({ api, onError }: { api: ProApi; onError: Fail }) {
  const [list, setList] = useState<BackupListReply>();
  const [vin, setVin] = useState("");
  const [withHistory, setWithHistory] = useState(true);
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<ExportReply>();
  const [prev, setPrev] = useState<PreviewReply>();
  const [imp, setImp] = useState<ImportReply>();
  const [ipass, setIpass] = useState("");
  useEffect(() => void api.backupList().then((l) => { setList(l); setVin((v) => v || l.cars.find((c) => c.connected)?.vin || l.cars[0]?.vin || ""); }, onError), [api, onError]);
  const pc = passphraseCheck(pass);
  const why = exportWhy({ vin, pass, again });
  const st = STRENGTH[pc.label];
  const run = <T,>(f: () => Promise<T>, set: (x: T) => void) => {
    setBusy(true);
    f().then(set, onError).finally(() => setBusy(false));
  };
  return (
    <div className="pro-stack">
      <PageHeader title="Backup file" description="One passphrase-locked file you can keep somewhere else." icon="backup" actions={<Info title="About the backup file"><p>The file holds your saved copies, and the car history if you tick it. It is locked with your passphrase. It never leaves this computer unless you move it.</p><p>Without the passphrase the file shows only the date, how many copies it holds and a short one-way fingerprint of the car number. Someone who already knows your car number could check it against that fingerprint. No codes and no coding data show.</p><p>If you lose the passphrase, nobody can open the file, including us. There is no recovery.</p><p>Keep the file away from this computer, for example on a USB drive or in a cloud folder. The lock is what protects it there. Keep the passphrase somewhere else, such as a password manager or on paper. Leading and trailing spaces and capital letters count, so type it exactly as you set it.</p><p>To restore on a new computer, open the backup file before you connect the car there. The car history is only added when that computer has none yet for the car.</p><p>Opening a file only puts copies back in the backup folder. It never sends anything to a car, and each copy is checked against the connected car before it is used.</p></Info>} />
      {list?.problem && <p className="hs-line alert" role="alert"><Icon name="alert" size={14} /> {list.problem}</p>}
      <Panel title="Make a backup file" icon="download">
        {list && list.cars.length === 0 && <EmptyState title="Nothing saved yet" icon="backup">Saved copies appear after a car connects or a change is made.</EmptyState>}
        {list && list.cars.length > 0 && (
          <div className="hs-form">
            <div className="pro-tiles">
              {list.cars.map((c) => (
                <button type="button" key={c.vin} className="pro-tile-btn" aria-pressed={vin === c.vin} onClick={() => setVin(c.vin)}>
                  <Tile icon="car" label={c.connected ? "Connected car" : "Car"} warn={vin !== c.vin}>{c.vin}<br /><span className="pro-muted">{c.copies} copies{c.historyRecords === null ? "" : `, ${c.historyRecords} history records`}</span></Tile>
                </button>
              ))}
            </div>
            <Checkbox checked={withHistory} onChange={setWithHistory} label="Include the car history" />
            <Input type="password" label="Passphrase" value={pass} onChange={setPass} />
            <Input type="password" label="Passphrase again" value={again} onChange={setAgain} />
            <div className="hs-meter"><Meter value={pass ? st.share : 0} label="Passphrase strength" /><p className="pro-muted" role="status"><Badge tone={st.tone === "alert" ? "alert" : st.tone === "warn" ? "warn" : "neutral"} icon={st.tone === "ok" ? "check" : "info"}>{pass ? pc.label : "Choose one"}</Badge> {pc.hint}</p></div>
            <Button variant="primary" icon="download" loading={busy} disabled={why !== ""} title={why} onClick={() => run(() => api.backupExport({ vin, history: withHistory, passphrase: pass, again }), (x) => { setOut(x); if (x.ok) { setPass(""); setAgain(""); } })}>Save the backup file</Button>
            {why && <p className="pro-muted">{why}</p>}
            {out && <p className={`hs-line ${out.ok ? "ok" : "warn"} hs-result`} role="status"><Icon name={out.ok ? "check" : "info"} size={14} /> {out.message}</p>}
          </div>
        )}
      </Panel>
      <Panel title="Open a backup file" icon="upload">
        <div className="hs-form">
          <Input type="password" label="Passphrase for the file" value={ipass} onChange={setIpass} />
          <div className="pro-row">
            <Button icon="eye" loading={busy} disabled={!ipass} onClick={() => run(() => api.backupPreview({ passphrase: ipass }), (x) => { setPrev(x); setImp(undefined); })}>Look inside</Button>
            <Button variant="primary" icon="upload" loading={busy} disabled={!ipass || !prev?.ok} onClick={() => run(() => api.backupImport({ passphrase: ipass, history: true, confirm: true }), (x) => { setImp(x); if (x.ok) setIpass(""); })}>Restore the copies</Button>
          </div>
          {prev && <p className={`hs-line ${prev.ok ? "ok" : "warn"} hs-result`} role="status">{prev.message}</p>}
          {prev?.matchesConnected === false && <p className="hs-line warn">This file is for a different car than the one connected. The copies are kept but will not be used on this car.</p>}
          {prev?.items && <ul className="hs-list">{prev.items.map((i) => <li key={i.seq}><Badge tone={i.duplicate ? "neutral" : "accent"}>{i.duplicate ? "Already here" : "New"}</Badge> {i.label} <span className="pro-muted">{whenText(i.created)}</span></li>)}</ul>}
          {imp && <p className={`hs-line ${imp.ok ? "ok" : "warn"} hs-result`} role="status">{imp.message}</p>}
        </div>
      </Panel>
    </div>
  );
}
