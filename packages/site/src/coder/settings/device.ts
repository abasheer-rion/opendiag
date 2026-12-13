// Everything OpenDiag keeps in this browser: read out as one file, or erased.
import { SESSION_KEY } from "../account/config.ts";
import { forgetScans } from "../car/history.ts";
import type { Db, StoreName } from "../records/db.ts";
import { erase } from "../records/records.ts";

const STORES: readonly StoreName[] = ["docs", "log", "photo"];
export type Keys = Pick<Storage, "length" | "key" | "getItem" | "removeItem">;

const ours = (s: Keys): string[] => Array.from({ length: s.length }, (_, i) => s.key(i)!).filter((k) => k.startsWith("opendiag."));

/** The sign-in and its one-time codes never go into a file. */
const secret = (key: string): boolean => key.startsWith(SESSION_KEY);

async function plain(x: unknown): Promise<unknown> {
  if (x instanceof Blob) {
    const bytes = new Uint8Array(await x.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { type: x.type, size: x.size, base64: btoa(s) };
  }
  if (Array.isArray(x)) return Promise.all(x.map(plain));
  if (x && typeof x === "object") return Object.fromEntries(await Promise.all(Object.entries(x).map(async ([k, v]) => [k, await plain(v)])));
  return x;
}

export async function exportDevice(storages: readonly Keys[], db: Db, now = new Date()): Promise<string> {
  const settings = Object.fromEntries(
    storages.flatMap((s) => ours(s).filter((k) => !secret(k)).map((k) => {
      const text = s.getItem(k) ?? "";
      try {
        return [k, JSON.parse(text) as unknown];
      } catch {
        return [k, text];
      }
    })),
  );
  const stored = Object.fromEntries(await Promise.all(STORES.map(async (n) => [n, await plain(await db.all(n))])));
  return JSON.stringify({ type: "opendiag-browser", version: 1, exported: now.toISOString(), settings, records: stored }, null, 2);
}

export async function eraseDevice(storages: readonly Keys[], db: Db): Promise<void> {
  forgetScans();
  for (const n of STORES) {
    for (const item of await db.all(n)) await erase(db, n, (item as { id: string }).id);
  }
  for (const s of storages) for (const k of ours(s)) s.removeItem(k);
  // Again, for a scan started while the records above were going.
  forgetScans();
}
