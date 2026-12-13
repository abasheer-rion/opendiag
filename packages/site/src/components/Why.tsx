import { Block } from "./Block.tsx";

// One heartbeat-like stretch of line, repeated. Both halves match, so the loop has no seam.
const beat = (x: number) => `L${x + 70} 36 L${x + 85} 14 L${x + 105} 60 L${x + 120} 28 L${x + 132} 36 L${x + 200} 36`;
const TRACE = `M0 36 ${Array.from({ length: 12 }, (_, i) => beat(i * 200)).join(" ")}`;

export function Signal() {
  return (
    <div className="signal" aria-hidden="true">
      <svg viewBox="0 0 2400 72" preserveAspectRatio="none">
        <path d={TRACE} />
      </svg>
    </div>
  );
}

const WHY = [
  "A warning light tells you almost nothing.",
  "The tools that say more are often closed, paid, or made for one brand.",
  "We think you should be able to look for yourself, free, and see how the tool works.",
];

export function Why() {
  return (
    <Block id="why" title="Why">
      <ul className="why">
        {WHY.map((line) => (
          <li key={line} className="rv">{line}</li>
        ))}
      </ul>
    </Block>
  );
}
