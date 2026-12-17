// Things that float: tooltips, menus, dialogs and toasts. Placement is a small pure function
// (placement.ts), no positioning library. Pop animations grow from the trigger (scale .95, origin at the trigger).
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { applyVars, Vx } from "./vars";
import { place, type Placement } from "./placement";
import { motionOff, useLeave } from "./leave";


const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal behaviour for a scrim element that is a direct child of <body> (render it with createPortal):
 * focus moves in on open, Tab stays inside, the page behind is inert, and focus returns to the opener on close.
 */
export function useModal(open: boolean) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!open || !el) return;
    const opener = document.activeElement as HTMLElement | null;
    const behind = [...document.body.children].filter((c) => c !== el && !c.hasAttribute("inert"));
    behind.forEach((c) => c.setAttribute("inert", ""));
    const focusables = () => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => !n.hasAttribute("hidden"));
    if (!el.contains(document.activeElement)) (focusables()[0] ?? el).focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0]!, last = list[list.length - 1]!, a = document.activeElement;
      if (e.shiftKey && (a === first || !el.contains(a))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (a === last || !el.contains(a))) { e.preventDefault(); first.focus(); }
    };
    el.addEventListener("keydown", trap);
    return () => {
      el.removeEventListener("keydown", trap);
      behind.forEach((c) => c.removeAttribute("inert"));
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);
  return root;
}

export type { Placement } from "./placement";

function usePlacement(open: boolean, anchor: RefObject<HTMLElement | null>, placement: Placement) {
  const float = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const a = anchor.current, f = float.current;
    if (!open || !a || !f) return;
    const r = a.getBoundingClientRect();
    const p = place({ left: r.left, top: r.top, width: r.width, height: r.height }, { width: f.offsetWidth, height: f.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, placement);
    applyVars(f, { "--ui-left": `${Math.round(p.x)}px`, "--ui-top": `${Math.round(p.y)}px`, "--ui-origin": p.origin });
    f.dataset.ready = "1";
  }, [open, anchor, placement]);
  useLeave(open, float);
  return float;
}

/** A dark tooltip on hover or focus. Plain text only. */
export function Tooltip({ text, children, placement = "top" }: { text: string; children: ReactNode; placement?: Placement }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const float = usePlacement(open, anchor, placement);
  const id = useId();
  return (
    <span ref={anchor} className="ui-tip-anchor" aria-describedby={open ? id : undefined}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      {children}
      {open && <div ref={float} id={id} className="ui-tip" role="tooltip">{text}</div>}
    </span>
  );
}

export interface MenuItem { label: string; icon?: string; onSelect: () => void; danger?: boolean }

/** A dropdown menu under a trigger. Closes on choice, Escape or a click elsewhere. Arrow keys move; focus goes to the first item on open and back to the trigger on close. */
export function Menu({ trigger, items, placement = "bottom-end" }: { trigger: (open: boolean) => ReactNode; items: MenuItem[]; placement?: Placement }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const float = usePlacement(open, anchor, placement);
  const buttons = () => [...(float.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  const toTrigger = () => anchor.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
  const close = useCallback((refocus: boolean) => { setOpen(false); if (refocus) requestAnimationFrame(toTrigger); }, []);
  // Mark the trigger's own button as a menu button, so assistive tech announces it and its state.
  useEffect(() => {
    const t = anchor.current?.querySelector("button, [role=button]");
    if (!t) return;
    t.setAttribute("aria-haspopup", "menu");
    t.setAttribute("aria-expanded", String(open));
  });
  useEffect(() => {
    if (!open) return;
    buttons()[0]?.focus();
    const away = (e: MouseEvent) => { if (!anchor.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(true); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const onKeys = (e: React.KeyboardEvent) => {
    const btns = buttons();
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    let n = -1;
    if (e.key === "ArrowDown") n = (i + 1) % btns.length;
    else if (e.key === "ArrowUp") n = (i + btns.length - 1) % btns.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = btns.length - 1;
    else if (e.key === "Tab") { setOpen(false); return; }
    if (n < 0) return;
    e.preventDefault();
    btns[n]?.focus();
  };
  return (
    <div className="ui-menu-anchor" ref={anchor} onKeyDown={(e) => { if (!open && e.key === "ArrowDown") { e.preventDefault(); setOpen(true); } }}>
      <span onClick={() => setOpen((o) => !o)}>{trigger(open)}</span>
      {open && (
        <div ref={float} className="ui-menu anim-pop" role="menu" onKeyDown={onKeys}>
          {items.map((i) => (
            <button key={i.label} type="button" role="menuitem" className={i.danger ? "danger" : ""} onClick={() => { close(true); i.onSelect(); }}>
              {i.icon && <Icon name={i.icon} size={13} />} {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A modal dialog over a dimmed page. Escape or the scrim closes it. */
export function Dialog({ open, onClose, title, children, footer, width = 560 }:
  { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: number }) {
  const root = useModal(open);
  const titleId = useId();
  useLeave(open, root);
  // The dialog grows out of the control that opened it, and leaves back towards it. Runs before focus moves in.
  useLayoutEffect(() => {
    const d = root.current?.querySelector<HTMLElement>(".ui-dialog"), from = document.activeElement;
    if (!open || !d || !from || from === document.body || d.contains(from)) return;
    const r = from.getBoundingClientRect();
    applyVars(d, { "--ui-origin": `${Math.round(r.left + r.width / 2 - d.offsetLeft)}px ${Math.round(r.top + r.height / 2 - d.offsetTop)}px` });
  }, [open, root]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div ref={root} className="ui-scrim anim-fade" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <Vx className="ui-dialog anim-pop" vars={{ "--ui-dialog-w": `${width}px` }} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="ui-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="ui-iconbtn ui-iconbtn-plain" aria-label="Close" onClick={onClose}><Icon name="close" size={14} /></button>
        </div>
        <div className="ui-dialog-body">{children}</div>
        {footer && <div className="ui-dialog-foot">{footer}</div>}
      </Vx>
    </div>,
    document.body,
  );
}

// Toasts: call toast("Saved") from anywhere; <Toaster /> (mounted once) shows them.
export interface ToastItem { id: number; text: string; tone: "default" | "info"; action?: { label: string; run: () => void }; closing?: boolean }
let toasts: ToastItem[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
const drop = (id: number) => { toasts = toasts.filter((x) => x.id !== id); emit(); };
/** Marks the toast as leaving, and takes it out once its exit has played. */
function dismiss(id: number) {
  if (motionOff()) return drop(id);
  toasts = toasts.map((x) => (x.id === id ? { ...x, closing: true } : x));
  emit();
  window.setTimeout(() => drop(id), 200);
}

export function toast(text: string, opts: { tone?: ToastItem["tone"]; action?: ToastItem["action"]; ms?: number } = {}) {
  const t: ToastItem = { id: ++seq, text, tone: opts.tone ?? "default", action: opts.action };
  toasts = [...toasts, t];
  emit();
  window.setTimeout(() => dismiss(t.id), opts.ms ?? 4000);
}

export function Toaster() {
  const list = useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l); }; }, () => toasts);
  return (
    <div className="ui-toaster" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`ui-toast anim-rise ${t.tone}${t.closing ? " closing" : ""}`}>
          {t.tone === "info" && <Icon name="info" size={15} />}
          <span>{t.text}</span>
          {t.action && <button type="button" disabled={t.closing} onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}
