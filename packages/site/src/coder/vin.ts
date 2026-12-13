import type { Vehicle } from "./garage.ts";

export const carName = (v: Vehicle): string => `${v.year} BMW ${v.model}`;
