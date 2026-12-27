import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Button, Icon } from "@opendiag/ui";
import {
  FAULTS, HISTORY, LIMIT_TEXT, MODULES, PROFILES, RESULTS, SEQUENCE_MS, SHOWCASE, STEP_MS, TRACE,
  codingAt, loggingAt, overviewAt, stepShowcase, tabForKey, tracePassed, type ShowcaseId, type Tone,
} from "../lib/showcase.ts";
import { shouldRunLoop } from "../lib/motion.ts";
import { useInView, useVisible } from "../lib/hooks.ts";

const reducedNow = (): boolean =>
  typeof document !== "undefined" &&
  (document.documentElement.getAttribute("data-motion") === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches);

/** A word and an icon in the tone's colour. The colour is never the only signal. */
function State({ tone, word, icon }: { tone: Tone; word: string; icon: string }) {
  return <span className={`mf-state mf-${tone}`}><Icon name={icon} size={12} />{word}</span>;
}

/** Keeps its place while hidden, then fades in. */
const shown = (on: boolean): string => `mf-fill${on ? " in" : ""}`;

/** A form field whose value is typed in. The box keeps its size while empty. */
function Field({ label, value, full }: { label: string; value: string; full?: string }) {
  const typing = full !== undefined && value !== "" && value !== full;
  return <span className={`mf-field${typing ? " typing" : ""}`}><span className="mf-dim">{label}</span><span className="mf-val">{value || "\u00a0"}</span></span>;
}

function Logging({ ms }: { ms: number }) {
  const s = loggingAt(ms);
  const lowest = Math.min(...TRACE);
  const pass = tracePassed();
  const rows = [{ test: "Battery stays above 12.0 V", tone: (pass ? "ok" : "alert") as Tone, word: pass ? "Passed" : "Failed", note: `Lowest ${lowest.toFixed(1)} V` }, ...RESULTS];
  return (
    <div className="mf">
      <div className="mf-head"><span className="mf-title">Profiles and tests</span><span className="mf-badge">{s.recording ? "Recording" : "Demo values"}</span></div>
      <div className="mf-cols mf-cols-log">
        <div className="mf-card">
          <span className="mf-dim">Log profile</span>
          <ul className="mf-profiles">
            {PROFILES.map((p, i) => (
              <li key={p.name} className={i === 0 && s.picked ? "mf-pick" : undefined}>
                <span className="mf-tile mf-neutral"><Icon name={i === 0 && s.picked ? "checkCircle" : p.icon} size={12} /></span>
                <span><span className="mf-val">{p.name}</span><span className="mf-dim">{p.what}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <div className="mf-card">
          <Field label="Limit to test" value={s.limit} full={LIMIT_TEXT} />
          <div className="mf-live">
            <Field label="Volts" value={s.volts} />
            <Field label="rpm" value={s.rpm} />
            <Field label="Water °C" value={s.coolant} />
          </div>
          <ul className="mf-results">
            {rows.map((r, i) => (
              <li key={r.test} className={shown(i < s.results)}>
                <span>{r.test}</span>
                <State tone={r.tone} word={r.word} icon={r.tone === "ok" ? "checkCircle" : "alert"} />
                <span className="mf-dim">{r.note}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="mf-row mf-save"><span className="mf-dim">{s.recorded} samples recorded</span><span className="mf-num">{s.saved || "\u00a0"}</span></div>
    </div>
  );
}

function Coding({ ms }: { ms: number }) {
  const s = codingAt(ms);
  return (
    <div className="mf">
      <div className="mf-head"><span className="mf-title">Assisted job</span><span className="mf-badge">Practice mode</span></div>
      <div className="mf-live">
        <Field label="Module" value={s.module} full="Body module" />
        <Field label="Setting" value={s.change} full="Daytime lights" />
        <Field label="Change" value={s.value} />
      </div>
      <div className="mf-cols mf-cols-job">
        <ol className="mf-stages">
          {s.rows.map((r) => (
            <li key={r.n} className={r.word === "Working" ? "mf-now" : undefined}>
              <span className="mf-n">{r.n}</span>
              <span className="mf-st">{r.title}</span>
              <State tone={r.tone} word={r.word} icon={r.icon} />
            </li>
          ))}
        </ol>
        <div className="mf-card mf-guards">
          <span className="mf-dim">Guards</span>
          <ul>
            {s.guards.map((g) => (
              <li key={g.label}>
                <span className={`mf-tile mf-${g.tone}`}><Icon name={g.icon} size={12} /></span>
                <span><span className="mf-dim">{g.label}</span><span className="mf-val">{g.value}</span></span>
              </li>
            ))}
          </ul>
          <span className="mf-stop"><Icon name={s.done ? "checkCircle" : "stop"} size={11} />{s.done ? "Finished" : "Stop"}</span>
        </div>
      </div>
    </div>
  );
}

function Overview({ ms }: { ms: number }) {
  const s = overviewAt(ms);
  return (
    <div className="mf">
      <div className="mf-head"><span className="mf-title">Whole-car scan</span><span className="mf-badge">Demo values</span></div>
      <div className="mf-row"><Field label="Car" value={s.car} full="2017 BMW F30" /><span className="mf-num">{s.answered} of {MODULES.length} answered</span></div>
      <ul className="mf-mods">
        {MODULES.map((m, i) => (
          <li key={m.name} className={i === s.asking ? "mf-now" : undefined}>
            <span className="mf-mname">{m.name}</span>
            <span className="mf-dim">{m.what}</span>
            {i < s.answered
              ? <State tone={m.tone} word={m.word} icon={m.tone === "ok" ? "checkCircle" : "alert"} />
              : <State tone="neutral" word={i === s.asking ? "Asking" : "Waiting"} icon={i === s.asking ? "refresh" : "clock"} />}
          </li>
        ))}
      </ul>
      <div className="mf-cols mf-cols-ov">
        <div className="mf-card">
          <span className="mf-dim">Faults</span>
          <ul className="mf-faults">
            {FAULTS.map((f, i) => (
              <li key={f.code} className={shown(i < s.faults)}><span className="mf-code">{f.code}</span><span>{f.text}</span><State tone={f.tone} word={f.word} icon="alert" /></li>
            ))}
          </ul>
        </div>
        <div className="mf-card">
          <span className="mf-dim">History</span>
          <ol className="mf-time">
            {HISTORY.map((h, i) => (
              <li key={h.when} className={shown(i < s.history)}><span className="mf-dot" /><span className="mf-dim">{h.when}</span><span>{h.what}</span><span className="mf-num">{h.km}</span></li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

const FRAMES: Record<ShowcaseId, (p: { ms: number }) => React.JSX.Element> = { logging: Logging, coding: Coding, overview: Overview };
const RAIL: Record<ShowcaseId, string> = { logging: "gauge", coding: "wrench", overview: "car" };

/**
 * The home page showcase. Two columns of the same height: the description on the left, a small framed window on the right.
 * The window is used in front of you: fields are typed, steps complete and results land (lib/showcase.ts), then both columns
 * cross-fade to the next screen by themselves, and round again. It stops when it is off screen, the tab is hidden or Pause is pressed.
 * Picking a screen starts its sequence over. With reduced motion every screen is shown finished and still, and the tabs still work.
 */
export function Showcase() {
  const uid = useId();
  const [{ active, ms }, setState] = useState({ active: 0, ms: 0 });
  const [held, setHeld] = useState(false);
  const [paused, setPaused] = useState(false);
  // Read once, before the first draw: the page is drawn on the client, and a later read would remove the Pause row after paint and move everything below it.
  const [reduced, setReduced] = useState(reducedNow);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const visible = useVisible();
  const inView = useInView(box, { once: false, rootMargin: "0px", threshold: 0.25 });
  const run = !paused && shouldRunLoop({ reduced, visible, inView });
  const n = SHOWCASE.length;

  useEffect(() => setReduced(reducedNow()), []);
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setState((s) => stepShowcase(s, STEP_MS, held)), STEP_MS);
    return () => clearInterval(t);
  }, [run, held]);

  const pick = (i: number, focus = false) => {
    // While paused nothing can play, so a picked screen is shown finished.
    setState({ active: i, ms: paused ? SEQUENCE_MS[SHOWCASE[i]!.id] : 0 });
    if (focus) tabs.current[i]?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const to = tabForKey(e.key, active, n);
    if (to === undefined) return;
    e.preventDefault();
    pick(to, true);
  };
  const hold = { onFocus: (e: FocusEvent) => setHeld(e.target.matches(":focus-visible")), onBlur: () => setHeld(false) };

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
              {/* How far this screen has got. An SVG width, so no inline style is needed. */}
              {!reduced && i === active && <svg className="sc-bar" aria-hidden="true" focusable="false"><rect width={`${Math.min(100, Math.round((ms / SEQUENCE_MS[t.id]) * 100))}%`} height="100%" /></svg>}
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
            <Button variant="tertiary" size="xs" icon={paused ? "play" : "pause"} onClick={() => setPaused((p) => !p)}>{paused ? "Play" : "Pause"}</Button>
          </div>
        )}
      </div>
      <div ref={box} className="mw">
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
                  <div role="img" aria-label={t.alt}><div aria-hidden="true"><Frame ms={on && !reduced ? ms : SEQUENCE_MS[t.id]} /></div></div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
