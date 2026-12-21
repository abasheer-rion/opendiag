// The screens. Each one reads through the connection (a DiagSource) and only reads.
import { useState } from "react";
import type { ReactNode } from "react";
import { Dialog, Badge, Button, Checkbox, DataTable, Grid, KeyValues, Kbd, Panel, Segmented, SettingsRow, Stat, Status, Text, toast } from "@opendiag/ui";
import type { Column } from "@opendiag/ui";
import { MODULE_NAME_NOTE } from "./data/core.ts";
import type { Backup } from "./data/core.ts";
import type { AdapterInfo, DoctorResult, FoundAdapter, OpenDiagApi } from "./data/bridge.ts";
import { connectDesktop, findAdapters, listAdapters, runDoctor } from "./data/desktop-source.ts";
import { plainError } from "./data/errors.ts";
import { createHelperApi } from "./data/helper-source.ts";
import { SimSession, backupLabel } from "./data/session.ts";
import type { BackupCheck, Comparison, FaultRow, ModuleRow, ScanProgress } from "./data/session.ts";
import type { DiagSource } from "./data/source.ts";
import { Load, Note, Page, ScanBar, useLoad } from "./bits.tsx";
import type { Loaded } from "./bits.tsx";
import { hex, moduleState, shortName, withFaults } from "./screen.ts";
import type { Screen } from "./screen.ts";

export interface Nav {
  go: (s: Screen) => void;
  back: (() => void) | undefined;
}

/** What the scan found, kept while the person moves between screens. */
export interface Scan {
  mods: Loaded<ModuleRow[]>;
  progress: ScanProgress | undefined;
}

const AMBIENT = ["Off", "Standard", "Extended"];
const CLEAR_NOTE = "Clearing faults is not available. This build only reads.";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const FAULT_INFO = (
  <>
    <p>Meanings are ours or imported from an open list. Open a fault to see which. Generic codes can differ by make.</p>
    <p>Permanent codes are emissions codes that no tool can erase. The car drops them after its own checks pass.</p>
    <p>{CLEAR_NOTE}</p>
  </>
);

/** A scan result, or the progress bar while it runs. */
function ScanLoad({ scan, partial, children }: { scan: Scan; partial?: boolean; children: (rows: ModuleRow[]) => ReactNode }) {
  if (scan.mods.data === undefined && !scan.mods.error) {
    const early = partial ? scan.progress?.rows : undefined;
    return (
      <>
        <ScanBar p={scan.progress} />
        {early && early.length > 0 && children(early)}
      </>
    );
  }
  return <Load s={scan.mods}>{children}</Load>;
}

function StateStatus({ m }: { m: Pick<ModuleRow, "faultCount" | "faultsUnreadable" | "skipped"> }) {
  const st = moduleState(m);
  return <Status value={st.word} tone={st.tone} />;
}

const moduleColumns = (): Column<ModuleRow>[] => [
  { key: "name", header: "Module", sort: (m) => m.name.toLowerCase(), render: (m) => shortName(m.name) },
  { key: "address", header: "Address", sort: (m) => m.address, render: (m) => <span className="ui-mono">0x{hex(m.address)}</span> },
  { key: "state", header: "Faults", align: "right", sort: (m) => (m.faultsUnreadable ? 1e6 : m.faultCount), render: (m) => <StateStatus m={m} /> },
];

export function Home({ s, scan, go }: { s: DiagSource; scan: Scan } & Pick<Nav, "go">) {
  // While scanning, what has been read so far (from a car seen before).
  const rows = scan.mods.data ?? (scan.progress?.rows?.length ? scan.progress.rows : undefined);
  const totalFaults = rows?.reduce((n, m) => n + m.faultCount, 0);
  const bad = rows ? withFaults(rows) : [];
  const scanning = scan.mods.data === undefined && !scan.mods.error;
  return (
    <Page
      title="Car"
      info={
        <>
          <p>{s.kind === "enet" ? `Connected through ${s.label}.` : "SIMULATED: a pretend car. No car is connected."}</p>
          <p>This build only reads. Press Cmd+K to search.</p>
        </>
      }
    >
      {scanning && <ScanBar p={scan.progress} />}
      {scan.mods.error && <Note tone="bad">Could not read: {scan.mods.error}</Note>}
      <Grid cols={3}>
        <Panel><Stat label={scanning && rows ? "Faults so far" : "Faults"} value={totalFaults ?? "..."} sub={rows ? (bad.length ? `in ${bad.length} ${bad.length === 1 ? "module" : "modules"}` : undefined) : undefined} /></Panel>
        <Panel><Stat label={scanning && rows ? "Modules so far" : "Modules"} value={rows?.length ?? "..."} /></Panel>
        <Panel><Stat label="Adapter" value={s.kind === "enet" ? "ENET" : "SIMULATED"} /></Panel>
      </Grid>
      {rows && (!scanning || bad.length > 0) && (
        <Panel title="Faults" flush actions={bad.length ? <Button size="sm" variant="tertiary" iconRight="arrowRight" onClick={() => go({ name: "faults" })}>All faults</Button> : undefined}>
          <DataTable
            rows={bad}
            rowKey={(m) => String(m.address)}
            columns={moduleColumns()}
            initialSort={{ key: "state", dir: "desc" }}
            onRowClick={(m) => go({ name: "module", mod: m, from: "faults" })}
            empty={<Status value="No faults" tone="ok" />}
            caption="Modules with faults"
          />
        </Panel>
      )}
    </Page>
  );
}

export function Vehicle({ s, back }: { s: DiagSource; back: Nav["back"] }) {
  const vin = useLoad(() => s.readVin(), [s]);
  const facts = useLoad(() => s.vinFacts(), [s]);
  const order = useLoad(() => s.order(), [s]);
  const o = order.data;
  return (
    <Page
      title="Vehicle"
      back={back}
      info={
        <>
          <p>Decoded facts come from the VIN, on this device. Build is a code, not the production day.</p>
          {o?.ok && <p>{o.summary.origin} {o.summary.layoutNote}</p>}
          {o?.ok && o.summary.notes.length > 0 && <p>{o.summary.notes.join(" ")}</p>}
        </>
      }
    >
      <Panel title="Car">
        <KeyValues cols={2} items={[["VIN", <span className="ui-mono">{vin.error ? "unreadable" : (vin.data ?? "...")}</span>], ["Adapter", s.label]]} />
        {vin.error && <Note tone="bad">Could not read the VIN: {vin.error}</Note>}
      </Panel>
      <Panel title="Decoded">
        <Load s={facts}>
          {(rows) => (
            <KeyValues cols={3} items={rows.map((r) => [r.label, <>{r.value}{r.sub && <Text as="div" size="xs" tone="muted">{r.sub}</Text>}</>] as const)} />
          )}
        </Load>
      </Panel>
      <Panel title="Order">
        <Load s={order}>
          {(r) =>
            !r.ok ? (
              <Text tone="secondary">{r.reason}</Text>
            ) : (
              <>
                <KeyValues
                  cols={3}
                  items={[
                    ["Build", <span className="ui-mono">{r.summary.build}</span>],
                    ["Type key", <span className="ui-mono">{r.summary.typeKey}</span>],
                    ["Chassis", r.summary.chassis.length === 0 ? "none" : r.summary.chassis.map((c) => c.code).join(", ")],
                  ]}
                />
                {r.summary.chassis.map((c) => (
                  <Text key={c.code} size="sm" tone="muted">{c.code}: {c.models}, {c.years}. {c.basis.join(". ")}.</Text>
                ))}
              </>
            )
          }
        </Load>
      </Panel>
      {o?.ok && (
        <Panel title="Options" flush>
          <DataTable
            rows={o.summary.options}
            rowKey={(x) => x.code}
            dense
            columns={[
              { key: "code", header: "Code", sort: (x) => x.code, render: (x) => <span className="ui-mono">{x.code}</span> },
              { key: "text", header: "Option", sort: (x) => x.text, render: (x) => x.text },
            ]}
            initialSort={{ key: "code", dir: "asc" }}
            empty="No options listed."
          />
        </Panel>
      )}
    </Page>
  );
}

export function Modules({ s, scan, go, back, onRescan }: { s: DiagSource; scan: Scan; onRescan: () => void } & Nav) {
  const [picking, setPicking] = useState<ReadonlySet<number>>();
  const failed = (e: unknown) => toast(plainError(e));
  const open = () => s.choose!.skipped().then((list) => setPicking(new Set(list)), failed);
  const save = () =>
    s.choose!.setSkipped([...picking!]).then(() => {
      setPicking(undefined);
      onRescan();
    }, failed);
  const all = scan.mods.data ?? [];
  const tick = (address: number) => {
    const next = new Set(picking);
    if (!next.delete(address)) next.add(address);
    setPicking(next);
  };
  return (
    <Page
      title="Modules"
      back={back}
      actions={s.choose && <Button size="sm" icon="list" disabled={scan.mods.data === undefined} onClick={() => void open()}>Choose modules</Button>}
      info={
        <>
          <p>{MODULE_NAME_NOTE}</p>
          {s.choose && <p>This car's modules are remembered on this computer, so their faults show sooner next time.</p>}
        </>
      }
    >
      <ScanLoad scan={scan} partial>
        {(rows) => (
          <Panel flush>
            <DataTable rows={rows} rowKey={(m) => String(m.address)} columns={moduleColumns()} initialSort={{ key: "address", dir: "asc" }} onRowClick={(m) => go({ name: "module", mod: m })} caption="Modules that answered" empty="No modules answered." />
          </Panel>
        )}
      </ScanLoad>
      <Dialog
        open={picking !== undefined}
        onClose={() => setPicking(undefined)}
        title="Modules to read"
        width={520}
        footer={<Button variant="primary" onClick={() => void save()}>Save and scan again</Button>}
      >
        {all.map((m) => (
          <div key={m.address}>
            <Checkbox checked={!picking?.has(m.address)} onChange={() => tick(m.address)} label={`${shortName(m.name)} · 0x${hex(m.address)}`} />
          </div>
        ))}
      </Dialog>
    </Page>
  );
}

const faultColumns = (): Column<FaultRow>[] => [
  { key: "code", header: "Code", width: 120, sort: (f) => f.code, render: (f) => <span className="ui-mono">{f.code}</span> },
  { key: "meaning", header: "Meaning", sort: (f) => f.info?.meaning ?? "", render: (f) => f.info?.meaning ?? "No description" },
  { key: "kind", header: "State", width: 120, align: "right", sort: (f) => f.kind, render: (f) => <Badge tone={f.kind === "stored" ? "warn" : "neutral"} icon={f.kind === "stored" ? "alert" : undefined}>{cap(f.kind)}</Badge> },
];

function FaultTable({ s, mod, go }: { s: DiagSource; mod: ModuleRow; go: Nav["go"] }) {
  const faults = useLoad(() => s.faults(mod.address), [s, mod]);
  return <Load s={faults}>{(rows) => <FaultRows rows={rows} mod={mod} go={go} />}</Load>;
}

function FaultRows({ rows, mod, go }: { rows: FaultRow[]; mod: ModuleRow; go: Nav["go"] }) {
  return <DataTable rows={rows} rowKey={(f) => f.code} fixed columns={faultColumns()} initialSort={{ key: "code", dir: "asc" }} onRowClick={(f) => go({ name: "fault", mod, fault: f })} empty={<Status value="No faults" tone="ok" />} caption={`Faults in ${mod.name}`} />;
}

type FaultKind = FaultRow["kind"];

/** One of stored, pending or permanent at a time, so the three are never mixed. */
function FaultsByKind({ s, rows, go }: { s: DiagSource; rows: ModuleRow[]; go: Nav["go"] }) {
  const [kind, setKind] = useState<FaultKind>("stored");
  const bad = withFaults(rows);
  const loaded = useLoad(async () => {
    const lists = await Promise.all(bad.map(async (m) => ({ m, faults: m.faultsUnreadable ? [] : await s.faults(m.address) })));
    return { lists, permanent: await s.permanent?.() };
  }, [s, rows]);
  return (
    <>
      <Segmented label="Fault list" value={kind} onChange={setKind} options={[["stored", "Stored"], ["pending", "Pending"], ["permanent", "Permanent"]]} />
      <Load s={loaded}>
        {({ lists, permanent }) => {
          if (kind === "permanent") {
            const engine = rows.find((m) => m.address === permanent?.[0]?.address);
            if (!permanent) return <Panel><Status value="Not read by this build" tone="neutral" /></Panel>;
            if (!engine) return <Panel><Status value="No permanent codes" tone="ok" /></Panel>;
            return <Panel title={shortName(engine.name)} flush><FaultRows rows={permanent} mod={engine} go={go} /></Panel>;
          }
          const shown = lists.map(({ m, faults }) => ({ m, faults: faults.filter((f) => f.kind === kind) })).filter((x) => x.faults.length > 0 || x.m.faultsUnreadable);
          const left = rows.filter((m) => m.skipped).length;
          const note = left > 0 ? <Note>{left} {left === 1 ? "module was" : "modules were"} unticked and not read.</Note> : null;
          if (shown.length === 0) return <Panel>{note ?? <Status value={`No ${kind} faults`} tone="ok" />}{note && <p>No {kind} faults in the others.</p>}</Panel>;
          return (
            <>
              {shown.map(({ m, faults }) => (
                <Panel key={m.address} title={shortName(m.name)} flush actions={<Button size="sm" variant="tertiary" iconRight="arrowRight" onClick={() => go({ name: "module", mod: m, from: "faults" })}>Module</Button>}>
                  {m.faultsUnreadable ? <div className="app-pad"><Status value="Unreadable" tone="alert" /></div> : <FaultRows rows={faults} mod={m} go={go} />}
                </Panel>
              ))}
            </>
          );
        }}
      </Load>
    </>
  );
}

export function Faults({ s, scan, go, back }: { s: DiagSource; scan: Scan } & Nav) {
  return (
    <Page title="Faults" back={back} info={FAULT_INFO}>
      <ScanLoad scan={scan}>{(rows) => <FaultsByKind s={s} rows={rows} go={go} />}</ScanLoad>
    </Page>
  );
}

export function ModuleScreen({ s, mod, go, back }: { s: DiagSource; mod: ModuleRow } & Nav) {
  return (
    <Page
      title={shortName(mod.name)}
      back={back}
      info={FAULT_INFO}
      description={`0x${hex(mod.address)}`}
      actions={s.caps.settings ? <Button size="sm" icon="eye" onClick={() => go({ name: "settings", mod })}>Read coding</Button> : undefined}
    >
      <Panel flush title="Faults">
        <FaultTable s={s} mod={mod} go={go} />
      </Panel>
    </Page>
  );
}

export function FaultDetail({ s, mod, fault, back }: { s: DiagSource; mod: ModuleRow; fault: FaultRow } & Pick<Nav, "back">) {
  const frozen = useLoad(() => s.freezeFrame(fault.address, fault.code), [s, fault]);
  const f = fault.info;
  return (
    <Page
      title={fault.code}
      back={back}
      description={f?.meaning ?? "No description"}
      info={
        <>
          <p>{!f ? "This code is not in our fault data yet." : f.source === "caruspex" ? "The meaning is imported from the open Caruspex list (MIT). Low confidence means one source." : "The meaning is in our own words, from our own fault data."}</p>
          <p>Pending means seen but not confirmed. Stored means confirmed and kept in the module.</p>
          <p>{CLEAR_NOTE} Nothing here can hide a fault or switch off a warning lamp.</p>
        </>
      }
    >
      <Panel>
        <KeyValues
          cols={3}
          items={[
            ["Module", mod.name],
            ["State", <Badge tone={fault.kind === "stored" ? "warn" : "neutral"} icon={fault.kind === "stored" ? "alert" : undefined}>{cap(fault.kind)}</Badge>],
            ...(f ? [["Confidence", `${f.confidence}${f.reviewed ? "" : ", unchecked"}`] as const] : []),
          ]}
        />
      </Panel>
      <Panel title="Module said">
        <KeyValues
          cols={2}
          items={[
            ["Status", fault.statusLines.length ? fault.statusLines.map((l) => <div key={l}>{l}</div>) : "none"],
            ["Bytes", <span className="ui-mono">{fault.rawHex}</span>],
          ]}
        />
      </Panel>
      <Load s={frozen}>
        {(rows) =>
          rows.length === 0 ? null : (
            <Panel title="Freeze frame" flush>
              <DataTable rows={rows} rowKey={(r) => r.name} dense columns={[{ key: "name", header: "Reading", render: (r) => r.name }, { key: "value", header: "Value", align: "right", render: (r) => r.value }]} />
            </Panel>
          )
        }
      </Load>
    </Page>
  );
}

export function Readiness({ s, back }: { s: SimSession } & Pick<Nav, "back">) {
  const r = useLoad(() => s.readiness(), [s]);
  return (
    <Page
      title="Ready"
      back={back}
      info={
        <>
          <p>Engine self-checks since codes were last cleared. Open usually needs more driving.</p>
        </>
      }
    >
      <Load s={r}>
        {(x) => (
          <>
            <Grid cols={2}>
              <Panel><Stat label="Warning lamp" value={<Status value={x.lampOn ? "On" : "Off"} tone={x.lampOn ? "warn" : "ok"} />} /></Panel>
              <Panel><Stat label="Stored faults" value={x.storedFaultCount} /></Panel>
            </Grid>
            <Panel title="Checks" flush>
              <DataTable
                rows={x.monitors}
                rowKey={(m) => m.name}
                columns={[
                  { key: "name", header: "Check", sort: (m) => m.name, render: (m) => m.name },
                  { key: "state", header: "State", align: "right", sort: (m) => m.state, render: (m) => <Status value={m.state === "complete" ? "Done" : "Open"} tone={m.state === "complete" ? "ok" : "warn"} /> },
                ]}
                initialSort={{ key: "name", dir: "asc" }}
              />
            </Panel>
          </>
        )}
      </Load>
    </Page>
  );
}

export function Coding({ s, mod, back }: { s: SimSession; mod: ModuleRow } & Pick<Nav, "back">) {
  const rows = useLoad(() => s.settings(mod.address), [s, mod]);
  return (
    <Page
      title="Coding"
      back={back}
      description={mod.name}
      info={
        <>
          <p>Read only. The demo pack is made up for the simulator and means nothing on a real car.</p>
        </>
      }
    >
      <Load s={rows}>
        {(r) =>
          r === null ? (
            <Panel><Text tone="secondary">None</Text></Panel>
          ) : (
            <Panel flush>
              <DataTable
                rows={r}
                rowKey={(x) => x.label}
                columns={[
                  { key: "label", header: "Setting", render: (x) => x.label },
                  { key: "value", header: "Value", align: "right", render: (x) => <>{x.value}{x.checksumOk === false && <> <Badge tone="warn" icon="alert">Checksum does not match</Badge></>}</> },
                ]}
              />
            </Panel>
          )
        }
      </Load>
    </Page>
  );
}

export function Backups({ s, go, back }: { s: SimSession } & Nav) {
  const [, redraw] = useState(0);
  const [picked, setPicked] = useState<number[]>([]);
  const [err, setErr] = useState<string>();
  const [check, setCheck] = useState<BackupCheck>();
  const toggle = (i: number) => setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].slice(-2)));
  const make = async () => {
    try {
      setErr(undefined);
      await s.makeBackup();
      redraw((n) => n + 1);
      toast("Backup made");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const [ia, ib] = picked;
  const a = ia === undefined ? undefined : s.backups[ia];
  const b = ib === undefined ? undefined : s.backups[ib];
  const verify = async () => {
    if (!a) return;
    try {
      setErr(undefined);
      setCheck(await s.verifyBackup(a));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const nextAmbient = (s.ambientValue + 1) % AMBIENT.length;
  const rows = s.backups.map((x, i) => ({ x, i }));
  return (
    <Page
      title="Backups"
      back={back}
      info={
        <>
          <p>Tick two to compare, one to verify. Backups are lost on reload.</p>
          <p>Ambient is simulator only. It pretends the car's own menu changed.</p>
        </>
      }
      actions={
        <>
          <Button variant="secondary" size="sm" disabled={!a} onClick={verify}>Verify</Button>
          <Button variant="secondary" size="sm" disabled={!(a && b)} onClick={() => a && b && go({ name: "compare", a, b })}>Compare</Button>
          <Button variant="primary" size="sm" icon="plus" onClick={make}>New</Button>
        </>
      }
    >
      <Panel flush>
        <DataTable
          rows={rows}
          rowKey={(r) => r.x.txn_id}
          columns={[
            { key: "pick", header: "Backup", render: (r) => <Checkbox checked={picked.includes(r.i)} onChange={() => toggle(r.i)} label={backupLabel(r.x)} /> },
            { key: "state", header: "State", align: "right", render: (r) => <Status value={r.x.verified ? "Verified" : "Unverified"} tone={r.x.verified ? "ok" : "warn"} /> },
          ]}
          empty="None yet"
        />
      </Panel>
      {check && (
        <Panel title="Check">
          <KeyValues cols={2} items={[["File intact", <Status value={check.hashOk ? "Yes" : "No"} tone={check.hashOk ? "ok" : "alert"} />], ["Car unchanged", <Status value={check.matchesCar ? "Yes" : "Changed"} tone={check.matchesCar ? "ok" : "warn"} />]]} />
        </Panel>
      )}
      {err && <Note tone="bad">{err}</Note>}
      <Panel>
        <SettingsRow label="Ambient">
          <Button
            size="sm"
            onClick={() => {
              s.simulateAmbient(nextAmbient);
              redraw((n) => n + 1);
            }}
          >
            {AMBIENT[s.ambientValue]}
          </Button>
        </SettingsRow>
      </Panel>
    </Page>
  );
}

const h2 = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

export function diffText(c: Comparison): string {
  return c.diffs
    .map((d) => {
      const head = `Block 0x${d.did.toString(16).toUpperCase()}`;
      if (d.status === "same") return `${head}: identical`;
      if (d.status !== "changed") return `${head}: ${d.status.replace(/_/g, " ")}`;
      const rows = d.changes.map((x) => `  ${String(x.offset).padEnd(8)}${h2(x.before)}   ${h2(x.after)}`);
      return [`${head} (${d.lengthA} bytes)`, "", "  offset  was  now", ...rows, "", `${d.changes.length} bytes differ.`].join("\n");
    })
    .join("\n\n");
}

export function Compare({ s, a, b, back }: { s: SimSession; a: Backup; b: Backup } & Pick<Nav, "back">) {
  const c = s.compare(a, b);
  return (
    <Page title="Compare" back={back} >
      <Panel title="Settings" flush>
        <DataTable
          rows={c.settings}
          rowKey={(x) => x.label}
          columns={[
            { key: "label", header: "Setting", render: (x) => x.label },
            { key: "before", header: "Before", align: "right", render: (x) => x.before },
            { key: "after", header: "After", align: "right", render: (x) => x.after },
          ]}
          empty="No changes"
        />
      </Panel>
      <Panel title="Bytes"><pre>{diffText(c)}</pre></Panel>
    </Page>
  );
}

// Browser ENET: pair with the local helper on this PC, then the normal connect flow.
export function BrowserConnect({ onApi, onSource }: { go?: Nav["go"]; onApi: (api: OpenDiagApi) => void; onSource: (s: DiagSource) => void }) {
  const [code, setCode] = useState("");
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<string>();
  const connect = async (manual: boolean) => {
    setErr(undefined); setBusy(manual ? "manual" : "auto");
    try {
      const api = createHelperApi({ token: code });
      await listAdapters(api); // proves the pairing code before touching the car
      const src = await connectDesktop(api, manual ? { adapter: "enet", host: host.trim(), port: 6801 } : { adapter: "enet", port: 6801 });
      onApi(api); onSource(src);
    } catch (e) { setErr(plainError(e, "connect")); } finally { setBusy(undefined); }
  };
  return (
    <Page title="Connect" info={<>
      <p>ENET in the browser needs the small OpenDiag helper running on this PC: browsers cannot open the cable's network sockets themselves.</p>
      <p>Run <span className="ui-mono">opendiag helper</span>, keep that window open, and paste its pairing code here. The helper only listens on this computer and only reads.</p>
    </>}>
      <Grid cols={2}>
        <Panel title="ENET cable or WiFi (real car)">
          <form className="app-form" onSubmit={(ev) => { ev.preventDefault(); void connect(false); }}>
            <label className="ui-field"><span className="ui-field-label">Pairing code from the helper</span>
              <input className="ui-input" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Paste the code" /></label>
            <Button variant="primary" type="submit" loading={busy === "auto"} disabled={busy !== undefined}>Pair and find ENET</Button>
          </form>
          <form className="app-form" onSubmit={(ev) => { ev.preventDefault(); void connect(true); }}>
            <label className="ui-field"><span className="ui-field-label">Adapter address (only if you know it)</span>
              <input className="ui-input" value={host} onChange={(e) => setHost(e.target.value)} placeholder="169.254.1.1 or 192.168.0.10" inputMode="decimal" autoComplete="off" spellCheck={false} /></label>
            <Button type="submit" loading={busy === "manual"} disabled={busy !== undefined || host.trim() === ""}>Pair and connect to this address</Button>
          </form>
          {err && <Note tone="bad">{err}</Note>}
        </Panel>
        <Panel title="SIMULATED (no car)">
          <SettingsRow label="Demo car"><Button size="sm" disabled={busy !== undefined} onClick={() => onSource(new SimSession())}>Connect</Button></SettingsRow>
          <Text tone="secondary">Scan, faults and live data on a pretend car, for trying the screens without a car.</Text>
        </Panel>
      </Grid>
    </Page>
  );
}

// Desktop app only: choosing an adapter and the connection check -------------------------------

export function DesktopConnect({ bridge, go, onSource }: { bridge: OpenDiagApi; go: Nav["go"]; onSource: (s: DiagSource) => void }) {
  const adapters = useLoad(() => listAdapters(bridge), [bridge]);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("6801");
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<string>();
  const [found, setFound] = useState<FoundAdapter[]>();
  const find = async () => {
    setErr(undefined);
    setBusy("find");
    try {
      const list = await findAdapters(bridge);
      setFound(list);
      if (list[0] && list.length === 1) setHost(list[0].host);
    } catch (e) {
      setErr(plainError(e, "connect"));
    } finally {
      setBusy(undefined);
    }
  };
  // "enet-auto": no address typed, the desktop app finds the adapter by discovery and
  // connects to the one that answers. "enet": the typed address, for WiFi adapters and
  // for choosing between two adapters.
  const connect = async (id: "sim" | "demo" | "enet" | "enet-auto") => {
    setErr(undefined);
    const portNum = Number(port);
    if ((id === "enet" || id === "enet-auto") && (!/^\d{1,5}$/.test(port) || portNum < 1 || portNum > 65535)) {
      setErr("The port must be a number from 1 to 65535. ENET adapters normally use 6801.");
      return;
    }
    if (id === "enet" && host.trim() === "") {
      setErr("Type the adapter's address, or use Find and connect and let the app look for it.");
      return;
    }
    setBusy(id);
    try {
      const src = await connectDesktop(
        bridge,
        id === "enet-auto"
          ? { adapter: "enet", port: portNum }
          : id === "enet"
            ? { adapter: "enet", host: host.trim(), port: portNum }
            : { adapter: id },
      );
      onSource(src);
    } catch (e) {
      setErr(plainError(e, "connect"));
    } finally {
      setBusy(undefined);
    }
  };
  const sims: AdapterInfo[] = adapters.data?.filter((a) => a.id !== "enet") ?? [];
  return (
    <Page
      title="Connect"
      info={
        <>
          <p>Real car: plug the ENET cable between this computer and the car, or join the ENET adapter's WiFi. Ignition on, engine off. Close other diagnostic apps first: most adapters take one connection.</p>
          <p>Find and connect looks for the adapter on your own network; you do not need its address. Internet addresses are refused. Bluetooth and ELM327 are not in this build.</p>
        </>
      }
    >
      <Grid cols={2}>
        <Panel title="ENET cable or WiFi (real car)">
          <SettingsRow label="Find the adapter and connect">
            <Button variant="primary" size="sm" icon="search" loading={busy === "enet-auto"} disabled={busy !== undefined} onClick={() => void connect("enet-auto")}>Find and connect</Button>
          </SettingsRow>
          <form
            className="app-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              void connect("enet");
            }}
          >
            <label className="ui-field">
              <span className="ui-field-label">Address (only if you know it)</span>
              <input className="ui-input" value={host} onChange={(e) => setHost(e.target.value)} placeholder="169.254.1.1 or 192.168.0.10" inputMode="decimal" autoComplete="off" spellCheck={false} />
            </label>
            <label className="ui-field">
              <span className="ui-field-label">Port</span>
              <input className="ui-input" value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} />
            </label>
            <Button type="submit" loading={busy === "enet"} disabled={busy !== undefined}>Connect to this address</Button>
          </form>
          {err && <Note tone="bad">{err}</Note>}
        </Panel>
        <Panel title="SIMULATED (no car)">
          <Load s={adapters}>
            {() => (
              <>
                {sims.map((a) => (
                  <SettingsRow key={a.id} label={a.label}>
                    <Button size="sm" loading={busy === a.id} disabled={busy !== undefined} onClick={() => void connect(a.id as "sim" | "demo")}>Connect</Button>
                  </SettingsRow>
                ))}
                <Text tone="secondary">Scan, faults and live data on a pretend car, for trying the screens without a car.</Text>
              </>
            )}
          </Load>
        </Panel>
      </Grid>
      <Panel title="Find an adapter" actions={<Button size="sm" icon="search" loading={busy === "find"} disabled={busy !== undefined} onClick={() => void find()}>Find</Button>}>
        {found?.length === 0 && <Text tone="secondary">None found. Check the cable or WiFi and that the ignition is on.</Text>}
        {found?.map((f) => (
          <SettingsRow key={f.host} label={<span className="ui-mono">{f.host}</span>}>
            <Button size="sm" onClick={() => setHost(f.host)}>Use</Button>
          </SettingsRow>
        ))}
        <SettingsRow label="Doctor (connection check)">
          <Button size="sm" disabled={busy !== undefined} onClick={() => go({ name: "doctor", host: host.trim() || undefined })}>Open</Button>
        </SettingsRow>
      </Panel>
    </Page>
  );
}

const CHECK_TITLE: Record<DoctorResult["checks"][number]["id"], string> = {
  network: "Network",
  discovery: "Adapter",
  port: "Port",
  read: "Car",
  latency: "Quality",
};
const CHECK_WORD = { ok: "OK", warn: "Check", fail: "Failed" } as const;

export function Doctor({ bridge, host, back }: { bridge: OpenDiagApi; host: string | undefined; back: Nav["back"] }) {
  const [result, setResult] = useState<DoctorResult>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const run = async () => {
    setBusy(true);
    setErr(undefined);
    setResult(undefined);
    try {
      setResult(await runDoctor(bridge, host));
    } catch (e) {
      setErr(plainError(e, "connect"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page
      title="Doctor"
      back={back}
      info={
        <>
          <p>Ignition on, engine off. Sends one discovery, one read and a few pings. Changes nothing.</p>
        </>
      }
      actions={<Button variant="primary" size="sm" icon="play" loading={busy} onClick={() => void run()}>Run</Button>}
    >
      {err && <Note tone="bad">{err}</Note>}
      {result && (
        <Panel flush>
          <DataTable
            rows={result.checks}
            rowKey={(c) => c.id}
            columns={[
              { key: "check", header: "Check", render: (c) => CHECK_TITLE[c.id] },
              { key: "text", header: "What it found", render: (c) => (c.status === "skip" ? "" : c.fix ? `${c.text} ${c.fix}` : c.text) },
              { key: "status", header: "Result", align: "right", render: (c) => (c.status === "skip" ? <Text as="span" tone="muted" size="sm">Skipped</Text> : <Status value={CHECK_WORD[c.status]} tone={c.status === "ok" ? "ok" : c.status === "warn" ? "warn" : "alert"} />) },
            ]}
          />
        </Panel>
      )}
    </Page>
  );
}

export function Prefs({ canDisconnect, onDisconnect, connected }: { canDisconnect: boolean; onDisconnect: () => void; connected: boolean }) {
  return (
    <Page title="Settings">
      <Panel>
        {canDisconnect && (
          <SettingsRow label="Connection">
            <Button size="sm" variant="secondary" disabled={!connected} onClick={onDisconnect}>Disconnect</Button>
          </SettingsRow>
        )}
        <SettingsRow label="Search">
          <Kbd>{"\u2318K"}</Kbd>
        </SettingsRow>
      </Panel>
    </Page>
  );
}
