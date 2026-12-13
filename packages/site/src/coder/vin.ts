import { DEMO, type Vehicle } from "./garage.ts";

export const SIM_VIN = DEMO.vin!;
export const SIM_CAR = "2017 BMW 320i";

export const carName = (v: Vehicle): string => `${v.year} BMW ${v.model}`;
