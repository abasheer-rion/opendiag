import { useEffect, useState } from "react";
import { REPO } from "../data/content.ts";

const LINKS = [
  ["Features", "#features"],
  ["Cars", "#cars"],
  ["Adapters", "#adapters"],
  ["Tested", "#tested"],
  ["FAQ", "#faq"],
] as const;

export function TopBar() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);

  return (
    <header className="bar">
      <div className="bar-in">
        <a className="mark" href="#top" aria-label="OpenDiag, top of page">
          OpenDiag
        </a>
        <nav aria-label="Main" className={open ? "nav open" : "nav"} id="nav">
          {LINKS.map(([t, h]) => (
            <a key={h} href={h} onClick={() => setOpen(false)}>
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
