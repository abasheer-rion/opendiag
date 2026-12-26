import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "@opendiag/ui";
import {
  ADVANCE_MS, FAULTS, GUARDS, HISTORY, LIVE_VALUES, MODULES, SHOWCASE, STAGE_ROWS, TRACE, TRACE_H, TRACE_W,
  limitY, nextFrame, shouldAdvance, tabForKey, tracePassed, tracePath, type ShowcaseId, type Tone,
} from "../lib/showcase.ts";

const reducedNow = (): boolean =>
  typeof document !== "undefined" &&
  (document.documentElement.getAttribute("data-motion") === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches);

/** A word and an icon in the tone's colour. The colour is never the only signal. */
function State({ tone, word, icon }: { tone: Tone; word: string; icon: string }) {
  return <span className={`mf-state mf-${tone}`}><Icon name={icon} size={12} />{word}</span>;
}

function Logging() {
  const lowest = Math.min(...TRACE);
  const pass = tracePassed();
  return (
    <div className="mf">
      <div className="mf-head"><span className="mf-title">Logging</span><span className="mf-badge">Demo values</span></div>
      <div className="mf-cols mf-cols-log">
        <ul className="mf-list">
          {LIVE_VALUES.map((v) => (
            <li key={v.label}><span className="mf-dim">{v.label}</span><span className="mf-num">{v.value}<small>{v.unit}</small></span></li>
          ))}
        </ul>
        <div className="mf-card">
          <div className="mf-row"><span className="mf-dim">Battery, volts</span><span className="mf-rec"><Icon name="record" size={10} />Recording</span></div>
          <svg className="mf-chart" viewBox={`0 0 ${TRACE_W} ${TRACE_H}`} preserveAspectRatio="none" focusable="false">
            {[0.25, 0.5, 0.75].map((f) => <path key={f} className="mf-grid" d={`M0 ${TRACE_H * f}H${TRACE_W}`} />)}
            <path className="mf-limit" d={`M0 ${limitY()}H${TRACE_W}`} />
            <path className="mf-trace" d={tracePath()} />
          </svg>
          <div className="mf-row"><span className="mf-dim">Limit 12.0 V</span><span className="mf-dim">Last minute</span></div>
        </div>
      </div>
      <div className={`mf-result mf-${pass ? "ok" : "alert"}`}>
        <Icon name={pass ? "checkCircle" : "alert"} size={14} />
        <span>Battery stays above 12.0 V</span>
        <strong>{pass ? "Passed" : "Failed"}</strong>
        <span className="mf-dim">Lowest {lowest.toFixed(1)} V</span>
      </div>
    </div>
  );
}

function Coding() {
  return (
    <div className="mf">
      <div className="mf-head"><span className="mf-title">Assisted job</span><span className="mf-badge">Practice mode</span></div>
      <div className="mf-cols mf-cols-job">
        <ol className="mf-stages">
          {STAGE_ROWS.map((s) => (
            <li key={s.n} className={s.tone === "neutral" && s.word === "Working" ? "mf-now" : undefined}>
              <span className="mf-n">{s.n}</span>
              <span className="mf-st">{s.title}</span>
              <State tone={s.tone} word={s.word} icon={s.icon} />
            </li>
          ))}
        </ol>
        <div className="mf-card mf-guards">
          <span className="mf-dim">Guards</span>
          <ul>
            {GUARDS.map((g) => (
              <li key={g.label}>
                <span className={`mf-tile mf-${g.tone}`}><Icon name={g.icon} size={12} /></span>
                <span><span className="mf-dim">{g.label}</span><span className="mf-val">{g.value}</span></span>
              </li>
            ))}
          </ul>
          <span className="mf-stop"><Icon name="stop" size={11} />Stop</span>
        </div>
      </div>
    </div>
  );
}

function Overview() {
  return (
    <div className="mf">
      <div className="mf-head"><span className="mf-title">Whole-car scan</span><span className="mf-badge">Demo values</span></div>
      <ul className="mf-mods">
        {MODULES.map((m) => (
          <li key={m.name}>
            <span className="mf-mname">{m.name}</span>
            <span className="mf-dim">{m.what}</span>
            <State tone={m.tone} word={m.word} icon={m.tone === "ok" ? "checkCircle" : "alert"} />
          </li>
        ))}
      </ul>
      <div className="mf-cols mf-cols-ov">
        <div className="mf-card">
          <span className="mf-dim">Faults</span>
          <ul className="mf-faults">
            {FAULTS.map((f) => (
              <li key={f.code}><span className="mf-code">{f.code}</span><span>{f.text}</span><State tone={f.tone} word={f.word} icon="alert" /></li>
            ))}
          </ul>
        </div>
        <div className="mf-card">
          <span className="mf-dim">History</span>
          <ol className="mf-time">
            {HISTORY.map((h) => (
              <li key={h.when}><span className="mf-dot" /><span className="mf-dim">{h.when}</span><span>{h.what}</span><span className="mf-num">{h.km}</span></li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

const FRAMES: Record<ShowcaseId, () => React.JSX.Element> = { logging: Logging, coding: Coding, overview: Overview };
const RAIL: Record<ShowcaseId, string> = { logging: "gauge", coding: "wrench", overview: "car" };

/**
 * The home page's showcase: three entries on the left, a small framed window on the right that fades between three screens.
 * It moves on by itself every few seconds, pauses while the pointer or the keyboard is inside, and stops for good once someone picks an entry.
 * With reduced motion it stays on the first screen until someone picks another.
 * The children are the headline block. They sit above the entries on the left, and the window is on the right (below the entries on a phone).
 */
export function Showcase({ children }: { children: ReactNode }) {
  const uid = useId();
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [picked, setPicked] = useState(false);
  const [reduced, setReduced] = useState(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const n = SHOWCASE.length;

  useEffect(() => setReduced(reducedNow()), []);
  useEffect(() => {
    if (!shouldAdvance({ picked, paused, reduced })) return;
    const t = setTimeout(() => setActive((a) => nextFrame(a, n)), ADVANCE_MS);
    return () => clearTimeout(t);
  }, [active, picked, paused, reduced, n]);

  const pick = (i: number, focus = false) => {
    setPicked(true);
    setActive(i);
    if (focus) tabs.current[i]?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const to = tabForKey(e.key, active, n);
    if (to === undefined) return;
    e.preventDefault();
    pick(to, true);
  };
  const hold = { onMouseEnter: () => setPaused(true), onMouseLeave: () => setPaused(false), onFocus: () => setPaused(true), onBlur: () => setPaused(false) };

  return (
    <div className="sc">
      <div className="sc-left">
        {children}
        <div className="sc-tabs" role="tablist" aria-label="Screens" aria-orientation="vertical" {...hold}>
          {SHOWCASE.map((t, i) => (
            <button
              key={t.id}
              ref={(el) => { tabs.current[i] = el; }}
              id={`${uid}-tab-${t.id}`}
              type="button"
              role="tab"
              className="sc-tab"
              aria-selected={i === active}
              aria-controls={`${uid}-panel-${t.id}`}
              aria-labelledby={`${uid}-name-${t.id}`}
              aria-describedby={`${uid}-say-${t.id}`}
              tabIndex={i === active ? 0 : -1}
              onClick={() => pick(i)}
              onKeyDown={onKey}
            >
              <span className="sc-name" id={`${uid}-name-${t.id}`}>{t.title}</span>
              <span className="sc-say" id={`${uid}-say-${t.id}`}>{t.say}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="mw" {...hold}>
        <div className="mw-bar" aria-hidden="true">
          <span className="mw-mark"><Icon name="obd" size={11} /></span>
          <span className="mw-name">OpenDiag</span>
        </div>
        <div className="mw-main">
          <div className="mw-rail" aria-hidden="true">
            {SHOWCASE.map((t, i) => <span key={t.id} className={`mw-icon${i === active ? " on" : ""}`}><Icon name={RAIL[t.id]} size={13} /></span>)}
          </div>
          <div className="mw-stage">
            {SHOWCASE.map((t, i) => {
              const Frame = FRAMES[t.id];
              const on = i === active;
              return (
                <div key={t.id} id={`${uid}-panel-${t.id}`} role="tabpanel" aria-labelledby={`${uid}-name-${t.id}`} className={`mw-panel${on ? " on" : ""}`} aria-hidden={on ? undefined : true} inert={!on}>
                  <div role="img" aria-label={t.alt}><div aria-hidden="true"><Frame /></div></div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
