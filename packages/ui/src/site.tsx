// Marketing pieces built from the same parts: a top navigation with a mobile drawer, a hero, a footer.
// The page content is the caller's. Styles are in ui.css; nothing here writes a style attribute.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLeave } from "./leave";
import { Icon } from "./icons";
import { Logo } from "./logo";
import type { NavNode } from "./nav";
import type { Brand } from "./shell";

/** The top bar is two floating groups (Parity's layout): the brand at the left, the links and actions at the right.
 *  Both turn into frosted pills once the page has moved, slide away while reading down and come back on the first scroll up. */
export function SiteHeader({ brand, links, actions, end, onNavigate }: { brand: Brand; links: readonly NavNode[]; actions?: ReactNode; /** Stays in the bar on narrow screens too. */ end?: ReactNode; onNavigate?: (n: NavNode) => void }) {
  const [open, setOpen] = useState(false);
  const [solid, setSolid] = useState(false);
  const [away, setAway] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  useLeave(open, drawer);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
  useEffect(() => {
    let last = window.scrollY, raf = 0;
    const read = () => {
      raf = 0;
      const y = window.scrollY;
      setSolid(y > 8);
      // Down past the first screen hides it; any move up (or being near the top) shows it again.
      if (y < 120 || y < last - 4) setAway(false);
      else if (y > last + 4) setAway(true);
      last = y;
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", on, { passive: true });
    return () => { window.removeEventListener("scroll", on); if (raf) cancelAnimationFrame(raf); };
  }, []);
  const click = (n: NavNode) => (e: React.MouseEvent) => {
    setOpen(false);
    if (onNavigate && e.button === 0 && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onNavigate(n); }
  };
  const hide = away && !open;
  const cls = (...c: string[]) => `ui-corner ${c.join(" ")} ${solid || open ? "solid" : ""} ${hide ? "away" : ""}`.replace(/\s+/g, " ").trim();
  return (
    <header className={`ui-site-head ${open ? "open" : ""}`.trim()}>
      <div className={cls("ui-corner-logo")}>
        <a className="ui-org-button" href={brand.href ?? "/"} onClick={brand.onClick ? (e) => { e.preventDefault(); brand.onClick!(); } : undefined}>
          <span className="ui-org-mark" aria-hidden>{brand.mark ?? <Logo size={18} />}</span>
          <span className="ui-org-name">{brand.name}</span>
          {brand.badge && <span className="ui-org-badge">{brand.badge}</span>}
        </a>
      </div>
      <div className={cls("ui-corner-nav")}>
        <nav className="ui-site-links" aria-label="Site">
          {links.map((n) => <a key={n.id} href={n.href} onClick={click(n)}>{n.label}</a>)}
        </nav>
        <span className="ui-site-gap" aria-hidden />
        <div className="ui-site-actions">{actions}</div>
        {end && <div className="ui-site-end">{end}</div>}
        <button type="button" className="ui-icon-btn ui-site-menu" aria-label="Menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name={open ? "close" : "menu"} /></button>
      </div>
      {open && (
        <nav ref={drawer} className="ui-site-drawer anim-pop" aria-label="Site menu">
          {links.map((n) => <a key={n.id} href={n.href} onClick={click(n)}>{n.label}</a>)}
          {actions && <div className="ui-site-drawer-actions">{actions}</div>}
        </nav>
      )}
    </header>
  );
}

export function Hero({ eyebrow, title, lead, actions, media }: { eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode; actions?: ReactNode; media?: ReactNode }) {
  return (
    <section className="ui-hero">
      <div className="ui-hero-copy">
        {eyebrow && <div className="ui-hero-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {lead && <p className="ui-hero-lead">{lead}</p>}
        {actions && <div className="ui-hero-actions">{actions}</div>}
      </div>
      {media && <div className="ui-hero-media">{media}</div>}
    </section>
  );
}

export function SiteFooter({ children }: { children: ReactNode }) {
  return <footer className="ui-site-foot">{children}</footer>;
}
