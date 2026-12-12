// Dynamic values reach CSS through custom properties set from script (element.style.setProperty).
// That is allowed by a strict style-src 'self' policy; inline style="..." attributes in markup are not,
// so no component here writes a style attribute.
import { createElement, useLayoutEffect, useRef, type ElementType, type ReactNode } from "react";

export type VarMap = Record<string, string | number | null | undefined>;

export function applyVars(el: HTMLElement | SVGElement, vars: VarMap): void {
  for (const [k, v] of Object.entries(vars)) {
    if (v == null) el.style.removeProperty(k);
    else el.style.setProperty(k, String(v));
  }
}

/** A ref that keeps the given custom properties on its element. */
export function useVars<T extends HTMLElement | SVGElement>(vars: VarMap) {
  const ref = useRef<T>(null);
  const key = JSON.stringify(vars);
  useLayoutEffect(() => {
    if (ref.current) applyVars(ref.current, vars);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return ref;
}

/** An element that carries custom properties: <Vx as="span" vars={{ "--ui-w": 0.4 }} className="..."> */
export function Vx({ as = "div", vars, children, ...rest }: { as?: ElementType; vars: VarMap; children?: ReactNode; className?: string; [k: string]: unknown }) {
  const ref = useVars<HTMLElement>(vars);
  return createElement(as, { ref, ...rest }, children);
}
