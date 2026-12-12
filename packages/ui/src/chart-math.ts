// Pure maths for the charts: ticks, extents, paths, windows. No React, no DOM.
// Time series points are [seconds, value]. Seconds are relative to the recording start.

export type Pt = readonly [number, number];

/** Round tick values covering [min, max]. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? mag * 10;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** [min, max] of all values, padded by a fraction. A flat line gets a band of +-1. */
export function extent(values: readonly number[], pad = 0.06): [number, number] {
  const v = values.filter((x) => Number.isFinite(x));
  if (!v.length) return [0, 1];
  let lo = Math.min(...v), hi = Math.max(...v);
  if (lo === hi) return [lo - 1, hi + 1];
  const p = (hi - lo) * pad;
  lo -= p; hi += p;
  return [lo, hi];
}

/** Linear scale from a domain to a range. */
export function scale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0 || 1;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

/** SVG path for a polyline. Gaps (NaN values) start a new segment. */
export function linePath(points: readonly Pt[], x: (t: number) => number, y: (v: number) => number): string {
  let d = "";
  let pen = false;
  for (const [t, v] of points) {
    if (!Number.isFinite(v)) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${x(t).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** The live-data windows. Seconds, or Infinity for everything recorded. */
export const RANGES = [["30s", 30], ["1m", 60], ["5m", 300], ["All", Infinity]] as const;
export type RangeKey = (typeof RANGES)[number][0];

export function rangeSeconds(key: RangeKey): number {
  return RANGES.find((r) => r[0] === key)?.[1] ?? Infinity;
}

/** Keep the points that fall in the last `seconds` before the newest point. */
export function sliceWindow(points: readonly Pt[], seconds: number): Pt[] {
  if (!points.length || !Number.isFinite(seconds)) return [...points];
  const last = points[points.length - 1]![0];
  return points.filter((p) => p[0] >= last - seconds);
}

/** Index of the point nearest to time t. Points are sorted by time. -1 for none. */
export function nearestIndex(points: readonly Pt[], t: number): number {
  if (!points.length) return -1;
  let lo = 0, hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]![0] < t) lo = mid + 1; else hi = mid;
  }
  if (lo > 0 && Math.abs(points[lo - 1]![0] - t) <= Math.abs(points[lo]![0] - t)) return lo - 1;
  return lo;
}

/** Reduce to at most `max` points by keeping the min and max of each bucket, so spikes survive. */
export function downsample(points: readonly Pt[], max: number): Pt[] {
  if (points.length <= max || max < 4) return [...points];
  const buckets = Math.floor(max / 2);
  const size = points.length / buckets;
  const out: Pt[] = [];
  for (let b = 0; b < buckets; b++) {
    const seg = points.slice(Math.floor(b * size), Math.floor((b + 1) * size));
    if (!seg.length) continue;
    let lo = seg[0]!, hi = seg[0]!;
    for (const p of seg) { if (p[1] < lo[1]) lo = p; if (p[1] > hi[1]) hi = p; }
    out.push(...(lo[0] <= hi[0] ? [lo, hi] : [hi, lo]));
  }
  return out;
}
