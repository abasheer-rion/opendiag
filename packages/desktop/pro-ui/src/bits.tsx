import { useState, type ReactNode } from "react";
import { Animate, Badge, Dialog, Icon, staggerDelay } from "@opendiag/ui";
import type { StatusTone } from "@opendiag/ui";
import type { CheckResult, CheckTile, ChecklistReport, JobReport, StepRecord } from "../../../core/src/pro/index.ts";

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

/** Every step of a job, in order, with the plain result next to it. */
export function Timeline({ job }: { job: JobReport }) {
  return (
    <ol className="pro-steps" aria-label="Steps">
      {job.steps.map((s, i) => (
        <Animate key={s.id} as="li" delay={staggerDelay(i)} type="rise">
          <span className={`pro-step ${s.state}`}>
            <Icon name={STATE[s.state].icon} size={15} />
            <span className="pro-step-label">{s.label}</span>
            <span className="pro-step-detail">{s.detail ?? STATE[s.state].word}</span>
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
