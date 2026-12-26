// The quiet line picture behind the hero. Made from sums of sine waves, so it is the same on every load and nothing is random.
export const SIGNAL_W = 1200;
export const SIGNAL_H = 520;

export function signalPaths(count = 9, points = 48): string[] {
  const out: string[] = [];
  for (let k = 0; k < count; k++) {
    const base = SIGNAL_H * (0.2 + (0.6 * k) / (count - 1));
    const a1 = 26 + k * 3, a2 = 10 + (k % 3) * 4;
    const f1 = 2.2 + k * 0.11, f2 = 6.1 - k * 0.17, ph = k * 0.9;
    const d: string[] = [];
    for (let i = 0; i <= points; i++) {
      const t = i / points;
      const x = Math.round(t * SIGNAL_W * 10) / 10;
      const y = Math.round((base + a1 * Math.sin(f1 * Math.PI * t + ph) + a2 * Math.sin(f2 * Math.PI * t + ph * 1.7)) * 10) / 10;
      d.push(`${i === 0 ? "M" : "L"}${x} ${y}`);
    }
    out.push(d.join(" "));
  }
  return out;
}
