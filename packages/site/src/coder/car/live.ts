// Live values over OBD mode 01: current, low, high and sample count for the chosen sensors.
// Values are in the car's units (metric); convert for showing with ../units.ts.
import { DiagClient } from "../../../../core/src/client.ts";
import { decodeSensor, sensorInfo, sensorsFrom, type Sensor } from "../../../../core/src/sensors.ts";
import { TimeoutError } from "../../../../core/src/util.ts";
import { StillWaiting } from "./elm.ts";
import { NotConnected, type CarLink } from "./link.ts";

const ENGINE = 0x7e0;

/** The sensors this car says it has. */
export function listSensors(link: CarLink): Promise<Sensor[]> {
  return link.run("sensors", async (a) => sensorsFrom(await new DiagClient(a.transport("obd")).supportedPids(ENGINE)));
}

export interface LiveRow extends Sensor {
  /** null: no answer on the last try. */
  current: number | null;
  low: number | null;
  high: number | null;
  samples: number;
  /** How many bytes the reply held, so an undecoded one can be written out in full. */
  size?: number;
}

export interface LiveSnapshot {
  running: boolean;
  simulated: boolean;
  rows: LiveRow[];
  /** When the last full round of readings finished. null: none yet. */
  read: number | null;
}

/** Starts polling at once; runs until stop() or the connection ends. */
export function startLive(link: CarLink, pids: readonly number[], { intervalMs = 100 }: { intervalMs?: number } = {}) {
  const fresh = (pid: number): LiveRow => ({ ...sensorInfo(pid), current: null, low: null, high: null, samples: 0 });
  let snapshot: LiveSnapshot = { running: true, simulated: link.getState().simulated, rows: [...new Set(pids)].map(fresh), read: null };
  const listeners = new Set<() => void>();
  let stopped = false;
  let wake = () => {};

  const set = (next: LiveSnapshot) => {
    snapshot = next;
    for (const l of [...listeners]) l();
  };
  const update = (pid: number, value: number | null, size = 0) => {
    if (stopped) return;
    set({
      ...snapshot,
      rows: snapshot.rows.map((r) =>
        r.pid !== pid ? r
        : value === null ? { ...r, current: null }
        : { ...r, current: value, size: Math.min(size, 6), low: Math.min(r.low ?? value, value), high: Math.max(r.high ?? value, value), samples: r.samples + 1 }),
    });
  };

  const loop = async () => {
    while (!stopped && snapshot.rows.length) {
      await link.run("live", async (a) => {
        await a.plain();
        for (const { pid } of snapshot.rows) {
          if (stopped) return;
          try {
            const r = await a.request({ obd: ENGINE }, Uint8Array.of(0x01, pid), 3000);
            update(pid, r[0] === 0x41 && r[1] === pid ? (decodeSensor(pid, r.subarray(2))?.value ?? null) : null, r.length - 2);
          } catch (e) {
            if (a.lost) throw new NotConnected();
            if (!(e instanceof TimeoutError || e instanceof StillWaiting)) throw e;
            update(pid, null);
          }
        }
        if (!stopped) set({ ...snapshot, read: Date.now() });
      });
      if (stopped) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, intervalMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    wake();
    set({ ...snapshot, running: false });
  };
  /** Settles when polling ends; rejects with what ended it, if it was not stop(). */
  const done = loop().then(stop, (e: unknown) => {
    const asked = stopped;
    stop();
    if (!asked) throw e;
  });
  done.catch(() => undefined);

  return {
    getSnapshot: (): LiveSnapshot => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Forget low, high and counts. Nothing is sent to the car. */
    reset: () => set({ ...snapshot, rows: snapshot.rows.map((r) => fresh(r.pid)) }),
    stop,
    done,
  };
}
