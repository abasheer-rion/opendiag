// Cars registered to an account, and how they sit beside the ones only this browser knows. Pure.
import { readGarage, writeGarage, type Garage, type Vehicle } from "../garage/garage.ts";

export const COLUMNS = "id,code,model,year,fuel,tune,vin";

export const toRow = ({ id, code, model, year, fuel, tune, vin }: Vehicle) => ({ id, code, model, year, fuel, tune, vin: vin ?? null });

/** Rows are checked like anything else read back: damaged ones are dropped. */
export function fromRows(rows: readonly unknown[], codes: readonly string[]): Vehicle[] {
  const cars = rows.map((r) => {
    const { vin, ...rest } = (r ?? {}) as Record<string, unknown>;
    return vin ? { ...rest, vin } : rest;
  });
  return readGarage(JSON.stringify({ cars }), codes).cars;
}

/**
 * The garage this browser should show. `was` holds the ids that came from an account last time:
 * those are replaced by what the account holds now (nothing, after signing out).
 */
export function withAccountCars(g: Garage, was: readonly string[], account: readonly Vehicle[], codes: readonly string[]): Garage {
  const own = g.cars.filter((c) => !was.includes(c.id) && !account.some((a) => a.id === c.id));
  return readGarage(writeGarage({ cars: [...own, ...account], current: g.current }), codes);
}

/** What "Download my data" hands over. */
export function exportData(email: string, registered: readonly Vehicle[], garage: readonly Vehicle[], at: Date): string {
  return JSON.stringify({ exportedAt: at.toISOString(), account: { email }, registeredCars: registered, thisBrowserGarage: garage }, null, 2);
}
