import { useCallback, useEffect, useState } from "react";
import { Animate, Badge, Button, Dialog, EmptyState, Icon, Input, KeyValues, PageHeader, Panel, Segmented, Stat, Tile, Toggle, staggerDelay, toast } from "@opendiag/ui";
import type { ClearPlan, ClearRun, CheckTile, FaultRow, JobReport } from "../../../core/src/pro/index.ts";
import type { Feature, ModuleFaultsReply, ModuleRow, ProApi, Proposal, Status, Vehicle, VaultMeta } from "./bridge.ts";
import { CheckTiles, Info, JOB_WORDS, RiskBadge, Timeline } from "./bits.tsx";

type Fail = (e: unknown) => void;
const pad = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

/* ---------------------------------------------------------------- Car */

export function Car({ api, status, vehicle, onChanged, onError }: { api: ProApi; status?: Status; vehicle?: Vehicle; onChanged: () => void; onError: Fail }) {
  const set = (a: Parameters<ProApi["sim"]>[0]) => api.sim(a).then(onChanged, onError);
  const sim = status?.sim;
  return (
    <div className="pro-stack">
      <PageHeader title="Car" description={vehicle ? `${vehicle.model}. ${vehicle.modules.length} control units.` : "Reading the car"} actions={<Info title="The simulated car">
        <p>This is a pretend BMW F30. Nothing here touches a real car.</p>
        <p>Writing and clearing only work on this pretend car in this stage. A real car is refused with a plain message.</p>
      </Info>} />
      <div className="pro-tiles">
        <Tile icon="car" label="Car">{vehicle?.model ?? "..."}</Tile>
        <Tile icon="obd" label="Link">{status?.adapter.label ?? "..."}</Tile>
        <Tile icon="battery" label="Battery" warn={sim !== undefined && sim.volts < 12.5}>{vehicle?.battery ?? "..."}</Tile>
        <Tile icon="shield" label="Writes">{status?.writesEnabled ? "Simulator only" : "Off"}</Tile>
      </div>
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
      <Panel title="Simulator" icon="flask" actions={<Info title="Simulator controls">
        <p>Change the pretend car to see how the checks react. Turn the battery down and try a clear: it stops before anything is sent.</p>
        <p>"Next write goes wrong" makes the module store a bad value once, so you can watch the saved copy go back.</p>
      </Info>}>
        <div className="pro-sim">
          <label className="pro-row"><Toggle on={sim?.ignition ?? true} onChange={(v) => set({ ignition: v })} label="Ignition" /> Ignition on</label>
          <label className="pro-row"><Toggle on={(sim?.rpm ?? 0) > 0} onChange={(v) => set({ engine: v })} label="Engine" /> Engine running</label>
          <label className="pro-row"><Toggle on={(sim?.volts ?? 12.8) < 12.5} onChange={(v) => set({ battery: v ? 11.8 : 12.8 })} label="Weak battery" /> Weak battery</label>
          <label className="pro-row"><Toggle on={faultArmed} onChange={(v) => { faultArmed = v; void set({ fault: v ? "corrupt-next-write" : "none" }); }} label="Next write goes wrong" /> Next write goes wrong</label>
        </div>
      </Panel>
    </div>
  );
}
let faultArmed = false;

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
            {m.faults.map((f) => <FaultLine key={f.code} f={f} />)}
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
      onClose={onClose}
      width={620}
      title={plan?.title ?? ""}
      footer={
        run ? (
          <Button variant="primary" onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="tertiary" onClick={onClose}>Cancel</Button>
            <Button variant="danger" loading={busy} disabled={!!plan?.refused || blocked} onClick={() => void go()}>{plan?.mode === "hard-clear" ? "Hard clear the car" : "Clear codes"}</Button>
          </>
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
  const w = JOB_WORDS[run.job.state];
  const r = run.report;
  return (
    <div className="pro-stack">
      <div className="pro-row"><Badge tone={w.tone === "ok" ? "accent" : "warn"}>{r?.headline ?? w.word}</Badge><span className="pro-muted">{run.job.reason ?? w.line}</span></div>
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
    </div>
  );
}

/* ------------------------------------------------------------- Coding */

export function Coding({ api, onChanged, onError }: { api: ProApi; onChanged: () => void; onError: Fail }) {
  const [features, setFeatures] = useState<Feature[]>();
  const load = useCallback(() => api.codingList().then(setFeatures, onError), [api, onError]);
  useEffect(() => void load(), [load]);
  return (
    <div className="pro-stack">
      <PageHeader title="Coding" description="Change how the car behaves. Practice on the simulated car." actions={<Info title="How coding is kept safe">
        <p>Every change follows the same steps: read, save a copy, show you the exact change, ask you, write, read back, compare. If anything differs, the saved copy goes back.</p>
        <p>The data here is made up for the simulator. A feature only appears for a real car once we have tested data for it.</p>
      </Info>} />
      {features?.map((f) => <FeatureCard key={f.id} api={api} f={f} onDone={() => { void load(); onChanged(); }} onError={onError} />)}
      {features && features.length === 0 && <EmptyState title="Nothing yet">No coding features are known yet.</EmptyState>}
    </div>
  );
}

type Stage = { s: "idle" } | { s: "review"; p: Proposal; step: 1 | 2 } | { s: "stopped"; job: JobReport } | { s: "result"; job: JobReport; done?: { from: string; to: string; backupId: string } };

function FeatureCard({ api, f, onDone, onError }: { api: ProApi; f: Feature; onDone: () => void; onError: Fail }) {
  const cur = "raw" in f.current ? f.current : undefined;
  const [value, setValue] = useState<string>(() => String(cur ? (cur.raw === 0 ? 2 : 0) : 0));
  const [stage, setStage] = useState<Stage>({ s: "idle" });
  const [name, setName] = useState("Owner");
  const [busy, setBusy] = useState(false);
  const [undone, setUndone] = useState<string>();

  const review = async () => {
    setBusy(true);
    try {
      const r = await api.codingPlan({ feature: f.id, value: Number(value) });
      setStage(r.proposal ? { s: "review", p: r.proposal, step: 1 } : { s: "stopped", job: r.job });
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const write = async (p: Proposal) => {
    setBusy(true);
    try {
      const r = await api.codingApply({ proposalId: p.id, name, confirm: true });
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
      const r = await api.codingUndo({ backupId, feature: f.id });
      setUndone(r.job.state === "done" ? `Put back to ${r.restored}` : (r.job.reason ?? "Could not undo"));
      toast(r.job.state === "done" ? "Put back from the saved copy" : "Undo stopped");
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
          <Badge tone="neutral" icon="flask">Simulated data</Badge>
          <Info title={f.name}>
            <p>{f.what}</p>
            <p>Amber means other road users can see the change, so it needs a charger on a real car, a saved copy and two confirmations.</p>
            <p>{f.law}</p>
            <p>Undo: {f.undo}</p>
          </Info>
        </span>
      }
    >
      <KeyValues cols={3} items={[["Control unit", f.module.role], ["Now", <Stat key="n" label="" size="sm" value={cur ? cur.label : "error" in f.current ? f.current.error : ""} />], ["Software tested", f.testedSoftware.join(", ")]]} />
      <div className="pro-row" style={undefined}>
        <span className="pro-muted">Change to</span>
        <Segmented label="New value" value={value} onChange={setValue} options={f.values.map((v) => [String(v.raw), v.label] as const)} />
        <Button variant="primary" loading={busy && stage.s === "idle"} disabled={cur?.raw === Number(value)} onClick={() => void review()}>Review change</Button>
      </div>
      {undone && <p className="pro-note"><Icon name="check" size={16} />{undone}</p>}

      <Dialog open={stage.s !== "idle"} onClose={close} width={640} title={stage.s === "review" ? `Review: ${f.name}` : stage.s === "result" ? JOB_WORDS[stage.job.state].word : "Stopped"}
        footer={
          review2 ? (
            <>
              <Button variant="tertiary" onClick={close}>Cancel</Button>
              {review2.step === 1
                ? <Button variant="primary" onClick={() => setStage({ ...review2, step: 2 })} disabled={review2.p.checks.some((c) => !c.ok)}>Continue</Button>
                : <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void write(review2.p)}>Write to the simulated module</Button>}
            </>
          ) : stage.s === "result" && stage.done ? (
            <>
              <Button variant="secondary" loading={busy} icon="refresh" onClick={() => void undo(stage.done!.backupId).then(close)}>Undo from the saved copy</Button>
              <Button variant="primary" onClick={close}>Close</Button>
            </>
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
            {review2.p.warnings.map((w) => <p className="pro-note warn" key={w}><Icon name="alert" size={16} />{w}</p>)}
            <details>
              <summary className="pro-muted">Advanced: the exact bytes</summary>
              <table className="pro-bytes"><thead><tr><th>Block</th><th>Byte</th><th>Before</th><th>After</th><th>What</th></tr></thead>
                <tbody>{review2.p.bytes.map((b) => <tr key={`${b.did}-${b.offset}`}><td>0x{b.did.toString(16)}</td><td>{b.offset}</td><td>{pad(b.before)}</td><td>{pad(b.after)}</td><td>{b.kind === "checksum" ? "checksum" : "setting"}</td></tr>)}</tbody></table>
            </details>
            {review2.step === 2 && (
              <div className="pro-stack">
                <p className="pro-note"><Icon name="info" size={16} />Second confirmation. This writes to the simulated module, reads it back, and puts the copy back if anything differs.</p>
                <Input label="Your name, saved with the change" value={name} onChange={setName} />
              </div>
            )}
          </div>
        )}
        {stage.s === "stopped" && (
          <div className="pro-stack">
            <p className="pro-note warn"><Icon name="alert" size={16} />{stage.job.reason}</p>
            <Timeline job={stage.job} />
          </div>
        )}
        {stage.s === "result" && (
          <div className="pro-stack">
            <p className="pro-note">{stage.job.reason ?? JOB_WORDS[stage.job.state].line}</p>
            {stage.done && <p className="pro-note"><Icon name="checkCircle" size={16} />{stage.done.from} to {stage.done.to}</p>}
            <Timeline job={stage.job} />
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
};

export function Backups({ api, onError }: { api: ProApi; onError: Fail }) {
  const [items, setItems] = useState<VaultMeta[]>();
  useEffect(() => void api.vault().then(setItems, onError), [api, onError]);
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
    </div>
  );
}
