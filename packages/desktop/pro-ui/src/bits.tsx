import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Animate, Badge, Button, Checkbox, Dialog, Icon, Panel, staggerDelay, toast } from "@opendiag/ui";
import type { StatusTone } from "@opendiag/ui";
import type { CheckResult, CheckTile, ChecklistReport, JobReport, StepRecord } from "../../../core/src/pro/index.ts";
import type { ProApi, RunningJob, SafeMode, Status } from "./bridge.ts";
import { announceNext, newAnnouncer } from "./countdown-announce.ts";
import { isStopKey, remainingNow, safeModeStrip, STOP_KEYS } from "./safe-mode.ts";
import { canClose, cancelView, needsAsking, stoppedText, stoppedWord } from "./job-controls.ts";
import type { CancelView } from "./job-controls.ts";

/** The info button: a small round button that opens a plain explanation. Every explanation lives behind one. */
export function Info({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ui-iconbtn ui-iconbtn-soft pro-info" aria-label={`Info: ${title}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="info" size={14} />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title} width={460}>
        <div className="pro-text">{children}</div>
      </Dialog>
    </>
  );
}

/** One tile per precheck. Green is a word and an icon too, never colour alone. */
export function CheckTiles({ tiles }: { tiles: readonly CheckTile[] }) {
  return (
    <div className="pro-checks">
      {tiles.map((t, i) => (
        <Animate key={t.id} delay={staggerDelay(i)} type="rise">
          <div className={`pro-check ${t.ok ? "ok" : "bad"}`}>
            <Icon name={t.ok ? "checkCircle" : "alert"} size={16} />
            <div>
              <div className="pro-check-label">{t.label}</div>
              <div className="pro-check-detail">{t.detail}</div>
            </div>
          </div>
        </Animate>
      ))}
    </div>
  );
}

const STATE: Record<StepRecord["state"], { icon: string; word: string }> = {
  waiting: { icon: "clock", word: "Waiting" },
  running: { icon: "refresh", word: "Running" },
  ok: { icon: "checkCircle", word: "Done" },
  failed: { icon: "alert", word: "Stopped" },
  skipped: { icon: "flat", word: "Not run" },
  undone: { icon: "refresh", word: "Put back" },
  "undo-failed": { icon: "alert", word: "Could not put back" },
};

export const JOB_WORDS: Record<JobReport["state"], { word: string; tone: StatusTone; line: string }> = {
  done: { word: "Done", tone: "ok", line: "Finished and checked." },
  aborted: { word: "Stopped, nothing changed", tone: "warn", line: "Nothing was sent to the car." },
  "rolled-back": { word: "Put back", tone: "warn", line: "It did not work, so the saved copy was put back and checked." },
  "rollback-failed": { word: "Needs attention", tone: "alert", line: "The copy was not put back: it failed, or another window or tool changed the module, or this window lost its hold on the car. Do not drive or code. Check the car and use the vault." },
  changed: { word: "Changed", tone: "warn", line: "The clear was sent. The saved copy is in the vault." },
};

/** The word and the tone for a finished job. A job that was stopped by Cancel, or that Cancel reached too late, says so. */
export function jobWord(job: Pick<JobReport, "state" | "cancelled" | "cancelIgnored">): { word: string; tone: StatusTone; line: string } {
  const base = JOB_WORDS[job.state];
  const s = stoppedWord(job);
  return s ? { ...base, word: s.word, tone: s.tone === "alert" ? "alert" : s.tone === "ok" ? "ok" : "warn" } : base;
}

/** Every step of a job, in order, with the plain result next to it. */
export function Timeline({ job }: { job: JobReport }) {
  return (
    <ol className="pro-steps" aria-label="Steps">
      {job.steps.map((s, i) => (
        <Animate key={s.id} as="li" delay={staggerDelay(i)} type="rise">
          <span className={`pro-step ${s.state}`}>
            <Icon name={STATE[s.state].icon} size={15} />
            <span className="pro-step-label">{s.label}</span>
            <span className="pro-step-detail">{s.state === "undone" ? "Written, then put back" : (s.detail ?? STATE[s.state].word)}</span>
          </span>
        </Animate>
      ))}
    </ol>
  );
}

export function RiskBadge({ risk }: { risk: "green" | "amber" }) {
  return risk === "amber" ? <Badge tone="warn" icon="alert">Amber</Badge> : <Badge tone="neutral">Green</Badge>;
}

const PHASE_WORDS: Record<ChecklistReport["phase"], string> = { pre: "Before anything is sent", in: "Just before the write", post: "After the write" };

/** Green, yellow or red. The word and the icon say it too, never colour alone. */
function tone(r: CheckResult): "ok" | "warn" | "bad" {
  if (r.verdict === "pass") return "ok";
  if (r.verdict === "warn") return "warn";
  return r.blocks || r.verdict === "fail" ? "bad" : "warn";
}
const VERDICT_WORD: Record<CheckResult["verdict"], string> = { pass: "Passed", warn: "Note", fail: "Failed", unknown: "Could not check" };

/** Every checklist a job ran, with what each check protects and whether it stopped the job. */
export function Checklist({ job }: { job: Pick<JobReport, "checklist"> }) {
  const lists = job.checklist ?? [];
  if (lists.length === 0) return null;
  return (
    <div className="pro-stack" aria-label="Checklists">
      {lists.map((l) => (
        <details key={l.phase} open={l.blocked || l.results.some((r) => r.verdict !== "pass")}>
          <summary className="pro-cl-head">
            <strong>{PHASE_WORDS[l.phase]}</strong>
            <span className="pro-muted">{l.headline}</span>
          </summary>
          <ul className="pro-cl">
            {l.results.map((r) => {
              const t = tone(r);
              return (
                <li key={r.id} className={`pro-cl-row ${t}`}>
                  <Icon name={t === "ok" ? "checkCircle" : "alert"} size={15} />
                  <div>
                    <div className="pro-check-label">{r.title}</div>
                    <div className="pro-check-detail">{r.reason}</div>
                    <div className="pro-check-detail pro-muted">Protects: {r.protects}</div>
                    {r.offerRollback && <div className="pro-check-detail">You can put the saved copy back with Undo.</div>}
                  </div>
                  <span className="pro-badges">
                    <Badge tone={t === "ok" ? "neutral" : t === "warn" ? "warn" : "alert"}>{VERDICT_WORD[r.verdict]}</Badge>
                    {r.blocks && <Badge tone="alert">Stopped the job</Badge>}
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ Cancel */

export interface JobControl {
  view: CancelView;
  /** Cancel pressed. Asks first when something may already have been sent to the car. */
  press(): void;
  /** The owner chose to stop after being asked. */
  stop(): void;
  /** The owner chose to keep going after being asked. */
  keep(): void;
  noteRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Cancel for the job the owner just started. While `running`, it asks the session what the job is doing
 * a few times a second, so the button and the sentence beside it follow the real job, not a guess.
 */
export function useJobControl(api: ProApi, running: boolean, onError: (e: unknown) => void): JobControl {
  const [job, setJob] = useState<RunningJob | null>(null);
  const [pressed, setPressed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reply, setReply] = useState("");
  const noteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!running) {
      setJob(null);
      setPressed(false);
      setConfirming(false);
      setReply("");
      return;
    }
    let live = true;
    const tick = () => void api.status().then((s) => live && setJob(s.job), () => undefined);
    tick();
    const t = setInterval(tick, 400);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [api, running]);

  const send = useCallback(async () => {
    setConfirming(false);
    try {
      const r = await api.cancel();
      setReply(r.message);
      if (r.stopping) setPressed(true);
    } catch (e) {
      onError(e);
    }
  }, [api, onError]);

  const press = useCallback(async () => {
    // Look again first: the job may have reached its write since the last look, and then the owner is asked.
    let now = job;
    try {
      now = (await api.status()).job;
      setJob(now);
    } catch {
      // Keep what we last saw.
    }
    if (needsAsking(now)) setConfirming(true);
    else await send();
  }, [api, job, send]);

  const view = cancelView({ running, job, pressed, confirming, reply });
  // Escape means "keep going" while the owner is being asked. Never "stop".
  useEffect(() => {
    if (view.state !== "confirm") return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setConfirming(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [view.state]);
  // Keyboard: the safe answer takes focus when asked; the sentence takes it once the button is spent.
  useEffect(() => {
    if (view.state === "confirm") document.querySelector<HTMLElement>(".pro-job-keep")?.focus();
    else if (view.state === "stopping") noteRef.current?.focus();
  }, [view.state]);

  return { view, press: () => void press(), stop: () => void send(), keep: () => setConfirming(false), noteRef };
}

/**
 * The button slot. Idle it shows the dialog's own close button (or nothing, with its room kept), while a
 * job runs it becomes Cancel job. The slot keeps one width, so no word change moves anything.
 */
export function CancelSlot({ ctl, closeLabel, onClose, quiet }: { ctl: JobControl; closeLabel?: string; onClose?: () => void; quiet?: boolean }) {
  const v = ctl.view;
  // `quiet`: the job is shown somewhere else (a dialog), so this copy only keeps its room.
  if (quiet) return <Button variant="tertiary" className="pro-job-btn is-hidden" disabled>{v.label}</Button>;
  if (v.ask) {
    return (
      <>
        <Button variant="secondary" className="pro-job-btn pro-job-keep" onClick={ctl.keep}>{v.ask.keep}</Button>
        <Button variant="danger" className="pro-job-btn" icon="stop" onClick={ctl.stop}>{v.ask.stop}</Button>
      </>
    );
  }
  if (v.state === "idle") {
    return closeLabel ? <Button variant="tertiary" className="pro-job-btn" onClick={onClose}>{closeLabel}</Button> : <Button variant="tertiary" className="pro-job-btn is-hidden" disabled>{v.label}</Button>;
  }
  return <Button variant="secondary" className="pro-job-btn" icon="stop" loading={v.spinner} disabled={v.disabled} onClick={ctl.press}>{v.label}</Button>;
}

/** What the job is doing and what Cancel will do, in one plain sentence. Always there in a dialog, so nothing shifts. */
export function CancelNote({ ctl, idle, hidden }: { ctl: JobControl; idle?: string; hidden?: boolean }) {
  const v = ctl.view;
  const text = v.state === "idle" ? (idle ?? "") : v.note;
  return (
    <div ref={ctl.noteRef} tabIndex={-1} className={`pro-job-note ${v.tone} ${hidden ? "sr-only" : ""}`} role="status" aria-live="polite">
      {!hidden && v.tone === "warn" && <Icon name="alert" size={16} />}
      <span>{text}</span>
    </div>
  );
}

/** A dialog footer with the job sentence on its own line above the buttons: the sentence gets the full width, and the buttons never move. */
export function FootBar({ ctl, idle, children }: { ctl: JobControl; idle?: string; children: ReactNode }) {
  return (
    <div className="pro-foot">
      <CancelNote ctl={ctl} {...(idle === undefined ? {} : { idle })} />
      {/* While the owner is being asked, only the two answers are shown: the other buttons would crowd them. */}
      <div className={`pro-foot-row ${ctl.view.ask ? "asking" : ""}`}>{children}</div>
    </div>
  );
}

/** Said under a finished job when Cancel was pressed but the job was already too far along to stop. */
export function CancelLate({ job }: { job: Pick<JobReport, "cancelIgnored"> }) {
  if (!job.cancelIgnored) return null;
  return <p className="pro-note"><Icon name="info" size={16} />Cancel was pressed too late to stop it. The job had gone too far, so it finished and was checked.</p>;
}

/* --------------------------------------------------- stopped put-back */

/** Shown on the Coding page while a put-back that was stopped on purpose is still open. It blocks every later write. */
export function StoppedPutBack({ api, status, onChanged, onError }: { api: ProApi; status?: Status; onChanged: () => void; onError: (e: unknown) => void }) {
  const [asking, setAsking] = useState(false);
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [missingTicked, setMissingTicked] = useState(false);
  const list = status?.stoppedWrites ?? [];
  const real = status?.stage === "car";
  const t = stoppedText(list, real);
  if (!t) return null;
  const close = () => {
    setAsking(false);
    setTicked(false);
    setMissingTicked(false);
  };
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.leaveStopped({ confirm: true, understood: true, ...(t.missing ? { copyMissingUnderstood: missingTicked } : {}) });
      toast(r.message);
      close();
      onChanged();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t.title} icon="alert" actions={<Info title="A stopped put-back">
      <p>After a write, the app can put the saved copy back. It stops on purpose when it is not sure the module still holds what it wrote, because putting a copy over someone else's change would undo it.</p>
      <p>The module is then left as it is. This app cannot tell you what it holds. Check the car, then close this.</p>
    </Info>}>
      <div className="pro-stack" role="alert">
        <div className="pro-text">{t.what.map((l) => <p key={l}>{l}</p>)}</div>
        <ul className="pro-stopped">
          {list.map((w) => (
            <li key={w.id}>
              <strong>{w.module}</strong> <span className="pro-muted pro-mono">0x{w.address.toString(16).toUpperCase().padStart(2, "0")}</span>
              <div className="pro-muted">{w.reason}</div>
              {w.copyMissing && <div className="pro-stopped-missing"><Icon name="alert" size={14} /> Saved copy not in the vault</div>}
            </li>
          ))}
        </ul>
        <div className="pro-row"><Button variant="secondary" icon="lock" onClick={() => setAsking(true)}>{t.open}</Button></div>
      </div>
      <Dialog
        open={asking}
        onClose={busy ? () => undefined : close}
        width={560}
        title={t.open}
        footer={
          <>
            <Button variant="tertiary" disabled={busy} onClick={close}>Cancel</Button>
            <Button variant="danger" loading={busy} disabled={!canClose(ticked, busy, !t.missing || missingTicked)} onClick={() => void go()}>{t.close}</Button>
          </>
        }
      >
        <div className="pro-stack">
          <div className="pro-text">{t.meaning.map((l) => <p key={l}>{l}</p>)}</div>
          <Checkbox checked={ticked} onChange={setTicked} label={t.tick} />
          {t.missing && (
            <div className="pro-stack pro-missing" role="alert">
              <p>{t.missing.what}</p>
              <Checkbox checked={missingTicked} onChange={setMissingTicked} label={t.missing.tick} />
            </div>
          )}
        </div>
      </Dialog>
    </Panel>
  );
}

/* --------------------------------------------------- safe mode strip */

/**
 * The strip at the top of every page. Green: read-only safe mode. Yellow: armed for one job, with the time
 * left. Red: stopped. The Stop button is a real button, reachable by keyboard, and works while a job runs.
 */
export function SafeModeStrip({ api, safeMode, receivedAt, onChanged, onError }: { api: ProApi; safeMode?: SafeMode; receivedAt: number; onChanged: () => void; onError: (e: unknown) => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [stopping, setStopping] = useState(false);
  const armed = safeMode?.state === "armed";
  // Tick once a second while armed so the countdown moves. Nothing else needs a clock.
  useEffect(() => {
    if (!armed) return undefined;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [armed]);
  useEffect(() => {
    if (!armed) setStopping(false);
  }, [armed]);
  const v = safeModeStrip(safeMode, receivedAt, now, stopping);
  // The countdown moves every second for the eyes. A screen reader hears the time limit only at a few
  // thresholds, plus a change of state, through the one quiet region below.
  const announcer = useRef(newAnnouncer());
  const lastState = useRef<string | undefined>(undefined);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const m = announceNext(announcer.current, armed, safeMode ? remainingNow(safeMode, receivedAt, now) : 0);
    const first = lastState.current === undefined;
    const changed = lastState.current !== v.state;
    lastState.current = v.state;
    if (!armed && changed && !first) setSaid(`${m ? `${m} ` : ""}${v.label}. ${v.line}`);
    else if (m) setSaid(m);
  }, [armed, now, v.state, v.label, v.line, safeMode, receivedAt]);
  const stop = useCallback(async () => {
    setStopping(true);
    try {
      const r = await api.disarm();
      toast(r.message);
      onChanged();
    } catch (e) {
      setStopping(false);
      onError(e);
    }
  }, [api, onChanged, onError]);
  useEffect(() => {
    if (!armed) return undefined;
    const on = (e: KeyboardEvent) => {
      if (isStopKey(e)) {
        e.preventDefault();
        void stop();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [armed, stop]);
  return (
    <div className={`pro-safe ${v.tone}`}>
      <Icon name={v.icon} size={16} />
      <span className="pro-safe-label">{v.label}</span>
      <span className="sr-only" role="status" aria-live="polite">{said}</span>
      {v.button && (
        <button type="button" className="pro-safe-stop" disabled={v.button.disabled} aria-keyshortcuts={STOP_KEYS} title={`Stop writing now (${STOP_KEYS})`} onClick={() => void stop()}>
          <Icon name="stop" size={14} />
          {v.button.label}
        </button>
      )}
    </div>
  );
}
