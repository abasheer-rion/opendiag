// Marketing pieces built from the same parts: a top navigation with a mobile drawer, a hero, a footer.
// The page content is the caller's. Styles are in ui.css; nothing here writes a style attribute.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLeave } from "./leave";
import { Icon } from "./icons";
import { Logo } from "./logo";
import type { NavNode } from "./nav";
import type { Brand } from "./shell";

export function SiteHeader({ brand, links, actions, end, onNavigate }: { brand: Brand; links: readonly NavNode[]; actions?: ReactNode; /** Stays in the bar on narrow screens too. */ end?: ReactNode; onNavigate?: (n: NavNode) => void }) {
  const [open, setOpen] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  useLeave(open, drawer);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
  const click = (n: NavNode) => (e: React.MouseEvent) => {
    setOpen(false);
    if (onNavigate && e.button === 0 && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onNavigate(n); }
  };
  return (
    <header className={`ui-site-head ${open ? "open" : ""}`.trim()}>
      <div className="ui-site-head-in">
        <a className="ui-org-button" href={brand.href ?? "/"} onClick={brand.onClick ? (e) => { e.preventDefault(); brand.onClick!(); } : undefined}>
          <span className="ui-org-mark" aria-hidden>{brand.mark ?? <Logo size={18} />}</span>
          <span className="ui-org-name">{brand.name}</span>
          {brand.badge && <span className="ui-org-badge">{brand.badge}</span>}
        </a>
        <nav className="ui-site-links" aria-label="Site">
          {links.map((n) => <a key={n.id} href={n.href} onClick={click(n)}>{n.label}</a>)}
        </nav>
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
