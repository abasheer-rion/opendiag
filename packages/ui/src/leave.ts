// Exits. What closes is unmounted by React at once, so a copy of it, inert and hidden from assistive tech,
// plays the way out (CSS: .ui-leaving) and is then removed. State and focus never wait for the animation.
import { useLayoutEffect, type RefObject } from "react";

export const motionOff = (): boolean =>
  document.documentElement.getAttribute("data-motion") === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function leave(el: HTMLElement, parent: HTMLElement): void {
  if (motionOff()) return;
  const ghost = el.cloneNode(true) as HTMLElement;
  const from = [el, ...el.querySelectorAll<HTMLElement>("*")];
  [ghost, ...ghost.querySelectorAll<HTMLElement>("*")].forEach((n, i) => {
    for (const a of ["id", "role", "aria-modal", "aria-live", "autofocus"]) n.removeAttribute(a);
    // Custom properties (position, origin) are set from script, so they are copied the same way.
    const s = from[i]?.style;
    if (s) for (let k = 0; k < s.length; k++) n.style.setProperty(s[k]!, s.getPropertyValue(s[k]!));
  });
  ghost.classList.add("ui-leaving");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  // After the commit: still attached means nothing closed, and no parent means the whole page went.
  queueMicrotask(() => {
    if (el.isConnected || !parent.isConnected) return;
    parent.appendChild(ghost);
    const done = () => ghost.remove();
    ghost.addEventListener("animationend", (e) => e.target === ghost && done());
    window.setTimeout(done, 400);
  });
}

/** Plays the exit of the element in `ref` when `open` turns false or the owner unmounts. */
export function useLeave(open: boolean, ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current, parent = el?.parentElement;
    if (!open || !el || !parent) return;
    return () => leave(el, parent);
  }, [open, ref]);
}
