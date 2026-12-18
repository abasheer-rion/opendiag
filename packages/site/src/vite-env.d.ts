/// <reference types="vite/client" />

declare module "virtual:opendiag-data" {
  import type { Chassis, ModuleInfo } from "./lib/cars.ts";
  export const chassis: Chassis[];
  export const modules: ModuleInfo[];
}

declare module "virtual:opendiag-dtc" {
  const text: import("./coder/scan/results.ts").CodeText;
  export default text;
}

declare module "virtual:opendiag-library" {
  export const issues: import("./coder/library/library.ts").Issue[];
}
