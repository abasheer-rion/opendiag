// Small pieces the screens share: loading hooks, the "i" info button, notes, the scan bar, the page frame.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Dialog, Icon, Meter, PageHeader, Skeleton, Tooltip } from "@opendiag/ui";
import { plainError } from "./data/errors.ts";
import type { ScanProgress } from "./data/session.ts";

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

/** Show a read: the result, an error in words, or a quiet "Reading..." while it runs. */
export function Load<T>({ s, children }: { s: Loaded<T>; children: (d: T) => ReactNode }) {
  if (s.error) return <Note tone="bad">Could not read: {s.error}</Note>;
  if (s.data === undefined) {
    return (
      <div className="app-reading" role="status">
        <Skeleton width="40%" />
        <span className="sr-only">Reading...</span>
      </div>
    );
  }
  return <>{children(s.data)}</>;
}

export function Note({ tone = "plain", children }: { tone?: "plain" | "bad"; children: ReactNode }) {
  return (
    <p className={`app-note ${tone}`} role={tone === "bad" ? "alert" : undefined}>
      {tone === "bad" && <Icon name="alert" size={14} />}
      <span>{children}</span>
    </p>
  );
}

/** The small "i" button. A tooltip names it; a click opens the explanation in a dialog. */
export function Info({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <>
      <Tooltip text="About this screen">
        <button ref={trigger} type="button" className="ui-iconbtn ui-iconbtn-soft app-info-btn" aria-label={`Info: ${title}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Icon name="info" size={14} />
        </button>
      </Tooltip>
      <Dialog open={open} onClose={close} title={title} width={480}>
        <div className="app-info">{children}</div>
      </Dialog>
    </>
  );
}

/** A screen: its header (title, back, the "i") and the content under it. */
export function Page({ title, info, back, actions, description, children }: { title: string; info?: ReactNode; back?: (() => void) | undefined; actions?: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return (
    <>
      <PageHeader
        title={title}
        description={description}
        eyebrow={back ? <Button variant="tertiary" size="sm" icon="chevronLeft" onClick={back}>Back</Button> : undefined}
        actions={
          <>
            {actions}
            {info ? <Info title={title}>{info}</Info> : null}
          </>
        }
      />
      <div className="app-stack anim-rise">{children}</div>
    </>
  );
}

export function scanFraction(p: ScanProgress | undefined): number | undefined {
  if (!p) return undefined;
  const [done, max] = p.phase === "addresses" ? [p.done, p.total + p.found] : [p.total + p.done, p.total * 2];
  return max > 0 ? Math.min(1, done / max) : 0;
}

/** Scan progress: a bar and a count. */
export function ScanBar({ p }: { p: ScanProgress | undefined }) {
  return (
    <div className="app-scan" role="status">
      <span>{p?.phase === "faults" ? "Reading faults" : `Looking for modules${p?.found ? ` · ${p.found} found` : ""}`}</span>
      <Meter value={scanFraction(p) ?? 0} label="Scan" />
      <span className="app-scan-n">{p ? `${p.done}/${p.total}` : "..."}</span>
    </div>
  );
}
