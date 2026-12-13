// What the Mac app remembers about a car so the next connection is quicker: which module
// addresses answered, and which ones the owner chose not to read. Kept on this computer only.
export interface CarMemory {
  modules: number[];
  skip: number[];
}

type Store = Pick<Storage, "getItem" | "setItem">;
const store = (): Store | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);
const key = (vin: string) => `opendiag.modules.${vin}`;
const addresses = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.filter((a): a is number => Number.isInteger(a) && a >= 0 && a <= 0xef && a !== 0xdf))] : []);

export function recall(vin: string, s: Store | undefined = store()): CarMemory {
  try {
    const v = JSON.parse(s?.getItem(key(vin)) ?? "null") as Partial<CarMemory> | null;
    return { modules: addresses(v?.modules), skip: addresses(v?.skip) };
  } catch {
    return { modules: [], skip: [] };
  }
}

export function remember(vin: string, m: CarMemory, s: Store | undefined = store()): void {
  try {
    s?.setItem(key(vin), JSON.stringify(m));
  } catch {
    // Not saved: the next connection just scans from the start.
  }
}
