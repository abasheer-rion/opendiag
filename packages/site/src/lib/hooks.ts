// Small React hooks for motion. Every loop here stops when motion is reduced, the tab is hidden or the element is off screen.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { MS, countUpValue, shouldRunLoop } from "./motion.ts";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReduced(cb: () => void) {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduced, () => document.documentElement.getAttribute("data-motion") === "reduce" || window.matchMedia(QUERY).matches, () => false);
}

/** True once (or while, with once=false) the element is on screen. */
export function useInView(ref: RefObject<Element | null>, opts: { once?: boolean; rootMargin?: string; threshold?: number } = {}): boolean {
  const { once = true, rootMargin = "0px 0px -8% 0px", threshold = 0.1 } = opts;
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            setSeen(true);
            if (once) io.disconnect();
          } else if (!once) setSeen(false);
        }
      },
      { rootMargin, threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, once, rootMargin, threshold]);
  return seen;
}

/** Page visibility, as state. */
export function useVisible(): boolean {
  return useSyncExternalStore(
    (cb) => {
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
    () => document.visibilityState === "visible",
    () => true,
  );
}

/** A number that counts up from 0 once `active` turns true. Reduced motion shows the end value at once. */
export function useCountUp(to: number, active: boolean, durationMs = 700): number {
  const reduced = useReducedMotion();
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!active) return;
    if (reduced) {
      setV(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const next = countUpValue(to, now - t0, durationMs);
      setV(next);
      if (now - t0 < durationMs) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, active, durationMs, reduced]);
  return reduced && active ? to : v;
}

/**
 * Calls `cb(dtMs, totalMs)` every frame while the element is on screen, the tab is visible and motion is allowed.
 * `totalMs` only counts time spent running, so a paused loop resumes where it stopped.
 */
export function useFrameLoop(ref: RefObject<Element | null>, cb: (dtMs: number, totalMs: number) => void, enabled = true): boolean {
  const reduced = useReducedMotion();
  const visible = useVisible();
  const inView = useInView(ref, { once: false, rootMargin: "80px", threshold: 0 });
  const run = enabled && shouldRunLoop({ reduced, visible, inView });
  const cbRef = useRef(cb);
  cbRef.current = cb;
  const total = useRef(0);
  useEffect(() => {
    if (!run) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      total.current += dt;
      cbRef.current(dt, total.current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run]);
  return run;
}

/** Runs `fn` after `ms`, once. Returns a stable starter that clears the previous timer. */
export function useTimeout() {
  const id = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(id.current), []);
  return useCallback((fn: () => void, ms: number = MS.exit) => {
    window.clearTimeout(id.current);
    id.current = window.setTimeout(fn, ms);
  }, []);
}
