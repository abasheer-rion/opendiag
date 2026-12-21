// What a screen reader is told about the writing time limit. Plain TypeScript with no React, so the same
// rules are tested on plain Node. The strip draws a countdown that moves every second for the eyes; this
// decides the few moments worth saying out loud. A voice reading every second would drown out everything else.

/** Seconds left at which the time limit is spoken, once each. A guess at what is calm enough. */
export const ANNOUNCE_AT_S = [60, 30, 10] as const;

export interface Announcer {
  /** Thresholds already spoken in this armed spell. */
  spoken: Set<number>;
  /** Was writing armed the last time we looked? */
  wasArmed: boolean;
}

export const newAnnouncer = (): Announcer => ({ spoken: new Set(), wasArmed: false });

const left = (s: number): string => {
  if (s >= 120) return `${Math.round(s / 60)} minutes`;
  if (s >= 60) return s === 60 ? "1 minute" : `${s} seconds`;
  return `${s} seconds`;
};

/**
 * The one thing to say now, or undefined to stay quiet. Called on every tick with the time left; it
 * speaks when writing is armed, once at each threshold on the way down (the lowest one reached, never
 * a pile of them), and when writing goes off. Between those it says nothing.
 */
export function announceNext(a: Announcer, armed: boolean, leftMs: number): string | undefined {
  if (!armed) {
    const was = a.wasArmed;
    a.wasArmed = false;
    a.spoken.clear();
    return was ? "Writing is off." : undefined;
  }
  const secs = Math.max(0, Math.ceil(leftMs / 1000));
  if (!a.wasArmed) {
    a.wasArmed = true;
    // Anything already past is counted as spoken, so arming never reads out several at once.
    for (const t of ANNOUNCE_AT_S) if (secs <= t) a.spoken.add(t);
    return `Armed for writing. ${left(secs)} left.`;
  }
  const due = ANNOUNCE_AT_S.filter((t) => secs <= t && !a.spoken.has(t));
  if (due.length === 0) return undefined;
  for (const t of due) a.spoken.add(t);
  const lowest = Math.min(...due);
  return `${left(lowest)} left to write.`;
}
