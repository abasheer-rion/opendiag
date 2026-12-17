// Text fade-in. Headings and paragraphs on the public pages, and page headers in the app, settle in once as
// they come into view. State lives in a data attribute so React never overwrites it, and a re-render never replays it.
import { staggerDelay } from "./motion.ts";

const PUBLIC = "main:not(.ui-main)";
export const TARGETS = `${PUBLIC} h1, ${PUBLIC} h2, ${PUBLIC} h3, ${PUBLIC} p, ${PUBLIC} .rv, .ui-pagehead h1, .ui-pagehead p`;

const reduced = () => document.documentElement.getAttribute("data-motion") === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Call before the first paint. Catches what React adds later, too. */
export function startTextReveal(): () => void {
  if (typeof IntersectionObserver === "undefined" || reduced()) return () => {};
  const waiting = new Set<HTMLElement>();
  const io = new IntersectionObserver((entries) => {
    // Anything already above the screen (a deep link) is shown as well.
    const hits = entries.filter((e) => e.isIntersecting || e.boundingClientRect.bottom < 0)
      .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left);
    hits.forEach((e, k) => {
      const el = e.target as HTMLElement;
      el.style.setProperty("--rv-delay", `${staggerDelay(k)}ms`);
      el.dataset.rv = "in";
      waiting.delete(el);
      io.unobserve(el);
    });
  });
  // In the app, changing page remounts the header. It fades in on arrival only, never again on a page change.
  let moved = false;
  const onMove = () => {
    moved = true;
  };
  window.addEventListener("hashchange", onMove);
  const hide = (el: HTMLElement) => {
    if (moved && el.closest(".ui-pagehead")) return;
    // Inside a card that fades as a whole: leave it to the card.
    if (el.dataset.rv || el.parentElement?.closest(".rv")) return;
    el.dataset.rv = "wait";
    waiting.add(el);
    io.observe(el);
  };
  const scan = (node: Node) => {
    if (!("querySelectorAll" in node)) return;
    const el = node as HTMLElement;
    if (el.matches?.(TARGETS)) hide(el);
    el.querySelectorAll<HTMLElement>(TARGETS).forEach(hide);
  };
  const added = new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(scan)));
  added.observe(document.body, { childList: true, subtree: true });
  scan(document.body);
  return () => {
    window.removeEventListener("hashchange", onMove);
    added.disconnect();
    io.disconnect();
    waiting.forEach((el) => delete el.dataset.rv);
    waiting.clear();
  };
}

/** The older name, for pages that start it themselves. Starting twice is harmless: a marked element is left alone. */
export const startReveal = startTextReveal;
