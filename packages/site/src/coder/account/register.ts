// Putting a car on the account. One account holds a VIN once; other accounts may hold their own copy,
// which the database rules never show here. The database is handed in, so this runs in tests.
import type { Vehicle } from "../garage/garage.ts";

export interface Answer {
  error: { code?: string; message?: string } | null;
}
export interface CarTable {
  /** This account's car with the VIN, if it has one. */
  find(vin: string): Promise<Answer & { car?: Vehicle }>;
  insert(v: Vehicle): Promise<Answer>;
}
export type Registered = { ok: true } | { existing: Vehicle } | { error: string };

const failed = (error: { message?: string }): Registered => ({ error: error.message === "car limit reached" ? "An account holds 20 cars at most." : "Could not save it. Try again." });

export async function registerCar(table: CarTable, v: Vehicle): Promise<Registered> {
  const had = v.vin ? await table.find(v.vin) : undefined;
  if (had?.car) return { existing: had.car };
  const { error } = await table.insert(v);
  if (!error) return { ok: true };
  // 23505: a unique index. Another tab or device got there first.
  if (error.code === "23505" && v.vin) {
    const now = await table.find(v.vin);
    if (now.car) return { existing: now.car };
  }
  return failed(error);
}
