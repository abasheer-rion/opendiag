/// <reference types="vite/client" />

declare module "virtual:opendiag-data" {
  import type { Chassis, ModuleInfo } from "./lib/cars.ts";
  export const chassis: Chassis[];
  export const modules: ModuleInfo[];
}
