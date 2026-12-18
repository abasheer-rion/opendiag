/** Virtual time in milliseconds. Nothing in the simulation waits for real time. */
export class Clock {
  t: number;
  constructor(start = Date.parse("2026-12-18T12:00:00Z")) {
    this.t = start;
  }
  now(): number {
    return this.t;
  }
  advance(ms: number): void {
    this.t += ms;
  }
}
