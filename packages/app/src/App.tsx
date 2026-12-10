import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import type { CSSProperties, ReactNode } from "react";
import { SimSession, backupLabel } from "./data/session.ts";
import { getBridge } from "./data/bridge.ts";
import type { AdapterInfo, DoctorResult, FoundAdapter, OpenDiagApi } from "./data/bridge.ts";
import { connectDesktop, findAdapters, linkWord, listAdapters, runDoctor } from "./data/desktop-source.ts";
import type { DiagSource } from "./data/source.ts";
import { plainError } from "./data/errors.ts";
import { MODULE_NAME_NOTE } from "./data/core.ts";
import type { BackupCheck, Comparison, FaultRow, ModuleRow, ScanProgress } from "./data/session.ts";
import type { Backup } from "./data/core.ts";
import { BadgeContext, Header, LinkContext, List, Note, Pill, Row, Section, Status, useLoad, usePoll } from "./ui.tsx";
import type { Loaded } from "./ui.tsx";
import { Icons } from "./icons.tsx";
import { badgeFor, tilesFor, withFaults } from "./tiles.ts";
import type { TileId } from "./tiles.ts";

type Screen =
  | { name: "connect" }
  | { name: "doctor"; host?: string | undefined }
  | { name: "home" }
  | { name: "vehicle" }
  | { name: "modules" }
  | { name: "faults" }
  | { name: "module"; mod: ModuleRow }
  | { name: "fault"; mod: ModuleRow; fault: FaultRow }
  | { name: "readiness" }
  | { name: "settings"; mod: ModuleRow }
  | { name: "live" }
  | { name: "backups" }
  | { name: "compare"; a: Backup; b: Backup };

const AMBIENT = ["Off", "Standard", "Extended"];

const CLEAR_NOTE = "Clearing faults is not available. This build only reads.";

/** Swap screens with a short crossfade where the browser supports it (old and new overlap, no blank frame). */
function swap(change: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (d.startViewTransition) d.startViewTransition(() => flushSync(change));
  else change();
}

export function App() {
  // In the Mac app the page gets window.opendiag. In a browser it does not, and the simulator runs in the page.
  const [bridge] = useState<OpenDiagApi | undefined>(() => getBridge());
  const [source, setSource] = useState<DiagSource | undefined>(() => (bridge ? undefined : new SimSession()));
  const [stack, setStack] = useState<Screen[]>([bridge ? { name: "connect" } : { name: "home" }]);
  const screen = stack[stack.length - 1] as Screen;
  const go = (s: Screen) => {
    swap(() => {
      setStack((st) => [...st, s]);
      window.scrollTo(0, 0);
    });
  };
  const leaveCar = () => {
    // Going back from home in the Mac app closes the link, so the adapter is free again.
    if (bridge && source && screen.name === "home") {
      void source.disconnect();
      setSource(undefined);
    }
    swap(() => setStack((st) => st.slice(0, -1)));
  };
  const back = stack.length > 1 ? leaveCar : undefined;
  const link = useLinkWord(source?.kind === "enet" ? bridge : undefined);

  return (
    <BadgeContext.Provider value={badgeFor(source?.kind)}>
      <LinkContext.Provider value={link}>
        <main>
          {screen.name === "doctor" && bridge ? (
            <Doctor bridge={bridge} host={screen.host} back={back} />
          ) : screen.name === "connect" || !source ? (
            <AppConnect
              bridge={bridge}
              go={go}
              onSource={(x) => {
                setSource(x);
                go({ name: "home" });
              }}
            />
          ) : (
            <Connected s={source} screen={screen} go={go} back={back} />
          )}
        </main>
      </LinkContext.Provider>
    </BadgeContext.Provider>
  );
}

/** Poll the link status. It is answered from memory, so nothing is sent to the car. */
function useLinkWord(bridge: OpenDiagApi | undefined): { word: string; tone: "ok" | "bad" } | null {
  const [link, setLink] = useState<{ word: string; tone: "ok" | "bad" } | null>(null);
  useEffect(() => {
    if (!bridge) return setLink(null);
    let live = true;
    const tick = () =>
      void bridge.linkStatus().then(
        (s) => live && setLink(linkWord(s)),
        () => live && setLink(null),
      );
    tick();
    const timer = setInterval(tick, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge]);
  return link;
}

interface Nav {
  go: (s: Screen) => void;
  back: (() => void) | undefined;
}

/** What the scan found, kept while the person moves between screens. */
interface Scan {
  mods: Loaded<ModuleRow[]>;
  progress: ScanProgress | undefined;
}

function Connected({ s, screen, go, back }: { s: DiagSource; screen: Screen } & Nav) {
  // One scan per connection. Home, Faults and Modules all read it.
  const [progress, setProgress] = useState<ScanProgress>();
  const mods = useLoad(() => s.scan(setProgress), [s]);
  const scan: Scan = { mods, progress };
  return (
    <>
      {screen.name === "home" && <Home s={s} scan={scan} go={go} back={back} />}
      {screen.name === "vehicle" && <Vehicle s={s} back={back} />}
      {screen.name === "modules" && <Modules scan={scan} go={go} back={back} />}
      {screen.name === "faults" && <Faults s={s} scan={scan} go={go} back={back} />}
      {screen.name === "module" && <ModuleScreen s={s} mod={screen.mod} go={go} back={back} />}
      {screen.name === "fault" && <FaultDetail s={s} mod={screen.mod} fault={screen.fault} back={back} />}
      {screen.name === "readiness" && s.sim && <Readiness s={s.sim} back={back} />}
      {screen.name === "settings" && s.sim && <Settings s={s.sim} mod={screen.mod} back={back} />}
      {screen.name === "live" && <Live s={s} back={back} />}
      {screen.name === "backups" && s.sim && <Backups s={s.sim} go={go} back={back} />}
      {screen.name === "compare" && s.sim && <Compare s={s.sim} a={screen.a} b={screen.b} back={back} />}
    </>
  );
}

function AppConnect({ bridge, go, onSource }: { bridge: OpenDiagApi | undefined; go: Nav["go"]; onSource: (s: DiagSource) => void }) {
  // Only the Mac app gets here. The browser starts on Home with the simulator already running.
  if (!bridge) return null;
  return <DesktopConnect bridge={bridge} go={go} onSource={onSource} />;
}

function DesktopConnect({ bridge, go, onSource }: { bridge: OpenDiagApi; go: Nav["go"]; onSource: (s: DiagSource) => void }) {
  const adapters = useLoad(() => listAdapters(bridge), [bridge]);
  const [host, setHost] = useState("192.168.0.10");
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
      <Header
        title="OpenDiag"
        info={
          <>
            <p>Pick the simulator or an ENET adapter. Nothing is sent to the car until you open a screen that reads.</p>
            <p>Use the address of the adapter on your own network, for example 192.168.0.10 or 169.254.1.1. Addresses on the internet are refused.</p>
            <p>Bluetooth and ELM327 adapters are not in this build. This build only reads.</p>
          </>
        }
      />
      <Section title="Simulator" />
      <Status s={adapters}>
        {() => (
          <List>
            {sims.map((a) => (
              <Row key={a.id} label={a.label} value={busy === a.id ? "..." : undefined} onOpen={busy ? undefined : () => void connect(a.id as "sim" | "demo")} />
            ))}
          </List>
        )}
      </Status>
      <Section title="ENET" />
      <form
        className="list form"
        onSubmit={(ev) => {
          ev.preventDefault();
          void connect("enet");
        }}
      >
        <label className="field">
          <span>Address</span>
          <input value={host} onChange={(e) => setHost(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck={false} />
        </label>
        <label className="field">
          <span>Port</span>
          <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} />
        </label>
        <button className="act" type="submit" disabled={busy !== undefined}>{busy === "enet" ? "..." : "Connect"}</button>
      </form>
      {err && <p className="note bad" role="alert">{err}</p>}
      <List>
        <Row label="Find" value={busy === "find" ? "..." : undefined} onOpen={busy ? undefined : () => void find()} />
        {found?.length === 0 && <Row label="None found" />}
        {found?.map((f) => (
          <Row key={f.host} label="Use" value={f.host} mono onOpen={() => setHost(f.host)} />
        ))}
        <Row label="Doctor" onOpen={busy ? undefined : () => go({ name: "doctor", host: err ? host.trim() : undefined })} />
      </List>
    </>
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

function Doctor({ bridge, host, back }: { bridge: OpenDiagApi; host: string | undefined; back: Nav["back"] }) {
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
    <>
      <Header
        title="Doctor"
        onBack={back}
        info={
          <>
            <p>Checks the connection step by step. Ignition on, engine off.</p>
            <p>It sends one discovery message, one basic read and a few pings. It changes nothing.</p>
            <p>An open connection is paused while the checks run. Not yet tried on a real car.</p>
          </>
        }
      />
      <div className="actions">
        <button className="act" disabled={busy} onClick={() => void run()}>{busy ? "..." : "Run"}</button>
      </div>
      {err && <p className="note bad" role="alert">{err}</p>}
      {result && (
        <List>
          {result.checks.map((c) => (
            <Row
              key={c.id}
              label={CHECK_TITLE[c.id]}
              sub={c.status === "skip" ? undefined : c.fix ? `${c.text} ${c.fix}` : c.text}
              value={c.status === "skip" ? "Skipped" : <Pill tone={c.status === "ok" ? "ok" : "bad"}>{CHECK_WORD[c.status]}</Pill>}
            />
          ))}
        </List>
      )}
    </>
  );
}

function Home({ s, scan, go, back }: { s: DiagSource; scan: Scan } & Nav) {
  const rows = scan.mods.data;
  const totalFaults = rows?.reduce((n, m) => n + m.faultCount, 0);
  const count: Partial<Record<TileId, string>> = {};
  if (rows) {
    count.faults = String(totalFaults);
    count.modules = String(rows.length);
  }
  if (s.sim) count.backups = String(s.sim.backups.length);
  const scanning = rows === undefined && !scan.mods.error;
  const p = scan.progress;
  return (
    <>
      <Header
        title="OpenDiag"
        onBack={back}
        info={
          <>
            <p>{s.kind === "enet" ? `Connected through ${s.label}.` : "A pretend car. No car is connected."}</p>
            <p>This build only reads. It cannot clear faults or change anything.</p>
            <p>Tap a tile to open it. Back is one tap.</p>
          </>
        }
      />
      {scanning && (
        <div className="scan" role="status">
          <progress
            aria-label="Scan"
            value={p ? (p.phase === "addresses" ? p.done : p.total + p.done) : undefined}
            max={p ? (p.phase === "addresses" ? p.total + p.found : p.total * 2) : undefined}
          />
          <span>{p ? `${p.done}/${p.total}` : "..."}</span>
        </div>
      )}
      {scan.mods.error && <p className="note bad" role="alert">Could not read: {scan.mods.error}</p>}
      <ul className="tiles">
        {tilesFor(s.caps).map((t) => (
          <li key={t.id}>
            <button
              className="tile"
              onClick={() => go({ name: t.id })}
              style={
                {
                  "--bg-l": t.light.bg,
                  "--fg-l": t.light.fg,
                  "--bg-d": t.dark.bg,
                  "--fg-d": t.dark.fg,
                } as CSSProperties
              }
            >
              {Icons[t.id]}
              <span className="tile-label">{t.label}</span>
              {count[t.id] !== undefined && <span className="tile-count">{count[t.id]}</span>}
            </button>
          </li>
        ))}
      </ul>
      {s.kind === "enet" && (
        <>
          <Section title="Connection" />
          <List>
            <Row label="Doctor" onOpen={() => go({ name: "doctor" })} />
          </List>
        </>
      )}
    </>
  );
}

function Vehicle({ s, back }: { s: DiagSource; back: Nav["back"] }) {
  const vin = useLoad(() => s.readVin(), [s]);
  const facts = useLoad(() => s.vinFacts(), [s]);
  const order = useLoad(() => s.order(), [s]);
  const o = order.data;
  return (
    <>
      <Header
        title="Vehicle"
        onBack={back}
        info={
          <>
            <p>Facts under Decoded come from the VIN, worked out on this device.</p>
            <p>Build is a build code from the order text, not the production day.</p>
            {o?.ok && <p>{o.summary.origin} {o.summary.layoutNote}</p>}
            {o?.ok && o.summary.notes.length > 0 && <p>{o.summary.notes.join(" ")}</p>}
          </>
        }
      />
      <List>
        <Row label="VIN" value={vin.error ? "unreadable" : (vin.data ?? "...")} mono />
        <Row label="Adapter" value={s.label} />
      </List>
      {vin.error && <p className="note bad" role="alert">Could not read the VIN: {vin.error}</p>}
      <Section title="Decoded" />
      <Status s={facts}>
        {(rows) => (
          <List>
            {rows.map((r) => (
              <Row key={r.label} label={r.label} value={r.value} sub={r.sub} />
            ))}
          </List>
        )}
      </Status>
      <Section title="Order" />
      <Status s={order}>
        {(r) =>
          !r.ok ? (
            <Note>{r.reason}</Note>
          ) : (
            <>
              <List>
                <Row label="Build" value={r.summary.build} mono />
                <Row label="Type key" value={r.summary.typeKey} mono />
                {r.summary.chassis.length === 0 && <Row label="Chassis" value="none" />}
                {r.summary.chassis.map((c) => (
                  <Row key={c.code} label="Chassis" value={c.code} mono sub={`${c.models}, ${c.years}. ${c.basis.join(". ")}.`} />
                ))}
              </List>
              <Section title="Options" />
              <List>
                {r.summary.options.map((x) => (
                  <Row key={x.code} label={x.text} value={x.code} mono />
                ))}
              </List>
            </>
          )
        }
      </Status>
    </>
  );
}

function Modules({ scan, go, back }: { scan: Scan } & Nav) {
  return (
    <>
      <Header
        title="Modules"
        onBack={back}
        info={
          <>
            <p>Open a module to see its fault codes.</p>
            <p>{MODULE_NAME_NOTE}</p>
          </>
        }
      />
      <ScanStatus scan={scan}>
        {(rows) => (
          <List>
            {rows.map((m) => (
              <Row
                key={m.address}
                label={m.name}
                value={m.faultsUnreadable ? <Pill tone="bad">Unreadable</Pill> : m.faultCount ? <Pill tone="bad">{m.faultCount}</Pill> : <Pill tone="ok">OK</Pill>}
                onOpen={() => go({ name: "module", mod: m })}
              />
            ))}
          </List>
        )}
      </ScanStatus>
    </>
  );
}

function ScanStatus({ scan, children }: { scan: Scan; children: (rows: ModuleRow[]) => ReactNode }) {
  const p = scan.progress;
  if (scan.mods.data === undefined && !scan.mods.error) {
    return (
      <div className="scan" role="status">
        <progress
          aria-label="Scan"
          value={p ? (p.phase === "addresses" ? p.done : p.total + p.done) : undefined}
          max={p ? (p.phase === "addresses" ? p.total + p.found : p.total * 2) : undefined}
        />
        <span>{p ? `${p.done}/${p.total}` : "..."}</span>
      </div>
    );
  }
  return <Status s={scan.mods}>{children}</Status>;
}

const FAULT_INFO = (
  <>
    <p>Meanings are ours or imported from an open list. Open a fault to see which. Generic codes can differ by make.</p>
    <p>{CLEAR_NOTE}</p>
  </>
);

function FaultRows({ s, mod, go }: { s: DiagSource; mod: ModuleRow; go: Nav["go"] }) {
  const faults = useLoad(() => s.faults(mod.address), [s, mod]);
  return (
    <Status s={faults}>
      {(rows) => (
        <List>
          {rows.length === 0 && <Row label="No faults" value={<Pill tone="ok">OK</Pill>} />}
          {rows.map((f) => (
            <Row
              key={f.code}
              label={
                <>
                  <span className="code">{f.code}</span> {f.info?.meaning ?? "No description"}
                </>
              }
              value={f.kind}
              onOpen={() => go({ name: "fault", mod, fault: f })}
            />
          ))}
        </List>
      )}
    </Status>
  );
}

function Faults({ s, scan, go, back }: { s: DiagSource; scan: Scan } & Nav) {
  return (
    <>
      <Header title="Faults" onBack={back} info={FAULT_INFO} />
      <ScanStatus scan={scan}>
        {(rows) => {
          const bad = withFaults(rows);
          if (bad.length === 0) return <List><Row label="No faults" value={<Pill tone="ok">OK</Pill>} /></List>;
          return (
            <>
              {bad.map((m) => (
                <section key={m.address}>
                  <Section title={m.name} />
                  {m.faultsUnreadable ? (
                    <List><Row label="Unreadable" value={<Pill tone="bad">!</Pill>} /></List>
                  ) : (
                    <FaultRows s={s} mod={m} go={go} />
                  )}
                </section>
              ))}
            </>
          );
        }}
      </ScanStatus>
    </>
  );
}

function ModuleScreen({ s, mod, go, back }: { s: DiagSource; mod: ModuleRow } & Nav) {
  return (
    <>
      <Header title={mod.name} onBack={back} info={FAULT_INFO} />
      <FaultRows s={s} mod={mod} go={go} />
      {s.caps.settings && (
        <>
          <Section title="Coding" />
          <List>
            <Row label="Read" onOpen={() => go({ name: "settings", mod })} />
          </List>
        </>
      )}
    </>
  );
}

function FaultDetail({ s, mod, fault, back }: { s: DiagSource; mod: ModuleRow; fault: FaultRow; back: Nav["back"] }) {
  const frozen = useLoad(() => s.freezeFrame(fault.address, fault.code), [s, fault]);
  const f = fault.info;
  return (
    <>
      <Header
        title={fault.code}
        onBack={back}
        info={
          <>
            <p>{!f ? "This code is not in our fault data yet." : f.source === "caruspex" ? "The meaning is imported from the open Caruspex list (MIT). Low confidence means one source." : "The meaning is in our own words, from our own fault data."}</p>
            <p>Pending means seen but not confirmed. Stored means confirmed and kept in the module.</p>
            <p>{CLEAR_NOTE} Nothing here can hide a fault or switch off a warning lamp.</p>
          </>
        }
      />
      <List>
        <Row label={f?.meaning ?? "No description"} />
        <Row label="Module" value={mod.name} />
        <Row label="State" value={fault.kind} />
        {f && <Row label="Confidence" value={`${f.confidence}${f.reviewed ? "" : ", unchecked"}`} />}
      </List>
      <Section title="Module said" />
      <List>
        {fault.statusLines.map((l) => (
          <Row key={l} label={l} />
        ))}
        <Row label="Bytes" value={fault.rawHex} mono />
      </List>
      <Status s={frozen}>
        {(rows) =>
          rows.length === 0 ? null : (
            <>
              <Section title="Freeze frame" />
              <List>
                {rows.map((r) => (
                  <Row key={r.name} label={r.name} value={r.value} />
                ))}
              </List>
            </>
          )
        }
      </Status>
    </>
  );
}

function Readiness({ s, back }: { s: SimSession; back: Nav["back"] }) {
  const r = useLoad(() => s.readiness(), [s]);
  return (
    <>
      <Header
        title="Ready"
        onBack={back}
        info={
          <>
            <p>Self-checks of the engine module since codes were last cleared.</p>
            <p>A check that is not finished usually needs more driving. Information only.</p>
          </>
        }
      />
      <Status s={r}>
        {(x) => (
          <>
            <List>
              <Row label="Lamp" value={x.lampOn ? <Pill tone="bad">On</Pill> : <Pill tone="ok">Off</Pill>} />
              <Row label="Faults" value={String(x.storedFaultCount)} />
            </List>
            <Section title="Checks" />
            <List>
              {x.monitors.map((m) => (
                <Row key={m.name} label={m.name} value={m.state === "complete" ? <Pill tone="ok">Done</Pill> : <Pill tone="bad">Open</Pill>} />
              ))}
            </List>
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
      <Header
        title="Coding"
        onBack={back}
        info={
          <>
            <p>Values are read only. Changing settings is not part of this build.</p>
            <p>Decoded with the built-in demo pack. Its offsets are made up for the simulator and mean nothing on a real car.</p>
          </>
        }
      />
      <Status s={rows}>
        {(r) =>
          r === null ? (
            <List><Row label="None" /></List>
          ) : (
            <List>
              {r.map((x) => (
                <Row
                  key={x.label}
                  label={x.label}
                  value={x.value}
                  sub={x.checksumOk === false ? "Checksum does not match" : undefined}
                />
              ))}
            </List>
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
      <Header title="Live" onBack={back} info={<p>Plain numbers, read twice a second.</p>} />
      <Status s={live}>
        {(rows) => (
          <List>
            {rows.length === 0 && <Row label="No answer" />}
            {rows.map((r) => (
              <Row key={r.name} label={r.name} value={r.value} mono />
            ))}
          </List>
        )}
      </Status>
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
      <Header
        title="Backups"
        onBack={back}
        info={
          <>
            <p>Tick two backups to compare them. Tick one to verify it.</p>
            <p>Verified means read twice with a matching hash.</p>
            <p>Backups live in this page only and are lost when you reload.</p>
            <p>Ambient is simulator only. It pretends the setting was changed in the car's own menu. Make another backup to compare.</p>
          </>
        }
      />
      <List>
        {s.backups.length === 0 && <Row label="None yet" />}
        {s.backups.map((x, i) => (
          <label className="row" key={x.txn_id}>
            <input type="checkbox" checked={picked.includes(i)} onChange={() => toggle(i)} />
            <div className="l">{backupLabel(x)}</div>
            <div className="r">{x.verified ? <Pill tone="ok">Verified</Pill> : <Pill tone="bad">Unverified</Pill>}</div>
          </label>
        ))}
      </List>
      <div className="actions">
        <button className="act" onClick={make}>New</button>
        <button className="act" disabled={!(a && b)} onClick={() => a && b && go({ name: "compare", a, b })}>Compare</button>
        <button className="act" disabled={!a} onClick={verify}>Verify</button>
      </div>
      {check && (
        <List>
          <Row label="File intact" value={check.hashOk ? <Pill tone="ok">Yes</Pill> : <Pill tone="bad">No</Pill>} />
          <Row label="Car unchanged" value={check.matchesCar ? <Pill tone="ok">Yes</Pill> : <Pill tone="bad">Changed</Pill>} />
        </List>
      )}
      {err && <p className="note bad" role="alert">{err}</p>}
      <List>
        <Row
          label="Ambient"
          value={AMBIENT[s.ambientValue]}
          onOpen={() => {
            s.simulateAmbient(nextAmbient);
            redraw((n) => n + 1);
          }}
        />
      </List>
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
      <Header title="Compare" onBack={back} info={<p>Settings that differ between the two backups, then the bytes.</p>} />
      <List>
        {c.settings.length === 0 && <Row label="No changes" />}
        {c.settings.map((x) => (
          <Row key={x.label} label={x.label} value={`${x.before} > ${x.after}`} />
        ))}
      </List>
      <Section title="Bytes" />
      <pre>{diffText(c)}</pre>
    </>
  );
}
