import { useLayoutEffect, useRef, type RefObject } from "react";

const reduced = (): boolean =>
  document.documentElement.getAttribute("data-motion") === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Marks the element "wait" before the first paint and "in" once, the first time it is on screen.
 *  Without script, with reduced motion, or without IntersectionObserver the element stays in its finished state.
 *  The state lives in a data attribute, so React never overwrites it and a re-render never replays it. */
export function useDrawOnce<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || reduced() || el.dataset.draw === "in") return;
    el.dataset.draw = "wait";
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      el.dataset.draw = "in";
      io.disconnect();
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}
