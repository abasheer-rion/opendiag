import { useMemo, useRef } from "react";
import { useFrameLoop } from "../../lib/hooks.ts";
import { GAUGES, formatValue, makeSim, needleAngle, sparkPoints, trace } from "../../lib/sim.ts";

const SEED = 30;
const START_S = 20;
const POINTS = 40;
const STEP_S = 0.25;
const W = 120;
const H = 28;

/** Three drawn gauges driven by a seeded simulation. The loop stops off screen, in a hidden tab, and under reduced motion. */
export function LivePane({ active }: { active: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const needles = useRef<(HTMLElement | null)[]>([]);
  const values = useRef<(HTMLElement | null)[]>([]);
  const lines = useRef<(SVGPolylineElement | null)[]>([]);
  const sim = useMemo(() => makeSim(SEED), []);
  const first = useMemo(() => sim(START_S), [sim]);
  const lastSpark = useRef(0);

  const running = useFrameLoop(
    root,
    (_dt, total) => {
      const t = START_S + total / 1000;
      const r = sim(t);
      const sparkNow = total - lastSpark.current > 120;
      if (sparkNow) lastSpark.current = total;
      GAUGES.forEach((g, i) => {
        needles.current[i]?.style.setProperty("transform", `rotate(${needleAngle(g, r[g.key]).toFixed(2)}deg)`);
        if (sparkNow) {
          const v = values.current[i];
          if (v) v.textContent = formatValue(g, r[g.key]);
          lines.current[i]?.setAttribute("points", sparkPoints(g, trace(sim, g.key, t, POINTS, STEP_S), W, H));
        }
      });
    },
    active,
  );

  return (
    <div className="dp-in" ref={root}>
      <p className="dp-head">
        <span className="live-dot" data-on={running} aria-hidden="true" />
        {running ? "Live, simulated values" : "Simulated values, paused"}
      </p>
      <ul className="gauges">
        {GAUGES.map((g, i) => (
          <li key={g.key} className="gauge">
            <div className="dial" aria-hidden="true">
              <i className="needle" ref={(el) => void (needles.current[i] = el)} style={{ transform: `rotate(${needleAngle(g, first[g.key]).toFixed(2)}deg)` }} />
            </div>
            <div className="gread">
              <span className="glabel">{g.label}</span>
              <span className="gval">
                <b ref={(el) => void (values.current[i] = el)}>{formatValue(g, first[g.key])}</b> {g.unit}
              </span>
            </div>
            <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
              <polyline ref={(el) => void (lines.current[i] = el)} points={sparkPoints(g, trace(sim, g.key, START_S, POINTS, STEP_S), W, H)} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </svg>
          </li>
        ))}
      </ul>
    </div>
  );
}
