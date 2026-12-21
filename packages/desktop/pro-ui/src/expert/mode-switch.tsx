import type { Mode } from "./mode.ts";

/**
 * Simple or Expert. Two buttons, one pressed. Changes what is shown, nothing the app may do. It stays put while a job runs (a Coding job or the Assisted job):
 * the Simple screens hold the job's progress and its Cancel button, and a switch in the middle would take them away.
 */
export function ModeSwitch({ mode, onChange, off = "" }: { mode: Mode; onChange: (m: Mode) => void; off?: string }) {
  return (
    <div className="ex-mode" role="group" aria-label="Screen style" {...(off ? { title: off } : {})}>
      {(["simple", "expert"] as const).map((m) => (
        <button key={m} type="button" aria-pressed={mode === m} disabled={Boolean(off) && mode !== m} className={mode === m ? "is-on" : ""} onClick={() => mode !== m && !off && onChange(m)}>
          {m === "simple" ? "Simple" : "Expert"}
        </button>
      ))}
    </div>
  );
}

/** Why the switch is off right now, or an empty string. */
export const switchOff = (s: { job?: unknown; assistHeld?: boolean } | undefined): string => (s?.job || s?.assistHeld ? "A job is running. Switch when it has finished." : "");
