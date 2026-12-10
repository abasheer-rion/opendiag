import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { plainError } from "./data/errors.ts";
import { Icons } from "./icons.tsx";

/** The one small badge in every header. This build only reads. */
export const BadgeContext = createContext<string>("Simulator");

/** Connection indicator in the header. Null in the simulator. */
export const LinkContext = createContext<{ word: string; tone: "ok" | "bad" } | null>(null);

/** The small "i" button. Opens a dialog with the explanation. Escape or the close button shuts it. */
export function Info({ title, children }: { title: string; children: ReactNode }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const open = () => {
    const d = dlg.current;
    const b = trigger.current;
    if (!d) return;
    d.removeAttribute("data-closing");
    d.showModal();
    // Grow out of the "i" button and shrink back into it.
    if (b) {
      const r = b.getBoundingClientRect();
      d.style.setProperty("--ox", `${r.left + r.width / 2 - d.offsetLeft}px`);
      d.style.setProperty("--oy", `${r.top + r.height / 2 - d.offsetTop}px`);
    }
  };
  // Play the short exit, then really close. The timer covers browsers that skip the animation.
  const close = () => {
    const d = dlg.current;
    if (!d || !d.open || d.hasAttribute("data-closing")) return;
    d.setAttribute("data-closing", "");
    window.setTimeout(() => {
      if (d.open) d.close();
      d.removeAttribute("data-closing");
    }, 220);
  };
  return (
    <>
      <button ref={trigger} className="icon" aria-label={`Info: ${title}`} aria-haspopup="dialog" onClick={open}>
        {Icons.info}
      </button>
      <dialog
        ref={dlg}
        className="info"
        aria-labelledby={id}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          // A click on the dim backdrop lands on the dialog element itself.
          if (e.target === dlg.current) close();
        }}
      >
        <div className="info-head">
          <h2 id={id}>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close} autoFocus>
            {Icons.close}
          </button>
        </div>
        <div className="info-body">{children}</div>
      </dialog>
    </>
  );
}

export function Header({ title, onBack, info }: { title: string; onBack?: (() => void) | undefined; info?: ReactNode }) {
  const badge = useContext(BadgeContext);
  const link = useContext(LinkContext);
  const h = useRef<HTMLHeadingElement>(null);
  // Move focus to the new screen's title so keyboard and screen reader users are not left on a removed button.
  useEffect(() => {
    if (onBack) h.current?.focus();
  }, []);
  return (
    <header>
      {onBack ? (
        <button className="icon" aria-label="Back" onClick={onBack}>
          {Icons.back}
        </button>
      ) : (
        <span className="slot" />
      )}
      <h1 ref={h} tabIndex={-1}>{title}</h1>
      <span className="end">
        {link && <span className={`link ${link.tone}`} role="status">{link.word}</span>}
        <span className="badge">{badge}</span>
        {info ? <Info title={title}>{info}</Info> : <span className="slot" />}
      </span>
    </header>
  );
}

export function List({ children }: { children: ReactNode }) {
  return <div className="list">{children}</div>;
}

export function Section({ title }: { title: string }) {
  return <h2 className="section">{title}</h2>;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="note">{children}</p>;
}

/** A word with a mark, so colour is never the only signal. */
export function Pill({ tone, children }: { tone: "ok" | "bad"; children: ReactNode }) {
  return (
    <span className={`pill ${tone}`}>
      {tone === "ok" ? Icons.ok : Icons.warn}
      {children}
    </span>
  );
}

interface RowProps {
  label: ReactNode;
  value?: ReactNode;
  sub?: ReactNode;
  /** Show the value in the code font. */
  mono?: boolean;
  /** When set the row is a button with a chevron on the right. */
  onOpen?: () => void;
}

export function Row({ label, value, sub, mono, onOpen }: RowProps) {
  const body = (
    <>
      <div className="l">
        {label}
        {sub ? <div className="sub">{sub}</div> : null}
      </div>
      {value ? <div key={typeof value === "string" ? value : undefined} className={`${mono ? "r mono" : "r"}${typeof value === "string" ? " tick" : ""}`}>{value}</div> : null}
      {onOpen ? <span className="chev" aria-hidden="true">{Icons.chevron}</span> : null}
    </>
  );
  return onOpen ? (
    <button className="row" onClick={onOpen}>{body}</button>
  ) : (
    <div className="row">{body}</div>
  );
}

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
}

/** Run an async read when the screen opens. */
export function useLoad<T>(fn: () => Promise<T>, deps: readonly unknown[]): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ data: undefined, error: undefined });
  useEffect(() => {
    let live = true;
    setState({ data: undefined, error: undefined });
    fn().then(
      (data) => live && setState({ data, error: undefined }),
      (e: unknown) => live && setState({ data: undefined, error: plainError(e) }),
    );
    return () => {
      live = false;
    };
  }, deps);
  return state;
}

/** Poll `fn` every `ms`, never overlapping two reads. */
export function usePoll<T>(fn: () => Promise<T>, ms: number): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ data: undefined, error: undefined });
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const data = await fn();
        if (live) setState({ data, error: undefined });
      } catch (e) {
        if (live) setState({ data: undefined, error: plainError(e) });
      }
      if (live) timer = setTimeout(tick, ms);
    };
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ms]);
  return state;
}

export function Status<T>({ s, children }: { s: Loaded<T>; children: (d: T) => ReactNode }) {
  if (s.error) return <p className="note bad" role="alert">Could not read: {s.error}</p>;
  if (s.data === undefined) return <p className="note" role="status">Reading...</p>;
  return <>{children(s.data)}</>;
}
