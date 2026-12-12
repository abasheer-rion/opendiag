import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MS } from "../lib/motion.ts";

/** A small "i" button that opens a short explanation. It grows out of the button and shrinks back into it. Esc or a click outside closes it. */
export function Info({ label, children, align = "start" }: { label: string; children: ReactNode; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const id = useId();

  const show = () => {
    window.clearTimeout(timer.current);
    setMounted(true);
    setOpen(true);
  };
  const hide = () => {
    setOpen(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMounted(false), MS.popOut + 40);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) hide();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        hide();
        btn.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <span className="info" ref={wrap}>
      <button ref={btn} type="button" className="i-btn" aria-label={`About ${label}`} aria-expanded={open} aria-controls={mounted ? id : undefined} onClick={() => (open ? hide() : show())}>
        i
      </button>
      {mounted && (
        <span id={id} role="note" className={`i-pop ${align}`} data-state={open ? "open" : "closed"}>
          {children}
        </span>
      )}
    </span>
  );
}
