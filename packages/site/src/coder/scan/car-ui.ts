// What the pages keep about a car while the reader moves between them: the connection, a running scan,
// saved scans and live values. The real app and the demo each have their own, so a demo scan never
// turns up as the owner's car. No React here.
import {
  carLink, createCarLink, createScanStore, fullScan, listSensors, readAnything, scanStore, simulatedAdapter, startLive, ConnectError,
  type CarLink, type Failure, type LinkState, type LiveSnapshot, type Opener, type ScanOptions, type ScanProgress, type ScanRecord, type ScanStore,
} from "../car/index.ts";
import type { Sensor } from "../../../../core/src/sensors.ts";
import { MAX_LIVE_SAMPLES, type LiveSample } from "./results.ts";

export const PROBLEMS: Record<Failure, string> = {
  open: "Could not open the adapter. Close other apps using it, plug it in again and retry.",
  "no-adapter": "The adapter did not answer.",
  "car-off": "The car did not answer. Turn the ignition on and retry.",
  "no-vin": "The car did not give its VIN.",
  timeout: "The car took too long to answer.",
  unplugged: "The adapter was unplugged.",
  cancelled: "Cancelled.",
};

export interface CarState {
  link: LinkState;
  scans: readonly ScanRecord[];
  scanning?: ScanProgress & { labels: readonly string[] };
  problem?: string;
  /** The id of a scan the browser would not save. */
  unsaved?: string;
  sensors?: readonly Sensor[];
  live?: LiveSnapshot;
  recording: boolean;
  samples: readonly LiveSample[];
  /** Every sensor that has a column in the recording. */
  recorded: readonly Sensor[];
  /** A scan stopped live values, and they have not been started since. */
  paused: boolean;
  /** Older scans removed to make room. */
  notice?: string;
}

export function createSource({ link, store, simulated, sampleMs = 500 }: { link: CarLink; store: ScanStore; simulated: boolean; sampleMs?: number }) {
  let state: CarState = { link: link.getState(), scans: [], recording: false, samples: [], recorded: [], paused: false };
  let loaded = false;
  let scanControl: AbortController | undefined;
  let live: ReturnType<typeof startLive> | undefined;
  /** The last round seen, and the last one written down. */
  let seen: number | null = null;
  let written = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<CarState>) => {
    state = { ...state, ...patch };
    for (const l of [...listeners]) l();
  };
  link.subscribe(() => {
    const now = link.getState();
    // A new connection may be a different car: forget which sensors the last one had.
    set({ link: now, ...(now.status === "disconnected" ? { sensors: undefined, paused: false } : {}) });
  });

  const dropNotice = (dropped: number) =>
    dropped ? `${dropped} older ${dropped === 1 ? "scan was" : "scans were"} removed to make room.` : undefined;

  const stopRecording = () => {
    if (state.recording) set({ recording: false });
  };

  /** One row per finished round of readings, no closer together than sampleMs. */
  const take = (snap: LiveSnapshot) => {
    if (!state.recording || snap.read === null || snap.read === seen) return;
    seen = snap.read;
    if (snap.read - written < sampleMs) return;
    if (state.samples.length >= MAX_LIVE_SAMPLES) {
      stopRecording();
      set({ problem: "Recording is full. Save the CSV, then clear." });
      return;
    }
    written = snap.read;
    set({ samples: [...state.samples, { at: snap.read, values: Object.fromEntries(snap.rows.map((r) => [r.pid, r.current])) }] });
  };
  const columns = (a: readonly Sensor[], b: readonly Sensor[]): Sensor[] => [...new Map([...a, ...b].map((s) => [s.pid, s])).values()];

  return {
    simulated,
    getState: (): CarState => {
      if (!loaded) {
        loaded = true;
        state = { ...state, scans: store.list() };
      }
      return state;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Read the saved scans again: Settings may have erased them. */
    refresh(): void {
      const scans = store.list();
      loaded = true;
      if (JSON.stringify(scans) !== JSON.stringify(state.scans)) set({ scans });
    },
    async connect(openers: readonly Opener[] | undefined): Promise<void> {
      if (!openers) return;
      set({ problem: undefined });
      try {
        await link.connect(openers);
      } catch (e) {
        const kind = e instanceof ConnectError ? e.kind : "open";
        if (kind !== "cancelled") set({ problem: PROBLEMS[kind] });
      }
    },
    connectSimulated(): Promise<void> {
      return this.connect([simulatedAdapter()]);
    },
    setProblem: (problem: string) => set({ problem }),
    disconnect: () => link.disconnect(),
    async scan(options: Pick<ScanOptions, "rows" | "family" | "addresses"> = {}): Promise<ScanRecord | undefined> {
      if (scanControl) return;
      const control = (scanControl = new AbortController());
      const paused = state.live?.running === true;
      // The scan has the car to itself.
      live?.stop();
      set({ problem: undefined, notice: undefined, unsaved: undefined, paused: paused || state.paused, scanning: { stage: "vin", done: 0, total: 0, found: 0, labels: [] } });
      try {
        const { record, saved, dropped } = await fullScan(link, {
          ...options,
          store,
          signal: control.signal,
          onProgress: (p, r) => set({ scanning: { ...p, labels: r.modules.list.map((m) => m.label) } }),
        });
        const read = readAnything(record);
        set({
          scans: store.list(),
          unsaved: saved || !read ? undefined : record.id,
          notice: dropNotice(dropped),
          ...(read ? {} : { problem: "Nothing was read, so no scan was saved." }),
        });
        return record;
      } catch {
        set({ scans: store.list(), problem: "The scan could not start. Connect again." });
      } finally {
        scanControl = undefined;
        set({ scanning: undefined });
      }
    },
    stopScan: () => scanControl?.abort(),
    remove(id: string): void {
      try {
        store.remove(id);
      } catch {
        set({ problem: "This browser would not delete the scan." });
      }
      set({ scans: store.list() });
    },
    restore(record: ScanRecord): void {
      const { dropped } = store.save(record);
      set({ scans: store.list(), notice: dropNotice(dropped) });
    },
    async loadSensors(): Promise<void> {
      try {
        set({ sensors: await listSensors(link), problem: undefined });
      } catch {
        set({ sensors: [], problem: "The car did not say which sensors it has." });
      }
    },
    startLive(pids: readonly number[]): void {
      if (scanControl) return;
      live?.stop();
      const session = startLive(link, pids);
      live = session;
      set({ live: session.getSnapshot(), paused: false, problem: undefined });
      session.subscribe(() => {
        if (live !== session) return;
        const snap = session.getSnapshot();
        set({ live: snap });
        if (!snap.running) stopRecording();
        else take(snap);
      });
      session.done.catch(() => {
        const { ended, status } = link.getState();
        // Disconnecting or signing out is not a failure.
        if (status === "disconnected" && ended && ended !== "unplugged") return;
        if (live === session) set({ problem: "Live values stopped: the car or adapter stopped answering." });
      });
    },
    stopLive(): void {
      live?.stop();
    },
    reset: () => live?.reset(),
    /** Rows are added to what is already there. Only clearRecording removes them. */
    record(on: boolean): void {
      stopRecording();
      if (!on || !state.live?.running) return;
      seen = state.live.read;
      written = 0;
      set({ recording: true, problem: undefined, recorded: columns(state.recorded, state.live.rows.map(({ pid, name, unit }) => ({ pid, name, unit }))) });
    },
    /** Returns the undo. */
    clearRecording(): () => void {
      const { samples, recorded } = state;
      set({ samples: [], recorded: state.recording ? state.live?.rows.map(({ pid, name, unit }) => ({ pid, name, unit })) ?? [] : [], problem: undefined });
      return () => set({ samples: [...samples, ...state.samples].slice(-MAX_LIVE_SAMPLES), recorded: columns(recorded, state.recorded) });
    },
  };
}

export type CarSource = ReturnType<typeof createSource>;

export const realCar: CarSource = createSource({ link: carLink, store: scanStore, simulated: false });

let demo: CarSource | undefined;
/** The demo's car. Its scans last as long as the tab. */
export function demoCarSource(): CarSource {
  return (demo ??= createSource({
    link: createCarLink(),
    store: createScanStore(() => {
      try {
        return globalThis.sessionStorage;
      } catch {
        return undefined;
      }
    }),
    simulated: true,
  }));
}
