import { DEFAULT_CODE } from "../lib/carphoto.ts";

/** The made-up VIN of the simulated car, the same one the repo's tests use. */
export const SIM_VIN = "WBA00000000000001";
export const SIM_CAR = "2017 BMW 320i";

export interface ShownCar {
  code: string;
  name: string;
  /** Only the simulated F30 has one, and it is made up. */
  vin: string | undefined;
}

export function shownCar(code: string, models: readonly string[]): ShownCar {
  return code === DEFAULT_CODE ? { code, name: SIM_CAR, vin: SIM_VIN } : { code, name: `BMW ${models[0]} (${code})`, vin: undefined };
}
