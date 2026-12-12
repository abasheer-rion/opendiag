// Scroll reveal. Things below the fold start hidden and settle in once, with a short stagger when several arrive together.
// State lives in a data attribute so React never overwrites it.
import { staggerDelay } from "./motion.ts";

const TARGETS = ".sec h2, .sec-sub, .sub-h, .tiles > li, .steps > li, .rows > li, .plain > li, .stats > div, .code-block, .search, .tbl-wrap, .more, .foot";

export function startReveal(): () => void {
  const root = document.documentElement;
  const io = new IntersectionObserver(
    (entries) => {
      const hits = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left);
      hits.forEach((e, k) => {
        const el = e.target as HTMLElement;
        el.style.setProperty("--rv-delay", `${staggerDelay(k)}ms`);
        el.dataset.rv = "in";
        io.unobserve(el);
      });
    },
    { rootMargin: "0px 0px -6% 0px", threshold: 0.06 },
  );
  document.querySelectorAll<HTMLElement>(TARGETS).forEach((el) => {
    if (el.dataset.rv) return;
    // Anything already on screen or above it just stays put.
    if (el.getBoundingClientRect().top < window.innerHeight * 0.94) return;
    el.dataset.rv = "wait";
    io.observe(el);
  });
  return () => io.disconnect();
}
