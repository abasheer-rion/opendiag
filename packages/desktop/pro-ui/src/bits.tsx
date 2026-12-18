import { useState, type ReactNode } from "react";
import { Animate, Badge, Dialog, Icon, staggerDelay } from "@opendiag/ui";
import type { StatusTone } from "@opendiag/ui";
import type { CheckTile, JobReport, StepRecord } from "../../../core/src/pro/index.ts";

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
