// The questions list: a plain filter, and the arrow keys for moving between question buttons.
export interface Qa { readonly q: string; readonly a: string }

/** Questions whose question or answer contains every word typed. An empty search keeps all of them. */
export function filterFaqs<T extends Qa>(list: readonly T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((f) => { const hay = `${f.q} ${f.a}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}

/** Which button gets focus next. Null means the key is not ours. */
export function faqFocus(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowDown") return (at + 1) % count;
  if (key === "ArrowUp") return (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Open or close one question. Several can be open at once. */
export function toggled(open: readonly string[], q: string): string[] {
  return open.includes(q) ? open.filter((x) => x !== q) : [...open, q];
}

/** The "n of m" line read out after a search. */
export function countLine(shown: number, all: number): string {
  if (shown === 0) return "No question matches. Ask it on GitHub.";
  return shown === all ? `${all} questions` : `${shown} of ${all} questions`;
}
