import { useCallback, useEffect, useState } from "react";
import { Animate, Badge, Button, Checkbox, Dialog, EmptyState, Icon, Input, KeyValues, PageHeader, Panel, Segmented, Stat, Tile, Toggle, staggerDelay, toast } from "@opendiag/ui";
import type { ClearPlan, ClearRun, CheckTile, FaultRow, JobReport } from "../../../core/src/pro/index.ts";
import type { Feature, ModuleFaultsReply, ModuleRow, ProApi, Proposal, Status, Vehicle, VaultMeta } from "./bridge.ts";
import { SRS_ADDRESS, SRS_STATE_WORD, classifySrsCode, srsStateOf } from "../../../core/src/pro/srs.ts";
import { SRS_CASES } from "../../../core/src/pro/srs-sim.ts";
import type { SrsCaseId } from "../../../core/src/pro/srs-sim.ts";
import { CancelLate, CancelNote, CancelSlot, FootBar, CheckTiles, Checklist, Info, RiskBadge, Timeline, jobWord, useJobControl } from "./bits.tsx";

type Fail = (e: unknown) => void;
const pad = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

/* ---------------------------------------------------------------- Car */

export function Car({ api, status, vehicle, onChanged, onError }: { api: ProApi; status?: Status; vehicle?: Vehicle; onChanged: () => void; onError: Fail }) {
  const set = (a: Parameters<ProApi["sim"]>[0]) => api.sim(a).then(onChanged, onError);
  const sim = status?.sim;
  const real = status?.stage === "car";
  return (
    <div className="pro-stack">
      <PageHeader title="Car" description={vehicle ? `${vehicle.model}. ${vehicle.modules.length} control units.` : "Reading the car"} actions={<Info title={real ? "Your car" : "The simulated car"}>
        {real ? (
          <>
            <p>This is the real car, read over the ENET cable. Reading is always on.</p>
            <p>Writing and clearing stay off until you switch on Real car mode. The switch turns itself off again every time you connect.</p>
            <p>Airbag, brakes, steering, driver assist, car access and the immobiliser are never written or cleared. The body module may be coded for lights only.</p>
          </>
        ) : (
          <>
            <p>This is a pretend BMW F30. Nothing here touches a real car.</p>
            <p>Connect your car below to read it. Writing to it needs Real car mode.</p>
          </>
        )}
      </Info>} />
      <div className="pro-tiles">
        <Tile icon="car" label="Car">{vehicle?.model ?? "..."}</Tile>
        <Tile icon="obd" label="Link">{status?.adapter.label ?? "..."}</Tile>
        <Tile icon="battery" label="Battery" warn={sim !== undefined && !real && sim.volts < 12.5}>{vehicle?.battery ?? "..."}</Tile>
        <Tile icon="shield" label="Writes" warn={status?.realCarMode}>{!status ? "..." : real ? (status.realCarMode ? "Real car mode on" : "Off, read only") : "Simulator only"}</Tile>
      </div>
      <Connection api={api} status={status} onChanged={onChanged} onError={onError} />
      <Panel title="Control units" icon="module" actions={<Info title="Control units">
        <p>Each tile is one computer in the car. The number is how many fault codes it holds.</p>
        <p>A lock means the unit is read only: airbag, brakes, steering, driver assist and car access are never cleared or changed here.</p>
      </Info>}>
        <div className="pro-tiles">
          {(vehicle?.modules ?? []).map((m, i) => (
            <Animate key={m.address} delay={staggerDelay(i)}>
              <a className="pro-tile-btn" href={`#/faults/${m.address}`} aria-label={`${m.name}, ${tileValue(m)}`}>
                <Tile icon={m.protected ? "lock" : "module"} label={`${m.name}  ${m.hex}`} warn={m.activeCount > 0}>{tileValue(m)}</Tile>
              </a>
            </Animate>
          ))}
        </div>
      </Panel>
      {!real && (
        <Panel title="Simulator" icon="flask" actions={<Info title="Simulator controls">
          <p>Change the pretend car to see how the checks react. Turn the battery down and try a clear: it stops before anything is sent.</p>
          <p>"Airbag case" gives the pretend airbag module a made-up fault, so you can practise the airbag investigation. Only two of those codes are real public codes.</p>
          <p>"Next write goes wrong" makes the module store a bad value once, so you can watch the saved copy go back.</p>
        </Info>}>
          <div className="pro-sim">
            <label className="pro-row"><Toggle on={sim?.ignition ?? true} onChange={(v) => set({ ignition: v })} label="Ignition" /> Ignition on</label>
            <label className="pro-row"><Toggle on={(sim?.rpm ?? 0) > 0} onChange={(v) => set({ engine: v })} label="Engine" /> Engine running</label>
            <label className="pro-row"><Toggle on={(sim?.volts ?? 12.8) < 12.5} onChange={(v) => set({ battery: v ? 11.8 : 12.8 })} label="Weak battery" /> Weak battery</label>
            <label className="pro-row"><span className="pro-muted">Airbag case</span>
              <select className="srs-select" aria-label="Airbag case on the pretend car" defaultValue={airbagCase} onChange={(e) => { airbagCase = e.target.value as SrsCaseId; void set({ srs: airbagCase }); }}>
                {SRS_CASES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
            <label className="pro-row"><Toggle on={faultArmed} onChange={(v) => { faultArmed = v; void set({ fault: v ? "corrupt-next-write" : "none" }); }} label="Next write goes wrong" /> Next write goes wrong</label>
          </div>
        </Panel>
      )}
    </div>
  );
}

/** Pick the simulator or a real car, and the per-connection Real car mode switch. */
function Connection({ api, status, onChanged, onError }: { api: ProApi; status?: Status; onChanged: () => void; onError: Fail }) {
  const [kind, setKind] = useState<"sim" | "enet">("sim");
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [fSeries, setFSeries] = useState(false);
  /** Set when the last connect was turned away because the adapter or car is not the one seen on this address before. */
  const [changed, setChanged] = useState(false);
  const real = status?.stage === "car";
  useEffect(() => setKind(real ? "enet" : "sim"), [real]);
  const connect = async (confirmed = false) => {
    setBusy(true);
    try {
      await api.connect(kind === "sim" ? { adapter: "sim" } : { adapter: "enet", host: host.trim(), ...(confirmed ? { acceptNewDevice: true as const } : {}) });
      setChanged(false);
      onChanged();
    } catch (e) {
      setChanged(/not the same as last time/.test(e instanceof Error ? e.message : String(e)));
      onChanged();
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const mode = async (on: boolean) => {
    setBusy(true);
    try {
      await api.realCar(on ? { on: true, confirm: true, fSeries } : { on: false });
      setAsking(false);
      onChanged();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Connection" icon="obd" actions={<Info title="Connecting a real car">
      <p>Plug the ENET cable into the car and the computer, turn the ignition on and leave the engine off. Use the address your cable shows, for example 169.254.1.1.</p>
      <p>Only addresses on your own network are accepted. Connecting reads the car's number and finds the control units. Nothing is changed.</p>
      <p>No real car has been tried with this app yet.</p>
    </Info>}>
      <div className="pro-stack">
        <div className="pro-row">
          <Segmented label="Car" value={kind} onChange={setKind} options={[["sim", "Simulator"], ["enet", "Real car (ENET)"]]} />
          {kind === "enet" && <Input label="ENET address" placeholder="169.254.1.1" value={host} onChange={setHost} />}
          <Button variant="secondary" icon="obd" loading={busy && !asking} disabled={kind === "enet" && !host.trim()} onClick={() => void connect(false)}>{kind === "sim" ? "Use the simulator" : "Connect"}</Button>
        </div>
        {changed && (
          <div className="pro-note warn">
            <Icon name="alert" size={16} />
            <span>The adapter or the car on this address is not the one seen before, so nothing was sent. If you changed the adapter or the car on purpose, you can connect and remember the new one.</span>
            <Button variant="danger" loading={busy} onClick={() => void connect(true)}>I changed it on purpose, connect</Button>
          </div>
        )}
        {status?.security && (
          <ul className="pro-cl" aria-label="Link security">
            {status.security.items.map((it) => (
              <li key={it.id} className={`pro-cl-row ${it.light === "green" ? "ok" : it.light === "yellow" ? "warn" : "bad"}`}>
                <Icon name={it.light === "green" ? "checkCircle" : "alert"} size={16} />
                <span><strong>{it.label}</strong> {it.text}</span>
                <span className="pro-muted">{it.light === "green" ? "OK" : it.light === "yellow" ? "Careful" : "Stop"}</span>
              </li>
            ))}
          </ul>
        )}
        {real && status && (
          <div className="pro-row">
            <label className="pro-row"><Toggle on={status.realCarMode} onChange={(v) => (v ? setAsking(true) : void mode(false))} label="Real car mode" /> Real car mode</label>
            <span className="pro-muted pro-grow">{status.realCarMode ? "On. Clears and coding go to the car, each with a saved copy first." : "Off. The car is read only."}</span>
            {status.vin && <span className="pro-muted pro-mono">{status.vin}</span>}
          </div>
        )}
      </div>
      <Dialog open={asking} onClose={() => setAsking(false)} width={520} title="Switch on Real car mode?"
        footer={<><Button variant="tertiary" onClick={() => setAsking(false)}>Cancel</Button><Button variant="danger" loading={busy} disabled={!fSeries || !status?.bodyModuleFound} onClick={() => void mode(true)}>Switch on for this connection</Button></>}>
        <div className="pro-stack">
          <p className="pro-note warn"><Icon name="alert" size={16} />No real car has been tried with this app. The coding data for a real car is unverified.</p>
          <div className="pro-text">
            <p>While it is on, you can clear fault codes and code the entries marked Unverified.</p>
            <p>Every change still saves a copy to disk first, checks the battery, ignition and the car's number, reads the result back and puts the copy back if anything differs.</p>
            <p>Airbag, brakes, steering, driver assist, car access and the immobiliser stay read only. Emissions codes are never hidden. Mileage is never changed.</p>
            <p>It turns itself off when you connect again.</p>
            {status && !status.bodyModuleFound && <p className="pro-note warn"><Icon name="alert" size={16} />The body module (FEM) did not answer the scan, so this may not be an F-series car. Real car mode cannot go on.</p>}
            <Checkbox checked={fSeries} onChange={setFSeries} label={status?.fSeriesAck ?? "This car is an F-series BMW (F30, F10, ...)"} />
          </div>
        </div>
      </Dialog>
    </Panel>
  );
}
let faultArmed = false;
let airbagCase: SrsCaseId = "clean";

const tileValue = (m: ModuleRow) => (!m.answered ? "Did not answer" : m.faultCount === 0 ? "No codes" : `${m.faultCount} code${m.faultCount === 1 ? "" : "s"}`);

/* ------------------------------------------------------------- Faults */

function FaultLine({ f }: { f: FaultRow }) {
  return (
    <div className="pro-fault">
      <span className="pro-code">{f.code}</span>
      <span>{f.text}</span>
      <span className="pro-badges">
        {f.permanent ? <Badge tone="alert" icon="lock">Permanent</Badge> : f.active ? <Badge tone="warn">Stored</Badge> : f.pending ? <Badge tone="neutral">Pending</Badge> : <Badge tone="neutral">Stored</Badge>}
      </span>
    </div>
  );
}

/** An airbag row: the three code bytes as the module sent them, our line only where a public source names the code, and the state in full. Never shortened, never left out. */
function SrsFaultLine({ f, simulated }: { f: FaultRow; simulated: boolean }) {
  const c = classifySrsCode(f.raw, simulated);
  const state = srsStateOf(f.status);
  const lamp = (f.status & 0x80) !== 0;
  return (
    <div className="pro-fault">
      <span className="pro-code">{f.raw}</span>
      <span>{c.known ? c.title : "Airbag code we do not know. Raw bytes only."}</span>
      <span className="pro-badges">
        <Badge tone={state === "active" ? "alert" : "warn"}>{SRS_STATE_WORD[state]}</Badge>
        {lamp && <Badge tone="alert" icon="alert">Light requested</Badge>}
      </span>
    </div>
  );
}

/** The airbag module's panel always carries the way in to the investigation, whatever it holds. Nothing here hides a code. */
function SrsLink({ m }: { m: ModuleFaultsReply }) {
  const bad = !m.answered || m.faults.length > 0;
  return (
    <div className={`srs-link ${bad ? "alert" : "ok"}`}>
      <Icon name={bad ? "alert" : "shield"} size={16} />
      <span className="pro-grow">{!m.answered ? "The airbag module did not answer. That is not the same as no fault." : m.faults.length > 0 ? "The airbag module holds codes. Find out what they mean and what to check." : "No airbag codes stored. If the airbag light is on, investigate anyway."}</span>
      <Button variant={bad ? "primary" : "secondary"} size="sm" icon="shield" href="#/srs">Investigate</Button>
    </div>
  );
}

export function Faults({ api, vehicle, focus, onChanged, onError }: { api: ProApi; vehicle?: Vehicle; focus?: number; onChanged: () => void; onError: Fail }) {
  const [mods, setMods] = useState<ModuleFaultsReply[]>();
  const [plan, setPlan] = useState<ClearPlan>();
  const [run, setRun] = useState<ClearRun>();
  const load = useCallback(async () => {
    if (!vehicle) return;
    try {
      setMods(await Promise.all(vehicle.modules.map((m) => api.faults({ target: m.address }))));
    } catch (e) {
      onError(e);
    }
  }, [api, vehicle, onError]);
  useEffect(() => void load(), [load]);

  const review = async (scope: { scope: "car" } | { scope: "module"; target: number }) => {
    try {
      setRun(undefined);
      setPlan(await api.clearPlan(scope));
    } catch (e) {
      onError(e);
    }
  };
  const shown = (mods ?? []).filter((m) => (focus === undefined ? m.faults.length > 0 || !m.answered : m.address === focus));
  const total = (mods ?? []).reduce((n, m) => n + m.faults.length, 0);
  return (
    <div className="pro-stack">
      <PageHeader
        title={focus === undefined ? "Faults" : (mods?.find((m) => m.address === focus)?.name ?? "Faults")}
        description={mods ? `${total} code${total === 1 ? "" : "s"} in the car` : "Reading every control unit"}
        actions={
          <>
            {focus !== undefined && <Button variant="tertiary" icon="chevronLeft" href="#/faults">All faults</Button>}
            <Info title="Clearing faults">
              <p>Clear removes the stored codes in one control unit. Hard clear does it for the whole car and also erases the history saved with each code.</p>
              <p>A saved copy is made first. After the clear we read everything again and tell you what came back and why.</p>
              <p>Permanent emissions codes are shown but never cleared. The car's own computer removes them after it passes its own tests. We never hide an emissions fault.</p>
            </Info>
            <Button variant="danger" icon="refresh" onClick={() => void review({ scope: "car" })}>Hard clear</Button>
          </>
        }
      />
      {mods && shown.length === 0 && <EmptyState title="No codes" icon="checkCircle">Every control unit that answered has an empty fault memory.</EmptyState>}
      {shown.map((m, i) => (
        <Animate key={m.address} delay={staggerDelay(i)}>
          <Panel
            flush
            title={
              <span className="pro-modhead">
                {m.name} <span className="pro-muted pro-mono">0x{pad(m.address)}</span>
                {m.protected && <Badge tone="neutral" icon="lock">Read only</Badge>}
                {!m.answered && <Badge tone="warn">Did not answer</Badge>}
              </span>
            }
            actions={
              <span className="pro-row">
                {m.protected && m.reason && <Info title={`${m.name} is read only`}><p>{m.reason}</p></Info>}
                <Button variant="secondary" size="sm" icon="refresh" disabled={m.protected || !m.answered || m.faults.length === 0} onClick={() => void review({ scope: "module", target: m.address })}>Clear</Button>
              </span>
            }
          >
            {m.address === SRS_ADDRESS && <SrsLink m={m} />}
            {m.faults.map((f) => (m.address === SRS_ADDRESS ? <SrsFaultLine key={f.raw} f={f} simulated={vehicle?.adapter.grade !== "car"} /> : <FaultLine key={f.code} f={f} />))}
            {m.answered && m.faults.length === 0 && <p className="pro-muted pro-fault">No codes stored.</p>}
            {!m.answered && <p className="pro-muted pro-fault">The unit did not answer, so we cannot say it is empty.</p>}
          </Panel>
        </Animate>
      ))}
      <ClearDialog api={api} plan={plan} run={run} onClose={() => { setPlan(undefined); setRun(undefined); }} onRun={(r) => { setRun(r); void load(); onChanged(); }} onError={onError} />
    </div>
  );
}

const OUTCOME: Record<string, { word: string; tone: "neutral" | "warn" | "alert" | "accent" }> = {
  cleared: { word: "Cleared", tone: "accent" },
  "came-back": { word: "Came back", tone: "warn" },
  "not-clearable": { word: "Cannot clear", tone: "alert" },
  new: { word: "New", tone: "warn" },
  "did-not-answer": { word: "No answer", tone: "warn" },
  skipped: { word: "Left alone", tone: "neutral" },
  refused: { word: "Not cleared", tone: "alert" },
};

function ClearDialog({ api, plan, run, onClose, onRun, onError }: { api: ProApi; plan?: ClearPlan; run?: ClearRun; onClose: () => void; onRun: (r: ClearRun) => void; onError: Fail }) {
  const [reason, setReason] = useState<"repair done" | "testing" | "other">("repair done");
  const [checks, setChecks] = useState<CheckTile[]>();
  const [busy, setBusy] = useState(false);
  const ctl = useJobControl(api, busy, onError);
  useEffect(() => {
    setChecks(undefined);
    if (plan && !run) void api.checks().then(setChecks, onError);
  }, [api, plan, run, onError]);
  const go = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      onRun(await api.clearRun({ planId: plan.id, reason, confirm: true }));
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const blocked = checks?.some((c) => !c.ok) ?? true;
  return (
    <Dialog
      open={plan !== undefined}
      onClose={busy ? () => undefined : onClose}
      width={620}
      title={plan?.title ?? ""}
      footer={
        run ? (
          <Button variant="primary" onClick={onClose}>Close</Button>
        ) : (
          <FootBar ctl={ctl} idle={plan?.refused ? "" : "You can cancel while it runs. Codes already cleared stay cleared."}>
            <CancelSlot ctl={ctl} closeLabel="Cancel" onClose={onClose} />
            <Button variant="danger" loading={busy} disabled={!!plan?.refused || blocked} onClick={() => void go()}>{plan?.mode === "hard-clear" ? "Hard clear the car" : "Clear codes"}</Button>
          </FootBar>
        )
      }
    >
      {plan && !run && (
        <div className="pro-stack">
          {plan.refused ? <p className="pro-note warn"><Icon name="lock" size={16} />{plan.refused}</p> : (
            <>
              <div>{plan.lines.map((l) => <p className="pro-note" key={l}>{l}</p>)}</div>
              {plan.warning && <p className="pro-note warn"><Icon name="alert" size={16} />{plan.warning}</p>}
              {checks ? <CheckTiles tiles={checks} /> : <p className="pro-muted">Checking the car</p>}
              <div className="pro-row">
                <span className="pro-muted">Why are you clearing?</span>
                <Segmented size="sm" label="Reason" value={reason} onChange={setReason} options={[["repair done", "Repair done"], ["testing", "Testing"], ["other", "Other"]]} />
                <Info title="Why we ask">
                  <p>It goes in your log on this computer. It does not stop anything.</p>
                  <p>We never help hide a fault before an inspection. Clearing only removes what is stored: if the cause is still there, the code comes back.</p>
                </Info>
              </div>
            </>
          )}
        </div>
      )}
      {run && <ClearResult run={run} />}
    </Dialog>
  );
}

function ClearResult({ run }: { run: ClearRun }) {
  const w = jobWord(run.job);
  const r = run.report;
  return (
    <div className="pro-stack">
      <div className="pro-row"><Badge tone={w.tone === "ok" ? "accent" : w.tone === "alert" ? "alert" : "warn"}>{run.job.cancelled || run.job.cancelIgnored ? w.word : (r?.headline ?? w.word)}</Badge><span className="pro-muted">{run.job.reason ?? w.line}</span></div>
      <CancelLate job={run.job} />
      {r && (
        <>
          <div>{r.lines.map((l) => <p className="pro-note" key={l}>{l}</p>)}</div>
          {r.modules.map((m) => (
            <div key={m.address}>
              <strong>{m.name}</strong> <span className="pro-muted pro-mono">0x{pad(m.address)}</span>
              {m.codes.map((c) => (
                <div className="pro-outcome" key={c.code}>
                  <span className="pro-code">{c.code}</span>
                  <span>{c.note}</span>
                  <Badge tone={OUTCOME[c.outcome]?.tone ?? "neutral"}>{OUTCOME[c.outcome]?.word ?? c.outcome}</Badge>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
      <Timeline job={run.job} />
      <Checklist job={run.job} />
    </div>
  );
}

/* ------------------------------------------------------------- Coding */

export function Coding({ api, status, onChanged, onError }: { api: ProApi; status?: Status; onChanged: () => void; onError: Fail }) {
  const [features, setFeatures] = useState<Feature[]>();
  const stage = status?.stage;
  const load = useCallback(() => api.codingList().then(setFeatures, onError), [api, onError, stage]);
  useEffect(() => void load(), [load]);
  const real = status?.stage === "car";
  return (
    <div className="pro-stack">
      <PageHeader title="Coding" description={real ? "Change how your car behaves. Unverified entries only." : "Change how the car behaves. Practice on the simulated car."} actions={<Info title="How coding is kept safe">
        <p>Every change follows the same steps: read, save a copy, show you the exact change, ask you, write, read back, compare. If anything differs, the saved copy goes back.</p>
        <p>Each entry shows how sure we are. Simulated means invented data for the pretend car, and it is never written to a real car. Unverified means a candidate for a real car that nobody has checked yet.</p>
        <p>An unverified entry needs Real car mode and your agreement. If the car does not have the block we expect, the job stops at the saved copy and nothing is changed.</p>
      </Info>} />
      {real && !status?.realCarMode && <p className="pro-note warn"><Icon name="lock" size={16} />Real car mode is off, so this page is read only. Switch it on from the Car page.</p>}
      {features?.map((f) => <FeatureCard key={f.id} api={api} f={f} status={status} onDone={() => { void load(); onChanged(); }} onError={onError} />)}
      {features && features.length === 0 && <EmptyState title="Nothing yet">No coding features are known yet.</EmptyState>}
    </div>
  );
}

type Stage = { s: "idle" } | { s: "review"; p: Proposal; step: 1 | 2; job: JobReport } | { s: "stopped"; job: JobReport } | { s: "result"; job: JobReport; done?: { from: string; to: string; backupId: string } };

function FeatureCard({ api, f, status, onDone, onError }: { api: ProApi; f: Feature; status?: Status; onDone: () => void; onError: Fail }) {
  const cur = "raw" in f.current ? f.current : undefined;
  const [value, setValue] = useState<string>(() => String(cur ? (cur.raw === 0 ? 2 : 0) : 0));
  const [stage, setStage] = useState<Stage>({ s: "idle" });
  const [name, setName] = useState("Owner");
  const [busy, setBusy] = useState(false);
  const [undone, setUndone] = useState<{ ok: boolean; text: string }>();
  const [agreed, setAgreed] = useState(false);
  const ctl = useJobControl(api, busy, onError);
  const real = f.scope === "car";
  // A stopped put-back blocks every write until the owner closes it (the banner above explains how).
  const locked = (real && !status?.realCarMode) || status?.carLock?.state === "other" || status?.carLock?.state === "waiting" || (status?.stoppedWrites.length ?? 0) > 0;
  const ack = f.needsAck ? agreed : undefined;
  const ackArg = ack === undefined ? {} : { ack };

  const review = async () => {
    setBusy(true);
    try {
      const r = await api.codingPlan({ feature: f.id, value: Number(value), ...ackArg });
      setStage(r.proposal ? { s: "review", p: r.proposal, step: 1, job: r.job } : { s: "stopped", job: r.job });
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const write = async (p: Proposal) => {
    setBusy(true);
    try {
      const r = await api.codingApply({ proposalId: p.id, name, confirm: true, ...ackArg });
      setUndone(undefined);
      setStage({ s: "result", job: r.job, ...(r.done ? { done: r.done } : {}) });
      onDone();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const undo = async (backupId: string) => {
    setBusy(true);
    try {
      const r = await api.codingUndo({ backupId, feature: f.id, ...ackArg });
      const ok = r.job.state === "done";
      // The reason is the module's own plain answer: stopped by you, refused because the module holds something else, and so on.
      setUndone({ ok, text: ok ? `Put back to ${r.restored}` : (r.job.reason ?? "Could not undo") });
      toast(ok ? "Put back from the saved copy" : "Undo did not go ahead");
      onDone();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const close = () => setStage({ s: "idle" });
  const review2 = stage.s === "review" ? stage : undefined;
  return (
    <Panel
      title={f.name}
      icon="sliders"
      actions={
        <span className="pro-row">
          <RiskBadge risk={f.risk} />
          <Badge tone={f.confidence === "unverified" ? "warn" : "neutral"} icon={f.confidence === "unverified" ? "alert" : "flask"}>{f.confidenceWord}</Badge>
          <Info title={f.name}>
            <p>{f.what}</p>
            <p>{f.confidenceLine}</p>
            <p>Amber means other road users can see the change, so it needs a charger on a real car, a saved copy and two confirmations.</p>
            <p>{f.law}</p>
            <p>Undo: {f.undo}</p>
          </Info>
        </span>
      }
    >
      <KeyValues cols={3} items={[["Control unit", f.module.role], ["Now", <Stat key="n" label="" size="sm" value={cur ? cur.label : "error" in f.current ? f.current.error : ""} />], ["Software tested", f.testedSoftware.length > 0 ? f.testedSoftware.join(", ") : "None. Nobody has tested it."]]} />
      {f.needsAck && (
        <div className="pro-stack">
          <p className="pro-note warn"><Icon name="alert" size={16} />{f.confidenceLine}</p>
          <Checkbox checked={agreed} onChange={setAgreed} label={status?.realCarAck ?? "I will test this on my car"} />
        </div>
      )}
      <div className="pro-row">
        <span className="pro-muted">Change to</span>
        <Segmented label="New value" value={value} onChange={setValue} options={f.values.map((v) => [String(v.raw), v.label] as const)} />
        <Button variant="primary" loading={busy && stage.s === "idle"} disabled={locked || (f.needsAck && !agreed) || cur?.raw === Number(value)} onClick={() => void review()}>Review change</Button>
        <CancelSlot ctl={ctl} quiet={stage.s !== "idle"} />
      </div>
      {stage.s === "idle" && <CancelNote ctl={ctl} hidden />}
      {undone && <p className={`pro-note ${undone.ok ? "" : "warn"}`}><Icon name={undone.ok ? "check" : "alert"} size={16} />{undone.text}</p>}

      <Dialog open={stage.s !== "idle"} onClose={busy ? () => undefined : close} width={640} title={stage.s === "review" ? `Review: ${f.name}` : stage.s === "result" ? jobWord(stage.job).word : "Stopped"}
        footer={
          review2 ? (
            <FootBar ctl={ctl} idle={review2.step === 2 ? "You can cancel while it runs." : ""}>
              <CancelSlot ctl={ctl} closeLabel="Cancel" onClose={close} />
              {review2.step === 1
                ? <Button variant="primary" onClick={() => setStage({ ...review2, step: 2 })} disabled={review2.p.checks.some((c) => !c.ok)}>Continue</Button>
                : <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void write(review2.p)}>{real ? "Write to my car" : "Write to the simulated module"}</Button>}
            </FootBar>
          ) : stage.s === "result" && stage.done ? (
            <FootBar ctl={ctl} idle="Undo only goes ahead while the module still holds what this change wrote.">
              <Button variant="secondary" loading={busy} icon="refresh" onClick={() => void undo(stage.done!.backupId).then(close)}>Undo from the saved copy</Button>
              <CancelSlot ctl={ctl} closeLabel="Close" onClose={close} />
            </FootBar>
          ) : <Button variant="primary" onClick={close}>Close</Button>
        }
      >
        {review2 && (
          <div className="pro-stack">
            <div className="pro-change">
              <div><div className="pro-muted">Now</div><div className="pro-change-v">{review2.p.from.label}</div></div>
              <Icon name="arrowRight" size={18} />
              <div><div className="pro-muted">After</div><div className="pro-change-v">{review2.p.to.label}</div></div>
            </div>
            <CheckTiles tiles={[...review2.p.checks, { id: "backup" as never, label: "Backup", ok: true, detail: "Saved and read back" }]} />
            <Checklist job={review2.job} />
            {review2.p.warnings.map((w) => <p className="pro-note warn" key={w}><Icon name="alert" size={16} />{w}</p>)}
            <details>
              <summary className="pro-muted">Advanced: the exact bytes</summary>
              <table className="pro-bytes"><thead><tr><th>Block</th><th>Byte</th><th>Before</th><th>After</th><th>What</th></tr></thead>
                <tbody>{review2.p.bytes.map((b) => <tr key={`${b.did}-${b.offset}`}><td>0x{b.did.toString(16)}</td><td>{b.offset}</td><td>{pad(b.before)}</td><td>{pad(b.after)}</td><td>{b.kind === "checksum" ? "checksum" : "setting"}</td></tr>)}</tbody></table>
            </details>
            {review2.step === 2 && (
              <div className="pro-stack">
                <p className="pro-note"><Icon name="info" size={16} />Second confirmation. This writes to {real ? "your car" : "the simulated module"}, reads it back, and puts the copy back if anything differs.</p>
                <Input label="Your name, saved with the change" value={name} onChange={setName} />
              </div>
            )}
          </div>
        )}
        {stage.s === "stopped" && (
          <div className="pro-stack">
            <p className="pro-note warn"><Icon name="alert" size={16} />{stage.job.reason}</p>
            <CancelLate job={stage.job} />
            <Timeline job={stage.job} />
            <Checklist job={stage.job} />
          </div>
        )}
        {stage.s === "result" && (
          <div className="pro-stack">
            <p className="pro-note">{stage.job.reason ?? jobWord(stage.job).line}</p>
            <CancelLate job={stage.job} />
            {stage.done && <p className="pro-note"><Icon name="checkCircle" size={16} />{stage.done.from} to {stage.done.to}</p>}
            <Timeline job={stage.job} />
            <Checklist job={stage.job} />
          </div>
        )}
      </Dialog>
    </Panel>
  );
}

/* ------------------------------------------------------------ Backups */

const KIND: Record<string, string> = {
  "fault-snapshot": "Fault codes before a clear",
  adaptations: "Learned values",
  "coding-backup": "Coding before a change",
  "clear-report": "Clear report",
  "coding-change": "Coding change record",
  checklist: "Check results",
};

export function Backups({ api, onError }: { api: ProApi; onError: Fail }) {
  const [items, setItems] = useState<VaultMeta[]>();
  const [results, setResults] = useState<VaultMeta[]>();
  useEffect(() => void api.vault().then(setItems, onError), [api, onError]);
  useEffect(() => void api.checkResults().then(setResults, onError), [api, onError]);
  return (
    <div className="pro-stack">
      <PageHeader title="Backups" description="Everything saved before a change. Never deleted by the app." actions={<Info title="The vault">
        <p>Every file is a plain text copy with a fingerprint. Each one is checked when you open this page. A file that fails the check is shown, not hidden.</p>
        <p>This is your way back, so the app never deletes anything here.</p>
      </Info>} />
      {items && items.length === 0 && <EmptyState title="Nothing saved yet" icon="backup">A copy appears here before the first clear or coding change.</EmptyState>}
      {items && items.length > 0 && (
        <Panel flush>
          {items.map((m, i) => (
            <Animate key={m.id} delay={staggerDelay(i)}>
              <div className="pro-fault">
                <span className="pro-mono">#{m.seq}</span>
                <span><strong>{KIND[m.kind] ?? m.kind}</strong><br /><span className="pro-muted">{m.label}, {m.created.slice(0, 16).replace("T", " ")}</span></span>
                <span className="pro-badges">{m.ok ? <Badge tone="neutral" icon="check">Checked</Badge> : <Badge tone="alert" icon="alert">{m.problem ?? "Bad"}</Badge>}</span>
              </div>
            </Animate>
          ))}
        </Panel>
      )}
      {results && results.length > 0 && (
        <>
          <PageHeader title="Check results" description="What the checklists found before, during and after each job. Saved the same way, never deleted." />
          <Panel flush>
            {results.map((m) => (
              <div className="pro-fault" key={m.id}>
                <span className="pro-mono">#{m.seq}</span>
                <span><strong>{KIND.checklist}</strong><br /><span className="pro-muted">{m.label}, {m.created.slice(0, 16).replace("T", " ")}</span></span>
                <span className="pro-badges">{m.ok ? <Badge tone="neutral" icon="check">Checked</Badge> : <Badge tone="alert" icon="alert">{m.problem ?? "Bad"}</Badge>}</span>
              </div>
            ))}
          </Panel>
        </>
      )}
    </div>
  );
}
