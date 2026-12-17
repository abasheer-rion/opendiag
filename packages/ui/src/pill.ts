// One selection background that travels from the old choice to the new one, instead of jumping.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionOff } from "./leave";

/** `selector` finds the chosen child. Its ::before is the background; its transform-origin must be 0 0. */
export function useSharedPill(ref: RefObject<HTMLElement | null>, value: unknown, selector: string): void {
  const last = useRef<{ value: unknown; x: number; y: number; w: number; h: number }>(undefined);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(selector);
    if (!el || !el.offsetWidth) { last.current = undefined; return; }
    const now = { value, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    const was = last.current;
    last.current = now;
    if (!was || was.value === value || motionOff() || typeof el.animate !== "function") return;
    el.animate(
      [{ opacity: 1, transform: `translate(${was.x - now.x}px, ${was.y - now.y}px) scale(${was.w / now.w}, ${was.h / now.h})` }, { opacity: 1, transform: "none" }],
      { duration: 250, easing: "cubic-bezier(.2, .4, .2, 1)", pseudoElement: "::before" },
    );
  });
}
