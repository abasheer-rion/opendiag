import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@opendiag/ui";
import { shouldRunLoop } from "../lib/motion.ts";
import { useInView, useReducedMotion, useVisible } from "../lib/hooks.ts";
import {
  DASH_ALT, DASH_H, DASH_START, DASH_W, FAULT_SUMMARY, LIMIT_V, PPS, TILES, TRACES, clockText, createDashClock, dashAt, formatTile, lowestVolts,
  testPassed, tracePathAt, type Frame,
} from "../lib/dash.ts";

const TRACE_CLASS = { rpm: "hd-t1", volts: "hd-t2" } as const;

/**
 * The picture in the hero: a drawn OpenDiag dashboard in practice mode, with values that change once a second and a trace that slides left.
 * Everything is HTML and SVG, and every number is made up (lib/dash.ts). It stops when it is off screen or the tab is hidden,
 * and under reduced motion it stays as a still picture. The box has a fixed shape, so nothing around it moves.
 */
export function HeroDash() {
  const box = useRef<HTMLDivElement>(null);
  const slide = useRef<SVGGElement>(null);
  const shown = useRef(DASH_START);
  const reduced = useReducedMotion();
  const visible = useVisible();
  const inView = useInView(box, { once: false, rootMargin: "80px", threshold: 0 });
  const run = shouldRunLoop({ reduced, visible, inView });
  const [tick, setTick] = useState(DASH_START);
  const clock = useRef<ReturnType<typeof createDashClock> | null>(null);

  useEffect(() => {
    clock.current ??= createDashClock((f: Frame) => {
      setTick(f.tick);
      slide.current?.setAttribute("transform", `translate(${(-((f.tick - shown.current) + f.frac) * PPS).toFixed(2)} 0)`);
    });
    if (!run) return;
    const c = clock.current;
    c.start();
    return () => c.stop();
  }, [run]);

  // The new path and the new position have to land in the same frame, so the position is measured from the tick that is drawn.
  useLayoutEffect(() => {
    shown.current = tick;
    slide.current?.setAttribute("transform", "translate(0 0)");
  }, [tick]);

  const now = dashAt(tick);
  const low = lowestVolts(tick);
  const pass = testPassed(tick);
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
                <span className="hd-rec"><Icon name="record" size={10} />Recording <span className="hd-clock">{clockText(tick)}</span></span>
              </div>
              <ul className="hd-tiles">
                {TILES.map((t) => {
                  const v = now[t.key];
                  return (
                    <li key={t.key} className="hd-tile">
                      <span className="hd-dim">{t.label}<span className={`hd-dot hd-${t.tone(v)}`} /></span>
                      <span className="hd-num">{formatTile(t, v)}<small>{t.unit}</small></span>
                    </li>
                  );
                })}
              </ul>
              <div className="hd-card hd-chart">
                <div className="hd-row">
                  <span className="hd-dim">Data log, last minute</span>
                  <span className="hd-legend">
                    {TRACES.map((t) => <span key={t.key}><i className={`hd-key ${TRACE_CLASS[t.key]}`} />{t.label}</span>)}
                  </span>
                </div>
                <svg className="hd-svg" viewBox={`0 0 ${DASH_W} ${DASH_H}`} preserveAspectRatio="none" focusable="false">
                  {[0.25, 0.5, 0.75].map((f) => <path key={f} className="hd-grid" d={`M0 ${DASH_H * f}H${DASH_W}`} />)}
                  <g ref={slide} transform="translate(0 0)">
                    {TRACES.map((t) => <path key={t.key} className={`hd-trace ${TRACE_CLASS[t.key]}`} d={tracePathAt(t, tick)} />)}
                  </g>
                </svg>
              </div>
              <div className="hd-foot">
                <div className={`hd-result hd-${pass ? "ok" : "alert"}`}>
                  <Icon name={pass ? "checkCircle" : "alert"} size={13} />
                  <span>Battery stays above {LIMIT_V.toFixed(1)} V</span>
                  <strong>{pass ? "Passed" : "Failed"}</strong>
                  <span className="hd-dim">Lowest {low.toFixed(1)} V</span>
                </div>
                <div className="hd-card hd-faults">
                  <span className="hd-dim">Faults</span>
                  {FAULT_SUMMARY.map((f) => (
                    <span key={f.module} className={`hd-fault hd-${f.tone}`}><Icon name="alert" size={11} />{f.module} {f.count}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="hd-cap">Product demo · sample data</figcaption>
    </figure>
  );
}
