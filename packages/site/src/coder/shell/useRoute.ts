// The address after the # decides the page. Back, forward and reload all come through here.
import { useEffect, useRef, useState } from "react";
import { focusOn } from "../../lib/focus.ts";
import type { Route } from "./route.ts";

/** True once the reader has moved: the first page keeps the browser's own focus. */
let moved = false;
if (typeof window !== "undefined") window.addEventListener("hashchange", () => { moved = true; });

/** Element ids a part of a page can be found by. */
const target = ({ page, part }: Route) => (part === undefined ? null : document.getElementById(page === "settings" ? `set-${part}` : `feature-${part}`));

export function useRoute(read: () => Route, onChange?: () => void) {
  const [route, setRoute] = useState(read);
  const last = useRef(route);
  useEffect(() => {
    const on = () => {
      onChange?.();
      setRoute(read());
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const before = last.current;
    last.current = route;
    const samePage = before.page === route.page;
    // Switching account or library tabs keeps the page still and the focus on the tab.
    if (samePage && (route.page === "account" || route.page === "library")) return;
    // Later, so a menu that is closing has finished handing focus back.
    const later = window.setTimeout(() => {
      const part = target(route);
      if (part) {
        part.scrollIntoView({ block: "nearest" });
        return focusOn(part.querySelector<HTMLElement>("h2") ?? part);
      }
      if (!moved) return;
      window.scrollTo(0, 0);
      // A field that asked for focus keeps it.
      if (!document.activeElement?.matches("main input")) focusOn(document.querySelector<HTMLElement>("main h1, main h2"));
    }, 0);
    return () => window.clearTimeout(later);
  }, [route]);
  return [route, setRoute] as const;
}

export function useTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
