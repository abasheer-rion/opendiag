// Entrance animations belong to arriving at the site and to things the reader opens. A page of the app that is
// drawn again on a page change would replay them, which reads as a flash, so they are finished before it is painted.
const ENTRANCES = new Set(["coder-in", "coder-step", "coder-tile-in", "coder-svc-in", "coder-svc-back", "au-rise", "acc-rise", "acc-fade", "acc-switch", "co-in", "co-rise"]);

type Running = { finish(): void; animationName?: string };

/** The part of the address that names the page: "#scan/abc" is "scan". */
export const pageOf = (url: string): string => (url.split("#")[1] ?? "").split("/")[0]!;

export function settle(animations: readonly object[]): void {
  for (const a of animations as Running[]) if (a.animationName && ENTRANCES.has(a.animationName)) a.finish();
}

export function startSettle(): void {
  window.addEventListener("hashchange", (e) => {
    if (pageOf(e.oldURL) === pageOf(e.newURL)) return;
    // React has drawn the new page by the next frame's callbacks, which run before it is painted.
    requestAnimationFrame(() => settle(document.getAnimations()));
  });
}
