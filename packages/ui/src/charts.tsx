// Small hand-rolled SVG charts for live data (RPM, temperature, voltage). One y-axis per chart,
// thin marks, a recessive grid, a hover readout on every chart, and a legend when there are two or more series.
// Colours come from the series classes (ser-1 to ser-8), never from inline styles.
import { useEffect, useMemo, useRef, useState } from "react";
import { extent, linePath, nearestIndex, niceTicks, rangeSeconds, scale, sliceWindow, type Pt, type RangeKey } from "./chart-math";
import { formatClock } from "./format";
import { Vx } from "./vars";

export { RANGES, sliceWindow, rangeSeconds } from "./chart-math";
export type { Pt, RangeKey } from "./chart-math";

/** Series are coloured by position, in order, always. Eight colours, then they repeat. */
export function seriesClass(index: number): string {
  return `ser-${(((index % 8) + 8) % 8) + 1}`;
}

export interface Series { name: string; points: readonly Pt[] }

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => { if (entry) setWidth(Math.max(240, entry.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export function Legend({ items }: { items: readonly { name: string; index: number }[] }) {
  if (items.length < 2) return null;
  return (
    <ul className="ui-legend">
      {items.map((i) => <li key={i.name}><span className={`ui-swatch ${seriesClass(i.index)}`} />{i.name}</li>)}
    </ul>
  );
}

/** A line chart over time. Points are [seconds, value]. `range` keeps the last N seconds. */
export function LineChart({ series, height = 240, format, formatX = formatClock, label, range = "All", yMin, yMax }: {
  series: readonly Series[]; height?: number; format: (v: number) => string; formatX?: (t: number) => string; label: string; range?: RangeKey; yMin?: number; yMax?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { top: 12, right: 16, bottom: 24, left: 52 };
  const w = width - pad.left - pad.right;
  const h = height - pad.top - pad.bottom;
  const win = rangeSeconds(range);
  const shown = useMemo(() => series.map((s) => ({ name: s.name, points: sliceWindow(s.points, win) })), [series, win]);
  const all = shown.flatMap((s) => s.points);
  if (!all.length) return <p className="ui-empty-inline">No readings yet.</p>;

  const [lo0, hi0] = extent(all.map((p) => p[1]));
  const lo = yMin ?? lo0, hi = yMax ?? hi0;
  const t0 = Math.min(...all.map((p) => p[0])), t1 = Math.max(...all.map((p) => p[0]));
  const x = scale(t0, t1 === t0 ? t0 + 1 : t1, pad.left, pad.left + w);
  const y = scale(lo, hi, pad.top + h, pad.top);
  const yTicks = niceTicks(lo, hi, 4);
  const xTicks = niceTicks(t0, t1 === t0 ? t0 + 1 : t1, Math.max(2, Math.floor(w / 110)));
  const lead = shown[0]?.points ?? [];
  const hi_i = hover == null ? -1 : Math.min(hover, lead.length - 1);
  const hoverT = hi_i >= 0 ? lead[hi_i]![0] : null;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const t = t0 + ((px - pad.left) / (w || 1)) * (t1 - t0);
    setHover(nearestIndex(lead, t));
  };

  return (
    <div className="ui-chart" ref={ref}>
      <Legend items={shown.map((s, i) => ({ name: s.name, index: i }))} />
      <svg width={width} height={height} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {yTicks.map((v) => (
          <g key={v}>
            <line className="ui-grid-line" x1={pad.left} x2={pad.left + w} y1={y(v)} y2={y(v)} />
            <text className="ui-axis-text" x={pad.left - 8} y={y(v) + 4} textAnchor="end">{format(v)}</text>
          </g>
        ))}
        {xTicks.map((t) => <text key={t} className="ui-axis-text" x={x(t)} y={height - 6} textAnchor="middle">{formatX(t)}</text>)}
        {shown.map((s, i) => <path key={s.name} className={`ui-line ${seriesClass(i)}`} d={linePath(s.points, x, y)} />)}
        {hoverT != null && (
          <g>
            <line className="ui-cross" x1={x(hoverT)} x2={x(hoverT)} y1={pad.top} y2={pad.top + h} />
            {shown.map((s, i) => {
              const j = nearestIndex(s.points, hoverT);
              const p = s.points[j];
              return p ? <circle key={s.name} className={`ui-dot ${seriesClass(i)}`} cx={x(p[0])} cy={y(p[1])} r={3.5} /> : null;
            })}
          </g>
        )}
      </svg>
      {hoverT != null && (
        <Vx className="ui-chart-tip" vars={{ "--ui-x": `${Math.min(Math.max(x(hoverT), 80), width - 80)}px` }}>
          <div className="ui-chart-tip-t">{formatX(hoverT)}</div>
          {shown.map((s, i) => {
            const p = s.points[nearestIndex(s.points, hoverT)];
            return p ? <div key={s.name}><span className={`ui-swatch ${seriesClass(i)}`} />{s.name} <b>{format(p[1])}</b></div> : null;
          })}
        </Vx>
      )}
    </div>
  );
}

export interface Bar { label: string; value: number }

/** Horizontal-axis bars, one series colour. */
export function BarChart({ bars, height = 200, format, label, index = 0 }: { bars: readonly Bar[]; height?: number; format: (v: number) => string; label: string; index?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const pad = { top: 12, right: 12, bottom: 28, left: 48 };
  const w = width - pad.left - pad.right, h = height - pad.top - pad.bottom;
  if (!bars.length) return <p className="ui-empty-inline">No data.</p>;
  const hi = Math.max(0, ...bars.map((b) => b.value));
  const y = scale(0, hi || 1, pad.top + h, pad.top);
  const step = w / bars.length;
  const bw = Math.max(4, Math.min(48, step * 0.6));
  return (
    <div className="ui-chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={label}>
        {niceTicks(0, hi || 1, 4).map((v) => (
          <g key={v}>
            <line className="ui-grid-line" x1={pad.left} x2={pad.left + w} y1={y(v)} y2={y(v)} />
            <text className="ui-axis-text" x={pad.left - 8} y={y(v) + 4} textAnchor="end">{format(v)}</text>
          </g>
        ))}
        {bars.map((b, i) => (
          <g key={b.label}>
            <rect className={`ui-bar ${seriesClass(index)}`} x={pad.left + step * i + (step - bw) / 2} y={y(b.value)} width={bw} height={Math.max(0, y(0) - y(b.value))} rx={3}><title>{`${b.label}: ${format(b.value)}`}</title></rect>
            <text className="ui-axis-text" x={pad.left + step * i + step / 2} y={height - 8} textAnchor="middle">{b.label}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

/** A tiny trend line for a Stat. Accepts plain values or [t, v] points. Decorative: pair it with the number. */
export function Sparkline({ values, width = 84, height = 28, index = 0 }: { values: readonly (number | Pt)[]; width?: number; height?: number; index?: number }) {
  const pts: Pt[] = values.map((v, i) => (typeof v === "number" ? ([i, v] as const) : v));
  if (pts.length < 2) return <span className="ui-spark-empty" aria-hidden />;
  const [lo, hi] = extent(pts.map((p) => p[1]), 0.1);
  const x = scale(pts[0]![0], pts[pts.length - 1]![0], 2, width - 2);
  const y = scale(lo, hi, height - 2, 2);
  return (
    <svg className="ui-spark" width={width} height={height} aria-hidden>
      <path className={`ui-line ${seriesClass(index)}`} d={linePath(pts, x, y)} />
    </svg>
  );
}
