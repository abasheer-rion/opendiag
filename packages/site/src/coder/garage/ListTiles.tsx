// The two Overview tiles that show a short list: service by colour, and the last faults climbing past.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Art, Icon, Tile } from "@opendiag/ui";
import { useInView, useReducedMotion, useVisible } from "../../lib/hooks.ts";
import { shouldRunLoop } from "../../lib/motion.ts";
import { ladderRows, LEVEL_WORD, SHOWN_FAULTS, type FaultRow, type ServiceRow } from "./glance.ts";

const LEVEL_ICON = { ok: "check", soon: "clock", overdue: "alert" } as const;

/** How long each row rests before the next climb. */
const CLIMB_EVERY_MS = 2600;

function ListTile({ icon, label, href, children }: { icon: string; label: string; href: string; children: ReactNode }) {
  return (
    <a className="ui-tile ui-has-art wide coder-list-tile" href={href}>
      <Art icon={icon} />
      <span className="ui-tile-label">{label}</span>
      {children}
    </a>
  );
}

export function ServiceTile({ rows, label = "Service" }: { rows: readonly ServiceRow[]; label?: string }) {
  if (!rows.length) return <Tile wide icon="calendar" label="Service" href="#service">Service log</Tile>;
  return (
    <ListTile icon="calendar" label={label} href="#service">
      <span className="coder-glance">
        {rows.map((r) => (
          <span className="coder-glance-row" key={r.key}>
            <span className="coder-glance-name">{r.name}</span>
            {r.level
              ? <span className={`coder-due ${r.level}`}><Icon name={LEVEL_ICON[r.level]} size={14} />{LEVEL_WORD[r.level]}</span>
              : <span className="coder-due">{r.note}</span>}
          </span>
        ))}
      </span>
    </ListTile>
  );
}

const faultLine = (f: FaultRow) => (
  <>
    <span className="coder-glance-code">{f.code}</span>
    <span className="coder-glance-name">{f.text}</span>
  </>
);

export function FaultTile({ faults, label, href }: { faults: readonly FaultRow[]; label: string; href: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const visible = useVisible();
  const inView = useInView(ref, { once: false, rootMargin: "0px", threshold: 0 });
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [step, setStep] = useState(0);
  const moving = faults.length >= SHOWN_FAULTS && !reduced;
  const run = moving && !hover && !focus && shouldRunLoop({ reduced, visible, inView });
  useEffect(() => {
    if (!run) return;
    const t = window.setInterval(() => setStep((n) => n + 1), CLIMB_EVERY_MS);
    return () => window.clearInterval(t);
  }, [run]);
  // A still list starts at the newest and leaves nothing above it.
  const rows = moving ? ladderRows(faults, step) : faults.slice(0, SHOWN_FAULTS);
  return (
    <span className="coder-ladder-hold" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>
      <ListTile icon="engine" label={label} href={href}>
        {/* Read once, whole and still; the moving copy is for the eyes. */}
        <span className="coder-sr">{faults.map((f) => `${f.code} ${f.text ?? ""}`).join(". ")}</span>
        <span className="coder-glance coder-ladder" ref={ref} aria-hidden>
          {/* A new key each step restarts the climb. */}
          <span className={`coder-ladder-track${moving ? " loop" : ""}${step ? " climb" : ""}`} key={step}>
            {rows.map((f, i) => <span className="coder-glance-row" key={i}>{faultLine(f)}</span>)}
          </span>
        </span>
      </ListTile>
    </span>
  );
}
