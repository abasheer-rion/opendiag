import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "@opendiag/ui";
import { shouldRunLoop } from "../lib/motion.ts";
import { useInView, useReducedMotion, useVisible } from "../lib/hooks.ts";
import {
  CLEAR_STEPS, CYCLE_MS, DASH_ALT, DASH_H, DASH_W, STILL_MS, TILES, TRACES, clockText, createDashClock, formatTile, marksAt, storyAt, tracePathAt,
} from "../lib/dash.ts";

const TRACE_CLASS = { rpm: "hd-t1", volts: "hd-t2", cabin: "hd-t3" } as const;

/**
 * The picture in the hero: a drawn OpenDiag dashboard in practice mode that plays a short story and starts over (lib/dash.ts).
 * Everything is HTML and SVG, and every number is made up. It starts from the beginning on every page load, stops when it is
 * off screen, the tab is hidden or Pause is pressed, and under reduced motion it is the finished picture, still.
 */
export function HeroDash() {
  const box = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const visible = useVisible();
  const inView = useInView(box, { once: false, rootMargin: "0px", threshold: 0.2 });
  const [paused, setPaused] = useState(false);
  const run = !paused && shouldRunLoop({ reduced, visible, inView });
  const [elapsed, setElapsed] = useState(0);
  const clock = useRef<ReturnType<typeof createDashClock> | null>(null);

  useEffect(() => {
    clock.current ??= createDashClock(setElapsed);
    if (!run) return;
    const c = clock.current;
    c.start();
    return () => c.stop();
  }, [run]);

  const ms = reduced ? STILL_MS : elapsed % CYCLE_MS;
  const s = storyAt(ms);
  return (
    <figure className="hd-fig">
      <div ref={box} className="hd" role="img" aria-label={DASH_ALT}>
        <div className="hd-in" aria-hidden="true">
          <div className="hd-bar">
            <span className="hd-mark"><Icon name="obd" size={11} /></span>
            <span className="hd-name">OpenDiag</span>
            <span className="hd-sample">Sample data, practice mode</span>
          </div>
          <div className="hd-main">
            <div className="hd-rail">
              {["gauge", "wrench", "car", "list"].map((n, i) => <span key={n} className={`hd-icon${i === 0 ? " on" : ""}`}><Icon name={n} size={13} /></span>)}
            </div>
            <div className="hd-body">
              <div className="hd-head">
                <span className="hd-car">2017 BMW F30</span>
                <span className="hd-badge">Practice mode</span>
                <span className="hd-rec"><Icon name="record" size={10} />Recording <span className="hd-clock">{clockText(s.seconds)}</span></span>
              </div>
              <ul className="hd-tiles">
                {TILES.map((t) => {
                  const v = s.values[t.key];
                  const tone = t.tone(v);
                  return (
                    <li key={t.key} className={`hd-tile${tone === "alert" ? " hd-bad" : ""}`}>
                      <span className="hd-dim">{t.label}<span className={`hd-dot hd-${tone}`} /></span>
                      <span className="hd-num">{formatTile(t, v)}<small>{t.unit}</small></span>
                    </li>
                  );
                })}
              </ul>
              <div className="hd-card hd-chart">
                <div className="hd-row">
                  <span className="hd-dim">Data log <span className="hd-clock">{s.readings}</span> readings</span>
                  <span className="hd-legend">
                    {TRACES.map((t) => <span key={t.key}><i className={`hd-key ${TRACE_CLASS[t.key]}`} />{t.label}</span>)}
                  </span>
                </div>
                <svg className="hd-svg" viewBox={`0 0 ${DASH_W} ${DASH_H}`} preserveAspectRatio="none" focusable="false">
                  {[0.25, 0.5, 0.75].map((f) => <path key={f} className="hd-grid" d={`M0 ${DASH_H * f}H${DASH_W}`} />)}
                  {marksAt(ms).map((m) => <path key={m.key} className={`hd-mk hd-mk-${m.key}`} d={`M${m.x} 0V${DASH_H}`} />)}
                  {TRACES.map((t) => <path key={t.key} className={`hd-trace ${TRACE_CLASS[t.key]}`} d={tracePathAt(t, ms)} />)}
                </svg>
              </div>
              <div className="hd-foot">
                <div key={s.phase} className={`hd-result hd-${s.tone}`}>
                  <Icon name={s.icon} size={13} />
                  <span className="hd-say"><strong>{s.title}</strong><span className="hd-dim">{s.note}</span></span>
                  {s.phase === "clearing" && (
                    <span className="hd-steps">{CLEAR_STEPS.map((step, i) => <span key={step} className={i < s.clearStep ? "on" : undefined}>{step}</span>)}</span>
                  )}
                </div>
                <div className={`hd-card hd-faults${s.stored ? " hd-bad" : ""}`}>
                  <span className="hd-dim">Faults</span>
                  {s.stored
                    ? <span className="hd-fault hd-alert"><Icon name="alert" size={11} />Climate 1 fault</span>
                    : <span className="hd-fault hd-ok"><Icon name="checkCircle" size={11} />None stored</span>}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="hd-cap">
        <span>Product demo · sample data</span>
        {!reduced && <Button variant="tertiary" size="xs" icon={paused ? "play" : "pause"} aria-pressed={paused} onClick={() => setPaused((p) => !p)}>{paused ? "Play" : "Pause"}</Button>}
      </figcaption>
    </figure>
  );
}
