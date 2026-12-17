// A word with an explanation card. Hover or keyboard focus shows it after a short wait. A click or
// tap pins it open and a second one closes it. A hover card stays while the pointer is on it, Escape
// closes it, and only one card is open at a time.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cardMaxHeight, place } from "./placement";
import { applyVars } from "./vars";
import { useLeave } from "./leave";

const IN_MS = 150;
const OUT_MS = 150;
/** Closes whichever card is open now. Opening another one calls it. */
let closeCurrent: (() => void) | undefined;

export function Explain({ card, description, children, className = "", label }: { card: ReactNode; description: string; children: ReactNode; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const float = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const pinned = useRef(false);
  const id = useId();
  useLeave(open, float);

  const later = (v: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(v), v ? IN_MS : OUT_MS);
  };
  const now = (v: boolean) => {
    window.clearTimeout(timer.current);
    if (!v) pinned.current = false;
    setOpen(v);
  };
  /** The pointer left: a pinned card stays. */
  const leave = () => {
    if (pinned.current) window.clearTimeout(timer.current);
    else later(false);
  };
  const toggle = () => {
    const close = open && pinned.current;
    pinned.current = !close;
    now(!close);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    if (!open) return;
    const close = () => now(false);
    closeCurrent?.();
    closeCurrent = close;
    return () => {
      if (closeCurrent === close) closeCurrent = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useLayoutEffect(() => {
    const a = anchor.current, f = float.current;
    if (!open || !a || !f) return;
    const r = a.getBoundingClientRect();
    applyVars(f, { "--ui-max-h": `${cardMaxHeight(r, window.innerHeight)}px` });
    const p = place({ left: r.left, top: r.top, width: r.width, height: r.height }, { width: f.offsetWidth, height: f.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, "bottom-start");
    applyVars(f, { "--ui-left": `${Math.round(p.x)}px`, "--ui-top": `${Math.round(p.y)}px`, "--ui-origin": p.origin });
    f.dataset.ready = "1";
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => t instanceof Node && (float.current?.contains(t) || anchor.current?.contains(t));
    const away = (e: Event) => { if (!inside(e.target)) now(false); };
    // Capture, so Escape closes the card first and not a dialog behind it.
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); now(false); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc, true);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);

  return (
    <>
      <button ref={anchor} type="button" className={`ui-explain ${className}`.trim()} aria-label={label} aria-expanded={open} aria-describedby={id}
        onPointerEnter={(e) => e.pointerType !== "touch" && later(true)} onPointerLeave={(e) => e.pointerType !== "touch" && leave()}
        onClick={toggle}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && later(true)} onBlur={() => later(false)}>
        {children}
      </button>
      {/* Always in the page, so a screen reader has it the moment the word takes focus. */}
      <span id={id} hidden>{description}</span>
      {open && createPortal(
        <div ref={float} role="tooltip" className="ui-card" onPointerEnter={() => window.clearTimeout(timer.current)} onPointerLeave={(e) => e.pointerType !== "touch" && leave()}
          onPointerDown={(e) => e.preventDefault()}>
          {card}
        </div>,
        anchor.current?.closest(".ui-scrim") ?? document.body,
      )}
    </>
  );
}
