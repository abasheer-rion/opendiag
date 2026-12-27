// Where a cut-out car photo touches the floor, worked out from its own pixels. Pure.
export type Point = readonly [number, number];

/** The lowest solid pixel of every column. `alpha` is one byte per pixel, row by row. */
export function bottomProfile(alpha: ArrayLike<number>, width: number, height: number, solid = 128): Point[] {
  const out: Point[] = [];
  for (let x = 0; x < width; x++) {
    for (let y = height - 1; y >= 0; y--) {
      if (alpha[y * width + x]! > solid) {
        out.push([x, y + 1]);
        break;
      }
    }
  }
  return out;
}

/** The line a ruler pressed up from below would follow. Points come in left to right, y grows downward. */
export function lowerHull(points: readonly Point[]): Point[] {
  const hull: Point[] = [];
  for (const p of points) {
    while (hull.length > 1) {
      const [ax, ay] = hull[hull.length - 2]!;
      const [bx, by] = hull[hull.length - 1]!;
      if ((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax) < 0) break;
      hull.pop();
    }
    hull.push(p);
  }
  return hull;
}

export interface Ground {
  /** The two tyres the car stands on, left then right. */
  contacts: readonly [Point, Point];
  /** The dark patch under the car. */
  shadow: readonly Point[];
  /** The top of the low round stand. */
  floor: { cx: number; cy: number; rx: number; ry: number };
}

export function ground(points: readonly Point[], width: number, height: number): Ground | undefined {
  const hull = lowerHull(points);
  if (hull.length < 2) return undefined;
  const lowest = Math.max(...hull.map((p) => p[1]));
  const near = (p: Point) => p[1] > lowest - height * 0.25;
  // The longest fairly level stretch of the hull spans the wheelbase, from one tyre to the other.
  let contacts: [Point, Point] | undefined;
  for (let i = 1; i < hull.length; i++) {
    const a = hull[i - 1]!;
    const b = hull[i]!;
    const run = b[0] - a[0];
    if (!near(a) || !near(b) || Math.abs(b[1] - a[1]) > run * 0.35) continue;
    if (!contacts || run > contacts[1][0] - contacts[0][0]) contacts = [a, b];
  }
  if (!contacts) return undefined;
  const low = hull.filter(near);
  const lift = height * 0.11;
  const shadow: Point[] = [...low, ...[...low].reverse().map(([x, y]): Point => [x, y - lift])];
  const cy = (Math.min(contacts[0][1], contacts[1][1]) + lowest) / 2;
  return { contacts, shadow, floor: { cx: width / 2, cy, rx: width * 0.5, ry: Math.max(lowest - cy + height * 0.09, height * 0.14) } };
}
