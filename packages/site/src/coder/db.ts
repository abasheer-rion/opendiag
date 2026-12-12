// The vault's storage: IndexedDB in this browser, nothing is sent anywhere. Where the browser will
// not give a database, records are held in memory for this tab and `persisted` says so.

export type StoreName = "docs" | "log" | "photo";
const STORES: readonly StoreName[] = ["docs", "log", "photo"];

export interface Db {
  persisted: boolean;
  all(store: StoreName): Promise<unknown[]>;
  /** Rejects when the record did not reach storage, for example when it is full. */
  put(store: StoreName, value: { id: string }): Promise<void>;
  /** Insert only: false, and nothing written, when the id is already there. */
  add(store: StoreName, value: { id: string }): Promise<boolean>;
  remove(store: StoreName, id: string): Promise<void>;
}

export function memoryDb(): Db {
  const data = new Map(STORES.map((s) => [s, new Map<string, unknown>()]));
  return {
    persisted: false,
    all: async (s) => [...data.get(s)!.values()],
    put: async (s, v) => void data.get(s)!.set(v.id, v),
    add: async (s, v) => !data.get(s)!.has(v.id) && (data.get(s)!.set(v.id, v), true),
    remove: async (s, id) => void data.get(s)!.delete(id),
  };
}

export function openDb(factory: IDBFactory | undefined): Promise<Db> {
  return new Promise((resolve) => {
    const fail = () => resolve(memoryDb());
    let req: IDBOpenDBRequest;
    try {
      if (!factory) return fail();
      req = factory.open("opendiag.coder", 1);
    } catch {
      return fail();
    }
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: "id" });
    };
    req.onerror = fail;
    req.onblocked = fail;
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      const run = <T>(store: StoreName, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) =>
        new Promise<T>((done, reject) => {
          const tx = db.transaction(store, mode);
          const r = work(tx.objectStore(store));
          tx.oncomplete = () => done(r.result);
          tx.onabort = () => reject(tx.error ?? new Error("Not saved."));
        });
      resolve({
        persisted: true,
        all: (s) => run(s, "readonly", (o) => o.getAll()),
        put: async (s, v) => void (await run(s, "readwrite", (o) => o.put(v))),
        add: (s, v) =>
          run(s, "readwrite", (o) => o.add(v)).then(
            () => true,
            (e: unknown) => {
              if ((e as Error | null)?.name === "ConstraintError") return false;
              throw e;
            },
          ),
        remove: async (s, id) => void (await run(s, "readwrite", (o) => o.delete(id))),
      });
    };
  });
}

let shared: Promise<Db> | undefined;
export const vaultDb = (): Promise<Db> => (shared ??= openDb((() => {
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
})()));
