// Every scan is kept in this browser, newest first. The keys start with "opendiag.", so the
// Settings export and erase (device.ts) cover them.
import type { ScanRecord } from "./scan.ts";

export const SCANS_KEY = "opendiag.coder.scans";
/** A list that could not be read is moved here, not written over. */
export const UNREADABLE_KEY = "opendiag.coder.scans-unreadable";
export const SCAN_LIMIT = 20;

export type Store = Pick<Storage, "getItem" | "setItem">;

export interface Saved {
  /** False: this scan is only in this tab's memory. Say so and offer a download. */
  saved: boolean;
  /** Older scans removed to make room. */
  dropped: number;
}

let erasures = 0;
/** Call when erasing this browser's data: a scan under way must not be written back. */
export const forgetScans = (): void => void erasures++;

export function createScanStore(storage: () => Store | undefined, limit = SCAN_LIMIT) {
  /** Scans the browser would not take, so they are not lost while the tab is open. */
  const held = new Map<string, ScanRecord>();
  let heldAt = erasures;
  /** An erase also drops what is only held in memory. */
  const current = () => {
    if (heldAt !== erasures) held.clear();
    heldAt = erasures;
    return held;
  };

  const read = (): { list: ScanRecord[]; unreadable?: string } => {
    let raw: string | null | undefined;
    try {
      raw = storage()?.getItem(SCANS_KEY);
      if (raw == null) return { list: [] };
      const list = JSON.parse(raw) as unknown;
      if (Array.isArray(list)) return { list: list.filter((r): r is ScanRecord => !!r && typeof r.id === "string" && typeof r.started === "string") };
    } catch {
      if (raw == null) return { list: [] };
    }
    return { list: [], unreadable: raw };
  };
  const newest = (list: ScanRecord[]) => list.sort((a, b) => b.started.localeCompare(a.started));
  const write = (list: ScanRecord[]) => {
    const s = storage();
    if (!s) throw new Error("no storage");
    s.setItem(SCANS_KEY, JSON.stringify(list));
  };

  const store = {
    /** Saves for one scan under way. Does nothing once the data has been erased. */
    writer(): (record: ScanRecord) => Saved {
      const begun = erasures;
      return (record) => (begun === erasures ? store.save(record) : { saved: false, dropped: 0 });
    },
    list(): ScanRecord[] {
      const byId = new Map([...read().list, ...current().values()].map((r) => [r.id, r]));
      return newest([...byId.values()]);
    },
    save(record: ScanRecord): Saved {
      current();
      const before = read();
      try {
        if (before.unreadable !== undefined) storage()!.setItem(UNREADABLE_KEY, before.unreadable);
        const list = newest([record, ...before.list.filter((r) => r.id !== record.id)]).slice(0, limit);
        if (!list.includes(record)) list[list.length - 1] = record;
        const all = before.list.filter((r) => r.id !== record.id).length + 1;
        for (;;) {
          try {
            write(list);
            held.delete(record.id);
            return { saved: true, dropped: all - list.length };
          } catch (e) {
            const old = list.findLastIndex((r) => r !== record);
            if (old < 0) throw e;
            list.splice(old, 1);
          }
        }
      } catch {
        held.set(record.id, structuredClone(record));
        return { saved: false, dropped: 0 };
      }
    },
    remove(id: string): void {
      held.delete(id);
      const { list, unreadable } = read();
      if (unreadable === undefined && list.some((r) => r.id === id)) write(list.filter((r) => r.id !== id));
    },
  };
  return store;
}

export type ScanStore = ReturnType<typeof createScanStore>;

/** The store the app uses. */
export const scanStore: ScanStore = createScanStore(() => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
});
