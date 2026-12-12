// Our own dropdown (the select-only combobox pattern): focus stays on the button, the list floats in
// a portal so no container can clip it, and the active option is named by aria-activedescendant.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { listPlace, moveIndex, typeahead } from "./listbox";
import { applyVars } from "./vars";

export function Select<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[]; label: string }) {
  const [state, setState] = useState<"closed" | "open" | "closing">("closed");
  const [at, setAt] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", time: 0 });
  const id = useId();
  const open = state === "open";
  const picked = Math.max(0, options.findIndex(([v]) => v === value));

  const show = (i = picked) => { setAt(i); setState("open"); };
  const hide = () => setState((s) => (s === "open" ? "closing" : s));
  const choose = (i: number) => {
    hide();
    const o = options[i];
    if (o && o[0] !== value) onChange(o[0]);
  };

  useLayoutEffect(() => {
    const b = button.current, l = list.current;
    if (!open || !b || !l) return;
    const r = b.getBoundingClientRect();
    applyVars(l, { "--ui-min-w": `${Math.round(r.width)}px` });
    const p = listPlace({ left: r.left, top: r.top, width: r.width, height: r.height }, { width: l.offsetWidth, height: l.scrollHeight + 2 }, { width: window.innerWidth, height: window.innerHeight });
    applyVars(l, { "--ui-left": `${Math.round(p.left)}px`, "--ui-top": `${Math.round(p.top)}px`, "--ui-max-h": `${Math.floor(p.height)}px`, "--ui-origin": p.origin });
    l.dataset.ready = "1";
    const on = l.children[picked] as HTMLElement | undefined;
    if (on) l.scrollTop = on.offsetTop - (l.clientHeight - on.offsetHeight) / 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep the active option in view without scrolling the page.
  useEffect(() => {
    const l = list.current;
    const on = l?.children[at] as HTMLElement | undefined;
    if (!open || !l || !on) return;
    if (on.offsetTop < l.scrollTop) l.scrollTop = on.offsetTop - 4;
    else if (on.offsetTop + on.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = on.offsetTop + on.offsetHeight - l.clientHeight + 4;
  }, [at, open]);

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => t instanceof Node && (list.current?.contains(t) || button.current?.contains(t));
    const away = (e: Event) => { if (!inside(e.target)) hide(); };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey) return;
    const k = e.key;
    const now = Date.now();
    const typing = now - typed.current.time < 600 && typed.current.text !== "";
    if (k.length === 1 && (k !== " " || typing)) {
      e.preventDefault();
      typed.current = { text: (typing ? typed.current.text : "") + k, time: now };
      const i = typeahead(options.map(([, l]) => l), typed.current.text, open ? at : picked);
      if (!open) show(i < 0 ? picked : i);
      else if (i >= 0) setAt(i);
      return;
    }
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp", "Home", "End"].includes(k)) {
        e.preventDefault();
        show(k === "Home" ? 0 : k === "End" ? options.length - 1 : picked);
      }
      return;
    }
    if (k === "Escape") { e.preventDefault(); e.stopPropagation(); hide(); }
    else if (k === "Tab") hide();
    else if (k === "Enter" || k === " " || (k === "ArrowUp" && e.altKey)) { e.preventDefault(); choose(at); }
    else {
      const i = moveIndex(k, at, options.length);
      if (i >= 0) { e.preventDefault(); setAt(i); }
    }
  };

  return (
    <span className="ui-select">
      <button ref={button} type="button" className="ui-select-btn" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${at}` : undefined}
        onClick={(e) => {
          // WebKit does not focus a button on click, and the list's keys arrive through the button.
          e.currentTarget.focus();
          if (open) hide();
          else show();
        }} onKeyDown={onKey} onKeyUp={(e) => e.key === " " && e.preventDefault()} onBlur={hide}>
        <span>{options[picked]?.[1]}</span>
        <Icon name="chevronDown" size={13} />
      </button>
      {state !== "closed" && createPortal(
        <ul ref={list} id={id} role="listbox" aria-label={label} className={`ui-listbox ${state === "closing" ? "closing" : ""}`.trim()}
          onMouseDown={(e) => e.preventDefault()} onAnimationEnd={() => state === "closing" && setState("closed")}>
          {options.map(([v, l], i) => (
            <li key={v} id={`${id}-${i}`} role="option" aria-selected={v === value} className={`ui-option ${i === at ? "at" : ""}`.trim()}
              onPointerMove={() => setAt(i)} onClick={() => choose(i)}>
              <span>{l}</span>
              <Icon name="check" size={14} />
            </li>
          ))}
        </ul>,
        button.current?.closest(".ui-scrim") ?? document.body,
      )}
    </span>
  );
}
