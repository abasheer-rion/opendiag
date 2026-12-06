// Browser stand-ins for the three Node modules that core's table loaders import (node:fs, node:path, node:url).
// The app never calls the loaders: it passes the tables in (JSON imported at build time). This only lets the bundle load.
export function readFileSync(): never {
  throw new Error("reading files is not available in the browser build");
}
export const join = (...parts: string[]): string => parts.join("/");
export const dirname = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf("/")));
export const fileURLToPath = (u: string | URL): string => String(u).replace(/^file:\/\//, "");
