import { useState } from "react";
import { SimSession, backupLabel } from "./data/session.ts";
import { getBridge } from "./data/bridge.ts";
import type { AdapterInfo, OpenDiagApi } from "./data/bridge.ts";
import { connectDesktop, listAdapters } from "./data/desktop-source.ts";
import type { DiagSource } from "./data/source.ts";
import { plainError } from "./data/errors.ts";
import { MODULE_NAME_NOTE } from "./data/core.ts";
import type { BackupCheck, Comparison, FaultRow, ModuleRow, ScanProgress } from "./data/session.ts";
import type { Backup } from "./data/core.ts";
import { BannerContext, Header, List, Note, Row, Section, Status, useLoad, usePoll } from "./ui.tsx";
import type { BannerText } from "./ui.tsx";

type Screen =
  | { name: "connect" }
  | { name: "vehicle" }
  | { name: "modules" }
  | { name: "faults"; mod: ModuleRow }
  | { name: "fault"; mod: ModuleRow; fault: FaultRow }
  | { name: "readiness" }
  | { name: "settings"; mod: ModuleRow }
  | { name: "live" }
  | { name: "backups" }
  | { name: "compare"; a: Backup; b: Backup };

const AMBIENT = ["Off", "Standard", "Extended"];

function bannerFor(source: DiagSource | undefined, inApp: boolean): BannerText {
  if (!inApp) return { tag: "SIMULATOR", text: "Pretend car. Read-only build. No car connected." };
  if (!source) return { tag: "READ ONLY", text: "This build only reads. It cannot clear faults or change anything." };
  if (source.kind === "enet") return { tag: "READ ONLY", text: `Connected to a car through ${source.label}. This build cannot clear faults or change anything.` };
  return { tag: "SIMULATOR", text: `${source.label}. Pretend car. Read-only build.` };
}

export function App() {
  // In the Mac app the page gets window.opendiag. In a browser it does not, and the simulator runs in the page.
  const [bridge] = useState<OpenDiagApi | undefined>(() => getBridge());
  const [source, setSource] = useState<DiagSource | undefined>(() => (bridge ? undefined : new SimSession()));
  const [stack, setStack] = useState<Screen[]>([{ name: "connect" }]);
  const screen = stack[stack.length - 1] as Screen;
  const go = (s: Screen) => {
    setStack((st) => [...st, s]);
    window.scrollTo(0, 0);
  };
  const leaveCar = () => {
    // Going back from the vehicle screen in the Mac app closes the link, so the adapter is free again.
    if (bridge && source && screen.name === "vehicle") {
      void source.disconnect();
      setSource(undefined);
    }
    setStack((st) => st.slice(0, -1));
  };
  const back = stack.length > 1 ? leaveCar : undefined;
  const s = source;

  return (
    <BannerContext.Provider value={bannerFor(source, bridge !== undefined)}>
      <main>
        {screen.name === "connect" && (
          <Connect
            bridge={bridge}
            onSource={(x) => {
              setSource(x);
              go({ name: "vehicle" });
            }}
            onSim={() => go({ name: "vehicle" })}
          />
        )}
        {s && screen.name === "vehicle" && <Vehicle s={s} go={go} back={back} />}
        {s && screen.name === "modules" && <Modules s={s} go={go} back={back} />}
        {s && screen.name === "faults" && <Faults s={s} mod={screen.mod} go={go} back={back} />}
        {s && screen.name === "fault" && <FaultDetail s={s} mod={screen.mod} fault={screen.fault} back={back} />}
        {s && screen.name === "readiness" && s.sim && <Readiness s={s.sim} back={back} />}
        {s && screen.name === "settings" && s.sim && <Settings s={s.sim} mod={screen.mod} back={back} />}
        {s && screen.name === "live" && <Live s={s} back={back} />}
        {s && screen.name === "backups" && s.sim && <Backups s={s.sim} go={go} back={back} />}
        {s && screen.name === "compare" && s.sim && <Compare s={s.sim} a={screen.a} b={screen.b} back={back} />}
      </main>
    </BannerContext.Provider>
  );
}

interface Nav {
  go: (s: Screen) => void;
  back: (() => void) | undefined;
}

function Connect({ bridge, onSource, onSim }: { bridge: OpenDiagApi | undefined; onSource: (s: DiagSource) => void; onSim: () => void }) {
  if (!bridge) {
    return (
      <>
        <Header title="OpenDiag" />
        <Section title="Adapter" />
        <List>
          <Row label="Simulator" value="ready" sub="Pretend car for trying things" onOpen={onSim} />
          <Row label="Bluetooth adapter" value="not available" sub="Not available in the browser build" />
          <Row label="WiFi ENET" value="not available" sub="Not available in the browser build" />
        </List>
        <Note>Pick an adapter. Nothing is sent to the car until you open a screen that reads.</Note>
      </>
    );
  }
  return <AppConnect bridge={bridge} onSource={onSource} />;
}

function AppConnect({ bridge, onSource }: { bridge: OpenDiagApi; onSource: (s: DiagSource) => void }) {
  const adapters = useLoad(() => listAdapters(bridge), [bridge]);
  const [host, setHost] = useState("192.168.0.10");
  const [port, setPort] = useState("6801");
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<string>();
  const connect = async (id: "sim" | "demo" | "enet") => {
    setErr(undefined);
    const portNum = Number(port);
    if (id === "enet" && (!/^\d{1,5}$/.test(port) || portNum < 1 || portNum > 65535)) {
      setErr("The port must be a number from 1 to 65535. ENET adapters normally use 6801.");
      return;
    }
    setBusy(id);
    try {
      const src = await connectDesktop(bridge, id === "enet" ? { adapter: "enet", host: host.trim(), port: portNum } : { adapter: id });
      onSource(src);
    } catch (e) {
      setErr(plainError(e, "connect"));
    } finally {
      setBusy(undefined);
    }
  };
  const sims: AdapterInfo[] = adapters.data?.filter((a) => a.id !== "enet") ?? [];
  return (
    <>
      <Header title="OpenDiag" />
      <Section title="Pretend car" />
      <Status s={adapters}>
        {() => (
          <List>
            {sims.map((a) => (
              <Row key={a.id} label={a.label} value={busy === a.id ? "connecting..." : "ready"} sub={a.note} onOpen={busy ? undefined : () => void connect(a.id as "sim" | "demo")} />
            ))}
          </List>
        )}
      </Status>
      <Section title="WiFi or cable ENET adapter" />
      <form
        className="enet"
        onSubmit={(ev) => {
          ev.preventDefault();
          void connect("enet");
        }}
      >
        <label className="field">
          <span>Address</span>
          <input value={host} onChange={(e) => setHost(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} aria-label="Adapter address" />
        </label>
        <label className="field">
          <span>Port</span>
          <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} aria-label="Adapter port" />
        </label>
        <button className="act" type="submit" disabled={busy !== undefined}>{busy === "enet" ? "Connecting..." : "Connect"}</button>
      </form>
      <Note>Use the address of the adapter on your own network, for example 192.168.0.10 or 169.254.1.1. Addresses on the internet are refused.</Note>
      <Section title="Other adapters" />
      <List>
        <Row label="Bluetooth adapter" value="not available" sub="Not available in this build" />
        <Row label="ELM327 (WiFi or Bluetooth)" value="not available" sub="Not available in this build" />
      </List>
      {err && <p className="note bad" role="alert">{err}</p>}
      <Note>This build only reads. Nothing is sent to the car until you open a screen that reads.</Note>
    </>
  );
}

function ScanProgressLine({ p }: { p: ScanProgress | undefined }) {
  if (!p) return <p className="note">Reading...</p>;
  const text =
    p.phase === "addresses"
      ? `Scanning addresses: ${p.done} of ${p.total}. ${p.found} ${p.found === 1 ? "module" : "modules"} found so far.`
      : `Reading fault codes: ${p.done} of ${p.total} modules.`;
  return (
    <div role="status">
      <progress value={p.phase === "addresses" ? p.done : p.total + p.done} max={p.phase === "addresses" ? p.total + p.found : p.total * 2} aria-label="Scan progress" />
      <p className="note">{text}</p>
    </div>
  );
}

/** Scan once per screen and keep the progress so it can be shown while it runs. */
function useScan(s: DiagSource) {
  const [progress, setProgress] = useState<ScanProgress>();
  const mods = useLoad(() => s.scan(setProgress), [s]);
  return { mods, progress };
}

function Vehicle({ s, go, back }: { s: DiagSource } & Nav) {
  const vin = useLoad(() => s.readVin(), [s]);
  const facts = useLoad(() => s.vinFacts(), [s]);
  const { mods, progress } = useScan(s);
  const order = useLoad(() => s.order(), [s]);
  return (
    <>
      <Header title="Vehicle" onBack={back} />
      <Section title="Car" />
      <List>
        <Row label="VIN" value={vin.error ? "unreadable" : (vin.data ?? "...")} />
        <Row label="Adapter" value={s.label} />
      </List>
      {vin.error && <p className="note bad" role="alert">Could not read the VIN: {vin.error}</p>}
      <Section title="From the VIN (decoded on this device)" />
      <Status s={facts}>
        {(rows) => (
          <List>
            {rows.map((r) => (
              <Row key={r.label} label={r.label} value={r.value} sub={r.sub} />
            ))}
          </List>
        )}
      </Status>
      <Section title="Vehicle order" />
      <Status s={order}>
        {(r) =>
          !r.ok ? (
            <Note>{r.reason}</Note>
          ) : (
            <>
              <List>
                <Row label="Build" value={r.summary.build} sub="A build code from the order text, not the production day." />
                <Row label="Type key" value={r.summary.typeKey} />
                {r.summary.chassis.length === 0 && <Row label="Chassis candidate" value="none" />}
                {r.summary.chassis.map((c) => (
                  <Row key={c.code} label="Chassis candidate" value={c.code} sub={`${c.models}, ${c.years}. ${c.basis.join(". ")}.`} />
                ))}
              </List>
              <Section title="Options in the order" />
              <List>
                {r.summary.options.map((x) => (
                  <Row key={x.code} label={x.text} value={x.code} />
                ))}
              </List>
              <Note>{r.summary.origin} {r.summary.layoutNote}</Note>
              {r.summary.notes.length > 0 && <Note>{r.summary.notes.join(" ")}</Note>}
            </>
          )
        }
      </Status>
      <Section title="Modules" />
      {mods.data === undefined && !mods.error && <ScanProgressLine p={progress} />}
      <Status s={mods}>
        {(rows) => {
          const faulty = rows.filter((m) => m.faultCount > 0).length;
          return (
            <List>
              <Row
                label="All modules and fault codes"
                value={`${rows.length} found, ${faulty} with faults`}
                onOpen={() => go({ name: "modules" })}
              />
            </List>
          );
        }}
      </Status>
      <Section title="Read" />
      <List>
        <Row label="Live data" onOpen={() => go({ name: "live" })} />
        {s.caps.readiness ? (
          <Row label="Readiness monitors" onOpen={() => go({ name: "readiness" })} />
        ) : (
          <Row label="Readiness monitors" value="not available" sub="Not available in this build yet" />
        )}
        {s.caps.backups ? (
          <Row label="Backups" value={`${s.sim?.backups.length ?? 0} saved`} onOpen={() => go({ name: "backups" })} />
        ) : (
          <Row label="Backups" value="not available" sub="Not available in this build" />
        )}
      </List>
    </>
  );
}

function Modules({ s, go, back }: { s: DiagSource } & Nav) {
  const { mods, progress } = useScan(s);
  return (
    <>
      <Header title="Modules" onBack={back} />
      {mods.data === undefined && !mods.error && <ScanProgressLine p={progress} />}
      <Status s={mods}>
        {(rows) => (
          <>
            <List>
              {rows.map((m) => (
                <Row
                  key={m.address}
                  label={m.name}
                  value={m.faultsUnreadable ? <span className="bad">faults not readable</span> : m.faultCount ? <span className="bad">{m.faultCount} faults</span> : "OK"}
                  onOpen={() => go({ name: "faults", mod: m })}
                />
              ))}
            </List>
            <Note>{rows.length} modules answered. Open one to see its fault codes and settings.</Note>
            <Note>{MODULE_NAME_NOTE}</Note>
          </>
        )}
      </Status>
    </>
  );
}

function Faults({ s, mod, go, back }: { s: DiagSource; mod: ModuleRow } & Nav) {
  const faults = useLoad(() => s.faults(mod.address), [s, mod]);
  const reason = "Clearing faults is not available in this read-only build.";
  return (
    <>
      <Header title={mod.name} onBack={back} />
      <Section title="Fault codes" />
      <Status s={faults}>
        {(rows) => (
          <List>
            {rows.length === 0 && <Row label="No fault codes" />}
            {rows.map((f) => (
              <Row
                key={f.code}
                label={`${f.code}  ${f.info?.meaning ?? "No description yet"}`}
                value={f.kind}
                sub={
                  f.info
                    ? `Meaning in our own words (${f.info.confidence} confidence). Generic code, may differ by make.`
                    : "Not in our fault data yet."
                }
                onOpen={() => go({ name: "fault", mod, fault: f })}
              />
            ))}
          </List>
        )}
      </Status>
      {s.caps.settings && (
        <>
          <Section title="Settings" />
          <List>
            <Row label="Read settings (coding)" sub="Read only." onOpen={() => go({ name: "settings", mod })} />
          </List>
        </>
      )}
      <button className="act" disabled aria-describedby="clear-reason">Clear faults</button>
      <Note><span id="clear-reason">{reason}</span></Note>
    </>
  );
}

function FaultDetail({ s, mod, fault, back }: { s: DiagSource; mod: ModuleRow; fault: FaultRow; back: Nav["back"] }) {
  const frozen = useLoad(() => s.freezeFrame(fault.address, fault.code), [s, fault]);
  const f = fault.info;
  return (
    <>
      <Header title={fault.code} onBack={back} />
      <Section title="What it means" />
      <List>
        <Row label={f?.meaning ?? "No description yet"} sub={f ? "In our own words, from our own fault data." : "This code is not in our fault data yet."} />
        <Row label="Module" value={mod.name} />
        <Row label="State" value={fault.kind} sub={fault.kind === "pending" ? "Seen but not confirmed yet." : "Confirmed and kept in the module's memory."} />
        {f && <Row label="Confidence" value={f.confidence} sub={f.reviewed ? "Checked by a person." : "Not yet checked by a person."} />}
      </List>
      <Section title="What the module said" />
      <List>
        {fault.statusLines.map((l) => (
          <Row key={l} label={l} />
        ))}
        <Row label="Raw bytes" value={fault.rawHex} />
      </List>
      <Status s={frozen}>
        {(rows) =>
          rows.length === 0 ? null : (
            <>
              <Section title="Freeze frame (when it happened)" />
              <List>
                {rows.map((r) => (
                  <Row key={r.name} label={r.name} value={r.value} />
                ))}
              </List>
            </>
          )
        }
      </Status>
      <button className="act" disabled>Clear faults</button>
      <Note>Clearing faults is not available in this read-only build. Nothing here can hide a fault or switch off a warning lamp.</Note>
    </>
  );
}

function Readiness({ s, back }: { s: SimSession; back: Nav["back"] }) {
  const r = useLoad(() => s.readiness(), [s]);
  return (
    <>
      <Header title="Readiness" onBack={back} />
      <Status s={r}>
        {(x) => (
          <>
            <Section title="Engine module" />
            <List>
              <Row label="Warning lamp" value={x.lampOn ? <span className="bad">on</span> : "off"} />
              <Row label="Stored faults" value={String(x.storedFaultCount)} />
            </List>
            <Section title="Self-checks since codes were last cleared" />
            <List>
              {x.monitors.map((m) => (
                <Row key={m.name} label={m.name} value={m.state === "complete" ? "complete" : <span className="bad">not finished</span>} />
              ))}
            </List>
            <Note>Information only. A check that is not finished usually needs more driving.</Note>
          </>
        )}
      </Status>
    </>
  );
}

function Settings({ s, mod, back }: { s: SimSession; mod: ModuleRow; back: Nav["back"] }) {
  const rows = useLoad(() => s.settings(mod.address), [s, mod]);
  return (
    <>
      <Header title="Settings" onBack={back} />
      <Status s={rows}>
        {(r) =>
          r === null ? (
            <Note>This module has no settings we can read.</Note>
          ) : (
            <>
              <Section title="Current values (read only)" />
              <List>
                {r.map((x) => (
                  <Row
                    key={x.label}
                    label={x.label}
                    value={x.value}
                    sub={x.checksumOk === undefined ? undefined : x.checksumOk ? "Checksum ok" : "Checksum does not match"}
                  />
                ))}
              </List>
              <Note>Decoded with the built-in demo pack. Its offsets are made up for the simulator and mean nothing on a real car. Changing settings is not part of this build.</Note>
            </>
          )
        }
      </Status>
    </>
  );
}

function Live({ s, back }: { s: DiagSource; back: Nav["back"] }) {
  const live = usePoll(() => s.live(), 500);
  return (
    <>
      <Header title="Live data" onBack={back} />
      <Status s={live}>
        {(rows) => (
          <>
            <List>
              {rows.length === 0 && <Row label="The car did not answer any live value" />}
              {rows.map((r) => (
                <Row key={r.name} label={r.name} value={r.value} />
              ))}
            </List>
          </>
        )}
      </Status>
      <Note>Plain numbers. Reads twice a second.</Note>
    </>
  );
}

function Backups({ s, go, back }: { s: SimSession } & Nav) {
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
  return (
    <>
      <Header title="Backups" onBack={back} />
      <List>
        {s.backups.length === 0 && <Row label="No backups yet" />}
        {s.backups.map((x, i) => (
          <label className="row" key={x.txn_id}>
            <input type="checkbox" checked={picked.includes(i)} onChange={() => toggle(i)} />
            <div className="l">
              {backupLabel(x)}
              <div className="sub">{x.verified ? "Verified: read twice, hash matches" : "Not verified"}</div>
            </div>
          </label>
        ))}
      </List>
      <button className="act" onClick={make}>Make new backup</button>
      <button className="act" disabled={!(a && b)} onClick={() => a && b && go({ name: "compare", a, b })}>
        Compare the two ticked backups
      </button>
      {!(a && b) && <Note>Tick two backups to compare them.</Note>}
      <button className="act" disabled={!a} onClick={verify}>Verify the first ticked backup</button>
      {check && (
        <List>
          <Row label="Saved file matches its check code" value={check.hashOk ? "yes" : <span className="bad">NO</span>} />
          <Row label="Car still has the same coding" value={check.matchesCar ? "yes" : <span className="bad">no, it changed</span>} />
        </List>
      )}
      {err && <p className="note bad" role="alert">{err}</p>}
      <Section title="Simulator only" />
      <List>
        <Row
          label="Pretend ambient light was changed in the car's own menu"
          sub={`Now: ${AMBIENT[s.ambientValue]}. Tap to set ${AMBIENT[nextAmbient]}, then make another backup to compare.`}
          onOpen={() => {
            s.simulateAmbient(nextAmbient);
            redraw((n) => n + 1);
          }}
        />
      </List>
      <Note>Backups live in this page only and are lost when you reload.</Note>
    </>
  );
}

const h2 = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

function diffText(c: Comparison): string {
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

function Compare({ s, a, b, back }: { s: SimSession; a: Backup; b: Backup; back: Nav["back"] }) {
  const c = s.compare(a, b);
  return (
    <>
      <Header title="Compare" onBack={back} />
      <Section title="Settings that changed" />
      <List>
        {c.settings.length === 0 && <Row label="No settings changed" />}
        {c.settings.map((x) => (
          <Row key={x.label} label={x.label} value={`${x.before} > ${x.after}`} />
        ))}
      </List>
      <Section title="Bytes" />
      <pre>{diffText(c)}</pre>
    </>
  );
}
