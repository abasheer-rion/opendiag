// A pretend car that lives in this page. It has no transport: it cannot reach an adapter or a car.
import { feature, stockValues, type Values } from "./catalogue.ts";

export class LinkLost extends Error {
  constructor() {
    super("The connection dropped.");
    this.name = "LinkLost";
  }
}

export interface Car {
  volts(): number;
  read(): Promise<Record<string, number>>;
  /** One module's settings in one go. A dropped link can leave some of them written. */
  write(patch: Values): Promise<void>;
  reconnect(): Promise<void>;
}

export interface SimCarOptions {
  volts?: number;
  /** Operation numbers (reads and writes, counted from 1) at which the link drops once. */
  dropAt?: readonly number[];
  /** Drop the link during the first write. */
  dropOnWrite?: boolean;
  /** From this operation on, the link stays dead. */
  deadFrom?: number;
}

export class SimCar implements Car {
  private values: Record<string, number>;
  private readonly opts: SimCarOptions;
  private down = false;
  private dropped = false;
  ops = 0;

  constructor(values: Values = stockValues(), opts: SimCarOptions = {}) {
    this.values = { ...values };
    this.opts = opts;
  }

  snapshot(): Record<string, number> {
    return { ...this.values };
  }

  volts(): number {
    return this.opts.volts ?? 12.6;
  }

  private step(write: boolean): boolean {
    this.ops++;
    if (this.opts.deadFrom !== undefined && this.ops >= this.opts.deadFrom) this.down = true;
    let drop = this.opts.dropAt?.includes(this.ops) ?? false;
    if (write && this.opts.dropOnWrite && !this.dropped) drop = true;
    if (drop) {
      this.dropped = true;
      this.down = true;
    }
    return !this.down;
  }

  async read(): Promise<Record<string, number>> {
    if (!this.step(false)) throw new LinkLost();
    return { ...this.values };
  }

  async write(patch: Values): Promise<void> {
    const wasUp = !this.down;
    const up = this.step(true);
    const entries = Object.entries(patch);
    if (!up) {
      // The link went while writing: the first half lands.
      if (wasUp) Object.assign(this.values, Object.fromEntries(entries.slice(0, Math.ceil(entries.length / 2))));
      throw new LinkLost();
    }
    Object.assign(this.values, patch);
  }

  async reconnect(): Promise<void> {
    this.down = false;
  }
}

/** Changes grouped by the module they are usually in, one write each. */
export function byModule(patch: Values): Record<string, number>[] {
  const groups = new Map<string, Record<string, number>>();
  for (const [id, v] of Object.entries(patch)) {
    const m = feature(id)?.module ?? "other";
    groups.set(m, { ...groups.get(m), [id]: v });
  }
  return [...groups.values()];
}
