// Writing to the vault: every list hears of a change, additions queue so limits hold, and the
// browser is asked not to clear what was saved. The storage itself is in db.ts.
import type { Db, StoreName } from "./db.ts";

const listeners = new Set<(store: StoreName) => void>();
const tell = (store: StoreName) => listeners.forEach((fn) => fn(store));

let channel: BroadcastChannel | null | undefined;
/** Carries changes to other tabs, where the browser has it. */
function open(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = new BroadcastChannel("opendiag.coder.records");
    channel.onmessage = (e: MessageEvent<StoreName>) => tell(e.data);
    // Node only: do not keep a test run alive.
    (channel as { unref?: () => void }).unref?.();
  } catch {
    channel = null;
  }
  return channel;
}

export function onChange(fn: (store: StoreName) => void): () => void {
  open();
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function announce(store: StoreName): void {
  tell(store);
  try {
    open()?.postMessage(store);
  } catch {
    // Other tabs catch up when focused.
  }
}

let asked = false;
/** Asked once, after the first save that reached storage. */
function keep(db: Db): void {
  if (asked || !db.persisted) return;
  asked = true;
  try {
    void globalThis.navigator?.storage?.persist?.().catch(() => {});
  } catch {
    // Not offered here.
  }
}

let chain: Promise<unknown> = Promise.resolve();
/** One addition at a time, across tabs where the browser can arrange it. */
function locked<T>(work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request("opendiag.coder.vault", work) as Promise<T>;
  const next = chain.then(work, work);
  chain = next.catch(() => {});
  return next;
}

export async function save(db: Db, store: StoreName, item: { id: string }): Promise<void> {
  await db.put(store, item);
  keep(db);
  announce(store);
}

export async function erase(db: Db, store: StoreName, id: string): Promise<void> {
  await db.remove(store, id);
  announce(store);
}

/**
 * Adds without ever writing over a record. `check` sees what is stored at that moment and may
 * refuse, so two additions at once cannot both slip under a limit.
 */
export function insert<T extends { id: string }>(db: Db, store: StoreName, item: T, read: (x: unknown) => T | undefined, check?: (have: T[]) => string | undefined): Promise<"added" | "exists" | { refused: string }> {
  return locked(async () => {
    const have = (await db.all(store)).map(read).filter((x): x is T => x !== undefined);
    if (have.some((x) => x.id === item.id)) return "exists";
    const refused = check?.(have);
    if (refused) return { refused };
    if (!(await db.add(store, item))) return "exists";
    keep(db);
    announce(store);
    return "added";
  });
}
