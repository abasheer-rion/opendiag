import { useCallback, useEffect, useState } from "react";
import { toast } from "@opendiag/ui";
import { vaultDb, type StoreName } from "./db.ts";
import { erase, insert, onChange, save } from "./records.ts";

/** One store's records, checked as they are read. Damaged ones are counted and left alone. */
export function useRecords<T extends { id: string }>(store: StoreName, read: (x: unknown) => T | undefined) {
  const [state, setState] = useState<{ items: T[]; damaged: number; persisted: boolean; ready: boolean; broken: boolean }>({ items: [], damaged: 0, persisted: true, ready: false, broken: false });

  const reload = useCallback(async () => {
    try {
      const db = await vaultDb();
      const raw = await db.all(store);
      const items = raw.map(read).filter((x): x is T => x !== undefined);
      setState({ items, damaged: raw.length - items.length, persisted: db.persisted, ready: true, broken: false });
    } catch {
      setState((s) => ({ ...s, ready: true, broken: true }));
    }
  }, [store, read]);

  useEffect(() => {
    void reload();
    const off = onChange((changed) => changed === store && void reload());
    // In case a change in another tab was not announced.
    const on = () => void reload();
    window.addEventListener("focus", on);
    return () => {
      off();
      window.removeEventListener("focus", on);
    };
  }, [reload, store]);

  const failed = () => void toast("Not saved. The browser's storage may be full.", { ms: 8000 });

  /** False, with a message, when it did not save. */
  const put = async (item: T): Promise<boolean> => {
    try {
      await save(await vaultDb(), store, item);
      return true;
    } catch {
      failed();
      return false;
    }
  };

  /** Adds a new record. `check` sees what is stored right then and may refuse. */
  const add = async (item: T, check?: (have: T[]) => string | undefined): Promise<"added" | "refused" | "failed"> => {
    try {
      const r = await insert(await vaultDb(), store, item, read, check);
      if (r === "added") return r;
      toast(r === "exists" ? "Already there." : r.refused, { ms: 8000 });
      return "refused";
    } catch {
      failed();
      return "failed";
    }
  };

  /** Removes at once and offers to put it back, never over something newer. */
  const remove = async (item: T, what: string, check?: (have: T[]) => string | undefined) => {
    const undo = async () => {
      try {
        const r = await insert(await vaultDb(), store, item, read, check);
        if (r !== "added") toast(r === "exists" ? `${what} not restored: a newer one is there.` : `${what} not restored. ${r.refused}`, { ms: 8000 });
      } catch {
        failed();
      }
    };
    try {
      await erase(await vaultDb(), store, item.id);
      toast(`${what} deleted`, { ms: 10_000, action: { label: "Undo", run: () => void undo() } });
    } catch {
      toast("Could not delete it.");
    }
  };

  return { ...state, reload, put, add, remove };
}
