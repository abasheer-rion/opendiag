// What the assisted job's screen says and how it looks, as plain functions so a test can hold them to the rules.
// Green is ok, yellow is warn, red is failed. Colour is never the only signal: every state has a word and an icon.
import type { AssistEnd, AssistView, StageState } from "../../../core/src/pro/index.ts";

export type Tone = "ok" | "warn" | "alert" | "neutral";

export const STAGE_LOOK: Record<StageState, { tone: Tone; word: string; icon: string }> = {
  waiting: { tone: "neutral", word: "Waiting", icon: "clock" },
  running: { tone: "neutral", word: "Working", icon: "refresh" },
  ok: { tone: "ok", word: "Done", icon: "checkCircle" },
  warn: { tone: "warn", word: "Note", icon: "alert" },
  failed: { tone: "alert", word: "Stopped here", icon: "alert" },
  skipped: { tone: "neutral", word: "Not run", icon: "flat" },
};

export const END_LOOK: Record<AssistEnd, { tone: Tone; word: string }> = {
  done: { tone: "ok", word: "Done" },
  "canary-passed": { tone: "ok", word: "Canary passed" },
  "needs-answer": { tone: "warn", word: "Your answer needed" },
  "left-as-found": { tone: "ok", word: "Car left as found" },
  recovered: { tone: "warn", word: "Finished an earlier job" },
  refused: { tone: "warn", word: "Did not start" },
  "needs-attention": { tone: "alert", word: "Needs your attention" },
};

/** The Stop button. It is a real button, and it is on for the whole time a job runs. */
export function stopButton(v: Pick<AssistView, "active" | "stop">): { label: string; disabled: boolean; note: string } {
  if (!v.active) return { label: "Stop", disabled: true, note: "Nothing is running." };
  if (v.stop.requested) return { label: "Stopping", disabled: true, note: v.stop.note };
  return { label: "Stop", disabled: false, note: "Stop switches writing off at once. If a change has been written, the saved copy is put back and checked first." };
}

/** What the one Start button needs before it can be pressed. The session's own switches decide the rest. */
export function startState(v: Pick<AssistView, "active" | "ready">, form: { name: string; ack: boolean; value: number | null }): { disabled: boolean; why: string } {
  if (v.active) return { disabled: true, why: "A job is running." };
  if (v.ready.why) return { disabled: true, why: v.ready.why };
  if (form.value === null) return { disabled: true, why: "Pick how bright." };
  if (v.ready.needsAck && !form.ack) return { disabled: true, why: `Tick "${v.ready.ackText}" to go on.` };
  if (!/^[\p{L}\p{N} .'-]{1,40}$/u.test(form.name.trim()) || !form.name.trim()) return { disabled: true, why: "Give your name, up to 40 letters. It is saved with the job." };
  return { disabled: false, why: "" };
}

/** How often the screen asks how the job is going. Quick while one runs, slow otherwise (the app keeps what it read for 30 s). */
export const pollMs = (v: Pick<AssistView, "active"> | undefined): number => (v?.active ? 400 : 5000);

/** The words under the stepper while a job runs: what is happening and which stage of nine. */
export function nowLine(v: Pick<AssistView, "active" | "stages" | "current" | "doing">): string {
  if (!v.active || !v.current) return "";
  const s = v.stages.find((x) => x.id === v.current);
  return s ? `Stage ${s.n} of ${v.stages.length}: ${s.title}. ${v.doing}` : "";
}
