// The words and rules behind the safe-mode strip at the top of every Pro page.
// Plain TypeScript with no React, so the same rules are tested on plain Node. The component only draws them.
import type { SafeMode } from "./bridge.ts";

export type SafeTone = "ok" | "warn" | "alert";

export interface SafeModeStrip {
  state: SafeMode["state"];
  /** Green, yellow or red. The word and the icon say it too, never colour alone. */
  tone: SafeTone;
  icon: "shield" | "bolt" | "alert";
  /** The words on the strip. One of three shapes. */
  label: string;
  /** One plain sentence behind the info button and read out by screen readers. */
  line: string;
  /** The button. Missing when there is nothing to stop. The slot keeps its room either way. */
  button: { label: string; disabled: boolean } | null;
  /** Re-ask the session this often while the strip is not green, in ms. */
  pollMs: number;
}

/** m:ss, rounded up, so it never says 0:00 while time is left. */
export function formatMmSs(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Time left now, from the reply at `receivedAt` and the clock reading `now`. Never negative. */
export function remainingNow(sm: Pick<SafeMode, "remainingMs">, receivedAt: number, now: number): number {
  return Math.max(0, sm.remainingMs - Math.max(0, now - receivedAt));
}

export function safeModeStrip(sm: SafeMode | undefined, receivedAt = 0, now = 0, stopping = false): SafeModeStrip {
  if (!sm) return { state: "safe", tone: "ok", icon: "shield", label: "Checking…", line: "Asking the app whether writing is on.", button: null, pollMs: 1500 };
  if (sm.state === "armed") {
    const left = remainingNow(sm, receivedAt, now);
    return {
      state: "armed",
      tone: "warn",
      icon: "bolt",
      label: `Armed for writing — expires in ${formatMmSs(left)}`,
      line: sm.line,
      button: { label: stopping ? "Stopping…" : "Stop writing", disabled: stopping || !sm.canStop },
      pollMs: 1000,
    };
  }
  if (sm.state === "stopped") return { state: "stopped", tone: "alert", icon: "alert", label: sm.label, line: sm.line, button: null, pollMs: 1500 };
  return { state: "safe", tone: "ok", icon: "shield", label: sm.label, line: sm.line, button: null, pollMs: 4000 };
}

/** The keys that stop writing from anywhere on the page. Alt+Shift+S: hard to hit by accident, easy to reach. */
export const STOP_KEYS = "Alt+Shift+S";
export const isStopKey = (e: Pick<KeyboardEvent, "altKey" | "shiftKey" | "ctrlKey" | "metaKey" | "code">): boolean => e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === "KeyS";
