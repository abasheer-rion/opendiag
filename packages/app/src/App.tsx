import { useState } from "react";
import { SimSession, backupLabel } from "./data/session.ts";
import { MODULE_NAME_NOTE } from "./data/core.ts";
import type { BackupCheck, Comparison, FaultRow, ModuleRow } from "./data/session.ts";
import type { Backup } from "./data/core.ts";
import { Header, List, Note, Row, Section, Status, useLoad, usePoll } from "./ui.tsx";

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

export function App() {
  const [session] = useState(() => new SimSession());
  const [stack, setStack] = useState<Screen[]>([{ name: "connect" }]);
  const screen = stack[stack.length - 1] as Screen;
  const go = (s: Screen) => {
    setStack((st) => [...st, s]);
    window.scrollTo(0, 0);
  };
  const back = stack.length > 1 ? () => setStack((st) => st.slice(0, -1)) : undefined;

  return (
    <main>
      {screen.name === "connect" && <Connect go={go} />}
      {screen.name === "vehicle" && <Vehicle s={session} go={go} back={back} />}
      {screen.name === "modules" && <Modules s={session} go={go} back={back} />}
      {screen.name === "faults" && <Faults s={session} mod={screen.mod} go={go} back={back} />}
      {screen.name === "fault" && <FaultDetail s={session} mod={screen.mod} fault={screen.fault} back={back} />}
      {screen.name === "readiness" && <Readiness s={session} back={back} />}
      {screen.name === "settings" &&<Settings s={session} mod={screen.mod} back={back} />}
      {screen.name === "live" && <Live s={session} back={back} />}
      {screen.name === "backups" && <Backups s={session} go={go} back={back} />}
      {screen.name === "compare" && <Compare s={session} a={screen.a} b={screen.b} back={back} />}
    </main>
  );
}

interface Nav {
  go: (s: Screen) => void;
  back: (() => void) | undefined;
}

function Connect({ go }: Pick<Nav, "go">) {
  return (
    <>
      <Header title="OpenDiag" />
      <Section title="Adapter" />
      <List>
        <Row label="Simulator" value="ready" sub="Pretend car for trying things" onOpen={() => go({ name: "vehicle" })} />
        <Row label="Bluetooth adapter" value="not available" sub="Not available in the browser build" />
        <Row label="WiFi ENET" value="not available" sub="Not available in the browser build" />
      </List>
      <Note>Pick an adapter. Nothing is sent to the car until you open a screen that reads.</Note>
    </>
  );
}

function Vehicle({ s, go, back }: { s: SimSession } & Nav) {
  const vin = useLoad(() => s.readVin(), [s]);
  const facts = useLoad(() => s.vinFacts(), [s]);
  const mods = useLoad(() => s.scan(), [s]);
  const order = useLoad(() => s.orderSummary(), [s]);
  return (
    <>
      <Header title="Vehicle" onBack={back} />
      <Section title="Car" />
      <List>
        <Row label="VIN" value={vin.error ? "unreadable" : (vin.data ?? "...")} />
        <Row label="Adapter" value={s.adapter} />
      </List>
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
      <Section title="Vehicle order (simulator only)" />
      <Status s={order}>
        {(o) => (
          <>
            <List>
              <Row label="Build" value={o.build} sub="A build code from the order text, not the production day." />
              <Row label="Type key" value={o.typeKey} />
              {o.chassis.length === 0 && <Row label="Chassis candidate" value="none" />}
              {o.chassis.map((c) => (
                <Row key={c.code} label="Chassis candidate" value={c.code} sub={`${c.models}, ${c.years}. ${c.basis.join(". ")}.`} />
              ))}
            </List>
            <Section title="Options in the order" />
            <List>
              {o.options.map((x) => (
                <Row key={x.code} label={x.text} value={x.code} />
              ))}
            </List>
            <Note>{o.origin} {o.layoutNote}</Note>
            {o.notes.length > 0 && <Note>{o.notes.join(" ")}</Note>}
          </>
        )}
      </Status>
      <Section title="Modules" />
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
        <Row label="Readiness monitors" onOpen={() => go({ name: "readiness" })} />
        <Row label="Backups" value={`${s.backups.length} saved`} onOpen={() => go({ name: "backups" })} />
      </List>
    </>
  );
}

function Modules({ s, go, back }: { s: SimSession } & Nav) {
  const mods = useLoad(() => s.scan(), [s]);
  return (
    <>
      <Header title="Modules" onBack={back} />
      <Status s={mods}>
        {(rows) => (
          <>
            <List>
              {rows.map((m) => (
                <Row
                  key={m.address}
                  label={m.name}
                  value={m.faultCount ? <span className="bad">{m.faultCount} faults</span> : "OK"}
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

function Faults({ s, mod, go, back }: { s: SimSession; mod: ModuleRow } & Nav) {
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
      <Section title="Settings" />
      <List>
        <Row label="Read settings (coding)" sub="Read only." onOpen={() => go({ name: "settings", mod })} />
      </List>
      <button className="act" disabled aria-describedby="clear-reason">Clear faults</button>
      <Note><span id="clear-reason">{reason}</span></Note>
    </>
  );
}

function FaultDetail({ s, mod, fault, back }: { s: SimSession; mod: ModuleRow; fault: FaultRow; back: Nav["back"] }) {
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

function Live({ s, back }: { s: SimSession; back: Nav["back"] }) {
  const live = usePoll(() => s.live(), 500);
  return (
    <>
      <Header title="Live data" onBack={back} />
      <Status s={live}>
        {(rows) => (
          <List>
            {rows.map((r) => (
              <Row key={r.name} label={r.name} value={r.value} />
            ))}
          </List>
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
