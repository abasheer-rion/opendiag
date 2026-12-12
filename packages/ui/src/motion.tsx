// Motion. Short, eased out, and only where it explains a change: something appearing, a value
// updating, a panel opening. Only transform and opacity move. Reduced motion turns all of it off (ui.css).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Vx } from "./vars";

export const MOTION = {
  press: "var(--dur-press)",
  enter: "var(--dur-enter)",
  exit: "var(--dur-exit)",
  stagger: "var(--stagger)",
  easeOut: "var(--ease-out)",
  spring: "var(--ease-spring)",
} as const;

export type Animation = "fade" | "rise" | "pop" | "slide";

/** Stagger delay for the nth item of a list: 30ms apart, never more than 8 steps. */
export function staggerDelay(index: number, step = 30, cap = 8): number {
  return Math.min(Math.max(0, index), cap) * step;
}

/** Plays an entrance animation once when mounted. `delay` staggers lists (see staggerDelay). */
export function Animate({ type = "rise", delay = 0, children, as = "div", className = "" }:
  { type?: Animation; delay?: number; children: ReactNode; as?: "div" | "span" | "li" | "section"; className?: string }) {
  return <Vx as={as} className={`anim-${type} ${className}`.trim()} vars={{ "--ui-delay": `${delay}ms` }}>{children}</Vx>;
}

/** Each digit slides to its new value when the number changes. Digits are classes (d0 to d9), not inline styles. */
export function RollingNumber({ text }: { text: string }) {
  return (
    <span className="ui-roll" aria-label={text} role="text">
      {[...text].map((ch, i) =>
        /\d/.test(ch)
          ? <span key={i} className="ui-roll-slot" aria-hidden><span className={`ui-roll-strip d${ch}`}>{"0123456789".split("").map((d) => <span key={d}>{d}</span>)}</span></span>
          : <span key={i} aria-hidden>{ch}</span>,
      )}
    </span>
  );
}

/** Counts up from zero to `value` on first view. One headline number, not a table. */
export function CountUp({ value, format, ms = 700 }: { value: number; format: (v: number) => string; ms?: number }) {
  const [v, setV] = useState(0);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) { setV(value); return; }
    started.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(value); return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      setV(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <>{format(v)}</>;
}
