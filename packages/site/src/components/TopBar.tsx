import { useEffect, useRef, useState } from "react";
import { REPO } from "../data/content.ts";
import { activeIndex } from "../lib/motion.ts";

const LINKS = [
  ["Features", "#features"],
  ["Adapters", "#adapters"],
  ["Cars", "#cars"],
  ["Tested", "#tested"],
  ["FAQ", "#faq"],
] as const;

/** Every section in page order, so the bar can tell when you are between two of its links. */
const SECTIONS = ["features", "how", "adapters", "cars", "tested", "safety", "get", "faq"] as const;

export function TopBar() {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const nav = useRef<HTMLElement>(null);
  const links = useRef<(HTMLAnchorElement | null)[]>([]);
  const placed = useRef(false);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);

  // Scroll spy: one read per frame, only while scrolling.
  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      const line = window.innerHeight * 0.3;
      const tops = SECTIONS.map((id) => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity);
      const i = activeIndex(tops, line);
      const id = i < 0 ? "" : SECTIONS[i];
      setActive(LINKS.findIndex(([, h]) => h === `#${id}`));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  // Slide the underline to the active link. Position is two plain numbers, so only transform animates.
  useEffect(() => {
    const place = () => {
      const n = nav.current;
      const a = links.current[active];
      if (!n || !a) return;
      n.style.setProperty("--ix", String(a.offsetLeft));
      n.style.setProperty("--iw", String(a.offsetWidth));
      if (!placed.current) {
        placed.current = true;
        requestAnimationFrame(() => n.setAttribute("data-ready", "true"));
      }
    };
    place();
    const n = nav.current;
    if (!n) return;
    const ro = new ResizeObserver(place);
    ro.observe(n);
    return () => ro.disconnect();
  }, [active]);

  return (
    <header className="bar">
      <div className="bar-in">
        <a className="mark" href="#top" aria-label="OpenDiag, top of page">
          OpenDiag
        </a>
        <nav aria-label="Main" className={open ? "nav open" : "nav"} id="nav" ref={nav} data-active={active >= 0}>
          <span className="nav-ind" aria-hidden="true" />
          {LINKS.map(([t, h], i) => (
            <a key={h} href={h} ref={(el) => void (links.current[i] = el)} aria-current={active === i ? "location" : undefined} onClick={() => setOpen(false)}>
              {t}
            </a>
          ))}
        </nav>
        <a className="btn small ghost" href={REPO}>
          GitHub
        </a>
        <button type="button" className="menu-btn" aria-expanded={open} aria-controls="nav" onClick={() => setOpen((o) => !o)}>
          {open ? "Close" : "Menu"}
        </button>
      </div>
    </header>
  );
}
