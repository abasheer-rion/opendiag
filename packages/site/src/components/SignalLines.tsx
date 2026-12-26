import { SIGNAL_H, SIGNAL_W, signalPaths } from "../lib/signal.ts";

const PATHS = signalPaths();

/** Decoration only: a few thin lines that look like a recorded signal. */
export function SignalLines() {
  return (
    <svg className="home-signal" viewBox={`0 0 ${SIGNAL_W} ${SIGNAL_H}`} preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
      {PATHS.map((d, i) => <path key={i} className={`sg sg-${i % 3}`} d={d} />)}
    </svg>
  );
}
