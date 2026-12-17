// The app frame, generic. A quiet left sidebar (brand row, a workspace row, an optional segmented
// switch, a nav tree whose nested children open under the active item, a footer), a slim top bar
// (menu button on small screens, search trigger, slots) and the page. Below 860px the sidebar is a drawer.
// Routing is the caller's: pass hrefs for hash links, or onNavigate to route in state.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import { Logo } from "./logo";
import { Kbd } from "./text";
import { filterPalette, isActive, type NavGroup, type NavNode, type PaletteItem } from "./nav";
import { createPortal } from "react-dom";
import { Vx } from "./vars";
import { useModal } from "./overlays";
import { useLeave } from "./leave";

export type { NavGroup, NavNode, PaletteItem } from "./nav";

export interface Brand { name: string; mark?: ReactNode; href?: string; badge?: ReactNode; onClick?: () => void }

export interface Switcher { label: string; value: string; options: readonly (readonly [string, string, string?])[]; onChange: (v: string) => void }

export interface ShellProps {
  brand: Brand;
  /** A row under the brand: the connection, the car, the workspace. */
  workspace?: ReactNode;
  nav: readonly NavGroup[];
  activeId: string;
  onNavigate?: (node: NavNode) => void;
  switcher?: Switcher;
  /** The search trigger in the top bar. Hook it to your command palette. */
  search?: { label?: string; onOpen: () => void };
  topLeft?: ReactNode;
  topRight?: ReactNode;
  sidebarFooter?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}

function plainClick(e: React.MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

function NavLink({ node, className, onNavigate, onPick, children, tabIndex, current }: { node: NavNode; className: string; onNavigate?: (n: NavNode) => void; onPick?: () => void; children: ReactNode; tabIndex?: number; current?: boolean }) {
  const cur = current ? "page" : undefined;
  if (node.href) {
    return <a href={node.href} className={className} tabIndex={tabIndex} aria-current={cur} onClick={(e) => { onPick?.(); if (onNavigate && plainClick(e)) { e.preventDefault(); onNavigate(node); } }}>{children}</a>;
  }
  return <button type="button" className={className} tabIndex={tabIndex} aria-current={cur} onClick={() => { onPick?.(); onNavigate?.(node); }}>{children}</button>;
}

export function Sidebar({ brand, workspace, nav, activeId, onNavigate, switcher, footer, onPick, hidden }: Pick<ShellProps, "brand" | "workspace" | "nav" | "activeId" | "onNavigate" | "switcher"> & { footer?: ReactNode; onPick?: () => void; hidden?: boolean }) {
  const brandInner = (
    <>
      <span className="ui-org-mark" aria-hidden>{brand.mark ?? <Logo size={18} />}</span>
      <span className="ui-org-name">{brand.name}</span>
      {brand.badge && <span className="ui-org-badge">{brand.badge}</span>}
    </>
  );
  return (
    <aside className="ui-side" inert={hidden}>
      <div className="ui-org">
        {brand.href
          ? <a className="ui-org-button" href={brand.href} onClick={brand.onClick ? (e) => { if (plainClick(e)) { e.preventDefault(); brand.onClick!(); } } : undefined}>{brandInner}</a>
          : <button type="button" className="ui-org-button" onClick={brand.onClick}>{brandInner}</button>}
      </div>
      {workspace && <div className="ui-workspace">{workspace}</div>}
      {switcher && (
        <div className="ui-switcher">
          <div className="ui-seg ui-seg-sm ui-seg-full" role="radiogroup" aria-label={switcher.label}>
            {switcher.options.map(([v, l, icon]) => (
              <button key={v} type="button" role="radio" aria-checked={v === switcher.value} className={v === switcher.value ? "on" : ""} onClick={() => switcher.onChange(v)}>
                {icon && <Icon name={icon} size={13} />}{l}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="ui-nav-wrap">
        {nav.map((g, gi) => (
          <nav key={g.id} className={`ui-nav ${gi > 0 ? "sep" : ""}`.trim()} aria-label={g.label ?? "Main"}>
            {g.label && <div className="ui-side-label">{g.label}</div>}
            {g.items.map((n) => {
              const active = isActive(nav, n.id, activeId);
              const current = n.id === activeId;
              return (
                <div key={n.id}>
                  <NavLink node={n} current={current} onNavigate={onNavigate} onPick={onPick} className={`ui-nav-item ${active ? "active" : ""}`.trim()}>
                    <span className="ui-nav-ico">{n.icon && <Icon name={n.icon} size={14} />}</span>
                    <span className="ui-nav-lbl">{n.label}</span>
                    {n.badge && <span className="ui-nav-badge">{n.badge}</span>}
                  </NavLink>
                  {n.children && (
                    <div className={`ui-nav-children ${active ? "open" : ""}`.trim()} hidden={!active}>
                      {n.children.map((c) => (
                        <NavLink key={c.id} node={c} current={c.id === activeId} onNavigate={onNavigate} onPick={onPick} className={`ui-nav-child ${isActive(nav, c.id, activeId) ? "on" : ""}`.trim()} tabIndex={active ? 0 : -1}>{c.label}</NavLink>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        ))}
      </div>
      {footer && <div className="ui-side-foot">{footer}</div>}
    </aside>
  );
}

export function TopBar({ search, left, right, onMenu }: { search?: ShellProps["search"]; left?: ReactNode; right?: ReactNode; onMenu: () => void }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className={`ui-topbar ${scrolled ? "scrolled" : ""}`.trim()}>
      <button type="button" className="ui-icon-btn ui-menu-btn" aria-label="Menu" onClick={onMenu}><Icon name="menu" /></button>
      {left}
      {search && (
        <button type="button" className="ui-search-trigger" onClick={search.onOpen}>
          <Icon name="search" size={13} /> <span>{search.label ?? "Search"}</span> <Kbd>{"⌘K"}</Kbd>
        </button>
      )}
      <div className="ui-topbar-right">{right}</div>
    </header>
  );
}

/** True while the sidebar is a drawer. Matches the breakpoint in ui.css. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 860px)");
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

export function Shell({ brand, workspace, nav, activeId, onNavigate, switcher, search, topLeft, topRight, sidebarFooter, wide, children }: ShellProps) {
  const [open, setOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const narrow = useNarrow();
  // The drawer takes focus when it opens and hands it back to the Menu button when it closes.
  useEffect(() => {
    const find = (q: string) => frame.current?.querySelector<HTMLElement>(q);
    if (open) (find(".ui-side [aria-current=page]") ?? find(".ui-side a, .ui-side button"))?.focus();
    else if (wasOpen.current) find(".ui-menu-btn")?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  // Any navigation closes the drawer and puts the page back at the top.
  useEffect(() => { setOpen(false); }, [activeId]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
  return (
    <div ref={frame} className={`ui-frame ${open ? "nav-open" : ""}`.trim()}>
      <Sidebar brand={brand} workspace={workspace} nav={nav} activeId={activeId} onNavigate={onNavigate} switcher={switcher} footer={sidebarFooter} onPick={() => setOpen(false)} hidden={narrow && !open} />
      <div className="ui-scrim-nav" onClick={() => setOpen(false)} />
      <div className="ui-main-col">
        <TopBar search={search} left={topLeft} right={topRight} onMenu={() => setOpen(true)} />
        <main ref={main} className={`ui-main ${wide ? "wide" : ""}`.trim()}>{children}</main>
      </div>
    </div>
  );
}

// Command palette ------------------------------------------------------------------------------

/** Opens on Cmd or Ctrl plus K, or on "/" when not typing in a field. */
export function usePaletteHotkey(onOpen: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.getAttribute("role") === "combobox" || t.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); onOpen(); }
      else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onOpen(); }
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onOpen]);
}

export function CommandPalette({ open, onClose, items, placeholder = "Search screens, modules and faults" }: { open: boolean; onClose: () => void; items: readonly PaletteItem[]; placeholder?: string }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listId = useId();
  const results = useMemo(() => filterPalette(items, q), [items, q]);
  const modal = useModal(open);
  useLeave(open, modal);
  useEffect(() => { if (open) { setQ(""); setSel(0); } }, [open]);
  useEffect(() => { setSel(0); }, [q]);
  if (!open) return null;
  const choose = (it: PaletteItem | undefined) => { if (it) { onClose(); it.run(); } };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(results[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };
  return createPortal(
    <div ref={modal} className="ui-scrim ui-palette-scrim anim-fade" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ui-palette anim-pop" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKey}>
        <div className="ui-palette-in">
          <Icon name="search" size={15} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder}
            role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={results[sel] ? `${listId}-${results[sel]!.id}` : undefined} />
        </div>
        <ul className="ui-palette-list" id={listId} role="listbox">
          {results.length === 0 && <li className="ui-palette-none">Nothing matches.</li>}
          {results.map((r, i) => (
            <Vx as="li" key={r.id} id={`${listId}-${r.id}`} role="option" aria-selected={i === sel} className={`ui-palette-row ${i === sel ? "on" : ""}`.trim()}
              vars={{ "--ui-delay": `${Math.min(i, 8) * 30}ms` }} onMouseMove={() => setSel(i)} onClick={() => choose(r)}>
              {r.icon && <Icon name={r.icon} size={14} />}
              {r.kind && <span className="ui-palette-kind">{r.kind}</span>}
              <span className="ui-palette-title">{r.title}</span>
              {r.sub && <span className="ui-palette-sub">{r.sub}</span>}
            </Vx>
          ))}
        </ul>
        <div className="ui-palette-foot"><span><Kbd>{"↑"}</Kbd> <Kbd>{"↓"}</Kbd> move</span><span><Kbd>{"↵"}</Kbd> open</span><span><Kbd>Esc</Kbd> close</span></div>
      </div>
    </div>,
    document.body,
  );
}
