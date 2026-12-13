// Moving focus to where the reader has gone, without moving the page.
export function focusOn(el: HTMLElement | null | undefined): void {
  if (!el) return;
  if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

/** A link to part of a page that is drawn after it loads: go there, and again when the address changes. */
export function followHash(): () => void {
  const home = document.title;
  const go = () => {
    const target = document.getElementById(window.location.hash.slice(1));
    const heading = target?.matches("h1, h2") ? target : target?.querySelector<HTMLElement>("h1, h2");
    document.title = heading && target?.tagName === "ARTICLE" ? `${heading.textContent} - OpenDiag` : home;
    if (!target) return;
    target.scrollIntoView();
    focusOn(heading ?? target);
  };
  go();
  window.addEventListener("hashchange", go);
  return () => window.removeEventListener("hashchange", go);
}
