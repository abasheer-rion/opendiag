// Pure motion helpers. No DOM and no React, so tests can run them in plain Node.
// The durations here mirror the tokens in motion.css; a test keeps the two in step.

export const MS = {
  press: 150,
  fade: 150,
  icon: 150,
  popIn: 250,
  popOut: 200,
  move: 300,
  enter: 250,
  exit: 200,
  stagger: 30,
  trail: 50,
} as const;

export const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);

/** Fast start, soft landing. Used for counters. */
export const easeOutCubic = (t: number): number => 1 - (1 - clamp01(t)) ** 3;

/** The whole number to show `elapsedMs` into a count-up. Reduced motion jumps straight to the end. */
export function countUpValue(to: number, elapsedMs: number, durationMs: number, reduced = false): number {
  if (reduced || durationMs <= 0) return to;
  return Math.round(to * easeOutCubic(elapsedMs / durationMs));
}

/** Delay for the nth item of a list. The index is capped so long lists never wait long. */
export function staggerDelay(index: number, step: number = MS.stagger, cap = 12): number {
  return Math.min(Math.max(index, 0), cap) * step;
}

/** Same, plus the trailing delay for a secondary part such as a badge. */
export function trailDelay(index: number, step: number = MS.stagger, trail: number = MS.trail, cap = 12): number {
  return staggerDelay(index, step, cap) + trail;
}

/** Loops (gauges, sparklines) run only when motion is allowed, the tab is visible and the demo is on screen. */
export function shouldRunLoop(s: { reduced: boolean; visible: boolean; inView: boolean }): boolean {
  return !s.reduced && s.visible && s.inView;
}

/** Index of the last section whose top edge has passed `line`, or -1 when none has. */
export function activeIndex(tops: readonly number[], line: number): number {
  let found = -1;
  tops.forEach((t, i) => {
    if (t <= line) found = i;
  });
  return found;
}
