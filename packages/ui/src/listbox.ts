// Pure logic for the dropdown: which option a key lands on, and where the list goes. No React.

/** The option a navigation key moves to, or -1 if the key does not navigate. Ends do not wrap. */
export function moveIndex(key: string, at: number, count: number, page = 10): number {
  if (count <= 0) return -1;
  const to = key === "ArrowDown" ? at + 1 : key === "ArrowUp" ? at - 1 : key === "PageDown" ? at + page : key === "PageUp" ? at - page : key === "Home" ? 0 : key === "End" ? count - 1 : null;
  return to === null ? -1 : Math.max(0, Math.min(count - 1, to));
}

/** The option matching what has been typed, or -1. The whole word wins ("55"); otherwise one letter repeated steps through its matches. */
export function typeahead(labels: readonly string[], typed: string, at: number): number {
  const q = typed.toLowerCase();
  if (!q) return -1;
  const find = (want: string, from: number) => {
    for (let k = 0; k < labels.length; k++) {
      const i = (from + k) % labels.length;
      if (labels[i]!.toLowerCase().startsWith(want)) return i;
    }
    return -1;
  };
  if (q.length === 1) return find(q, at + 1);
  const whole = find(q, Math.max(0, at));
  return whole >= 0 || ![...q].every((c) => c === q[0]) ? whole : find(q[0]!, at + 1);
}

export interface ListPlace { left: number; top: number; height: number; up: boolean; origin: string }

/** Below the trigger, or above it when there is more room there. Never leaves the viewport; the list scrolls instead. */
export function listPlace(
  anchor: { left: number; top: number; width: number; height: number },
  float: { width: number; height: number },
  viewport: { width: number; height: number },
  cap = 320,
  gap = 4,
  margin = 8,
): ListPlace {
  const bottom = anchor.top + anchor.height;
  const below = viewport.height - bottom - gap - margin;
  const above = anchor.top - gap - margin;
  const want = Math.min(float.height, cap);
  const up = below < want && above > below;
  const height = Math.max(0, Math.min(want, up ? above : below));
  const right = anchor.left + float.width > viewport.width - margin;
  const left = Math.max(margin, Math.min(right ? anchor.left + anchor.width - float.width : anchor.left, viewport.width - float.width - margin));
  return { left, top: up ? anchor.top - gap - height : bottom + gap, height, up, origin: `${right ? "right" : "left"} ${up ? "bottom" : "top"}` };
}
