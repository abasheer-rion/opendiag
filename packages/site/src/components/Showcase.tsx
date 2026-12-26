import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Button, Icon } from "@opendiag/ui";
import {
  ADVANCE_MS, FAULTS, GUARDS, HISTORY, MODULES, PROFILES, RESULTS, SHOWCASE, STAGE_ROWS, TRACE,
  advanceDelay, nextFrame, shouldAdvance, tabForKey, tracePassed, type ShowcaseId, type Tone,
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
      <div className="mf-head"><span className="mf-title">Profiles and tests</span><span className="mf-badge">Demo values</span></div>
      <div className="mf-cols mf-cols-log">
        <div className="mf-card">
          <span className="mf-dim">Log profile</span>
          <ul className="mf-profiles">
            {PROFILES.map((p, i) => (
              <li key={p.name} className={i === 0 ? "mf-pick" : undefined}>
                <span className="mf-tile mf-neutral"><Icon name={p.icon} size={12} /></span>
                <span><span className="mf-val">{p.name}</span><span className="mf-dim">{p.what}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <div className="mf-card">
          <span className="mf-dim">Results of the last run</span>
          <ul className="mf-results">
            <li>
              <span>Battery stays above 12.0 V</span>
              <State tone={pass ? "ok" : "alert"} word={pass ? "Passed" : "Failed"} icon={pass ? "checkCircle" : "alert"} />
              <span className="mf-dim">Lowest {lowest.toFixed(1)} V</span>
            </li>
            {RESULTS.map((r) => (
              <li key={r.test}>
                <span>{r.test}</span>
                <State tone={r.tone} word={r.word} icon={r.tone === "ok" ? "checkCircle" : r.tone === "neutral" ? "clock" : "alert"} />
                <span className="mf-dim">{r.note}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="mf-row mf-save"><span className="mf-dim">Saved with the log, so the test can be repeated</span><span className="mf-num">idle-check.json</span></div>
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

const ADVANCE_S = ADVANCE_MS / 1000;
const FRAMES: Record<ShowcaseId, () => React.JSX.Element> = { logging: Logging, coding: Coding, overview: Overview };
const RAIL: Record<ShowcaseId, string> = { logging: "gauge", coding: "wrench", overview: "car" };

/**
 * The home page showcase. Two columns of the same height: the description on the left, a small framed window on the right.
 * Both change together by themselves, every few seconds, and cross-fade over each other (opacity and a small rise only), so there is never an empty frame.
 * It holds while the pointer or the keyboard is inside and after Pause. Picking a screen by hand jumps there and the loop starts again a few seconds later.
 * With reduced motion it stays on the first screen, and the tabs still work.
 */
export function Showcase() {
  const uid = useId();
  const [active, setActive] = useState(0);
  const [held, setHeld] = useState(false);
  const [paused, setPaused] = useState(false);
  const [justPicked, setJustPicked] = useState(false);
  // Read once, before the first draw: the page is drawn on the client, and a later read would remove the Pause row after paint and move everything below it.
  const [reduced, setReduced] = useState(reducedNow);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const n = SHOWCASE.length;

  useEffect(() => setReduced(reducedNow()), []);
  useEffect(() => {
    if (!shouldAdvance({ held, paused, reduced })) return;
    const t = setTimeout(() => { setJustPicked(false); setActive((a) => nextFrame(a, n)); }, advanceDelay(justPicked));
    return () => clearTimeout(t);
  }, [active, held, paused, reduced, justPicked, n]);

  const pick = (i: number, focus = false) => {
    setJustPicked(true);
    setActive(i);
    if (focus) tabs.current[i]?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const to = tabForKey(e.key, active, n);
    if (to === undefined) return;
    e.preventDefault();
    pick(to, true);
  };
  const hold = { onMouseEnter: () => setHeld(true), onMouseLeave: () => setHeld(false), onFocus: () => setHeld(true), onBlur: () => setHeld(false) };

  return (
    <div className="sc" {...hold}>
      <div className="sc-left">
        <div className="sc-tabs" role="tablist" aria-label="Screens">
          {SHOWCASE.map((t, i) => (
            <button
              key={t.id}
              ref={(el) => { tabs.current[i] = el; }}
              id={`${uid}-tab-${t.id}`}
              type="button"
              role="tab"
              className="sc-tab"
              aria-selected={i === active}
              aria-controls={`${uid}-say-${t.id}`}
              tabIndex={i === active ? 0 : -1}
              onClick={() => pick(i)}
              onKeyDown={onKey}
            >
              <span className="sc-n" aria-hidden="true">{i + 1}</span>{t.title}
            </button>
          ))}
        </div>
        <div className="sc-says" aria-live="off">
          {SHOWCASE.map((t, i) => {
            const on = i === active;
            return (
              <div key={t.id} id={`${uid}-say-${t.id}`} role="tabpanel" aria-labelledby={`${uid}-tab-${t.id}`} className={`sc-say${on ? " on" : ""}`} aria-hidden={on ? undefined : true} inert={on ? undefined : true}>
                <h3>{t.title}</h3>
                <p>{t.say}</p>
                <ul>{t.points.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            );
          })}
        </div>
        {!reduced && (
          <div className="sc-ctl">
            <Button variant="tertiary" size="xs" icon={paused ? "play" : "pause"} aria-pressed={paused} onClick={() => setPaused((p) => !p)}>{paused ? "Play" : "Pause"}</Button>
            <span className="sc-hint">Changes every {ADVANCE_S} seconds.</span>
          </div>
        )}
      </div>
      <div className="mw">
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
                <div key={t.id} className={`mw-panel${on ? " on" : ""}`} aria-hidden={on ? undefined : true} inert={on ? undefined : true}>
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
