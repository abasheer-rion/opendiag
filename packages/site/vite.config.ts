import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

// Vehicle tables are read from core's JSON at build time. Only the fields the page shows are kept,
// so source links and notes never reach the bundle.
const VIRTUAL = "virtual:opendiag-data";
const RESOLVED = "\0" + VIRTUAL;
const FILES = {
  chassis: new URL("../core/data/vehicles/bmw-chassis.json", import.meta.url),
  modules: new URL("../core/data/vehicles/bmw-modules.json", import.meta.url),
};

const vehicleData = {
  name: "opendiag-vehicle-data",
  resolveId(id: string) {
    return id === VIRTUAL ? RESOLVED : null;
  },
  load(this: { addWatchFile(f: string): void }, id: string) {
    if (id !== RESOLVED) return null;
    const chassis = (JSON.parse(readFileSync(FILES.chassis, "utf8")) as Record<string, unknown>[]).map((c) => ({
      code: c.code, models: c.models, years: c.years, engineFamilies: c.engineFamilies, transport: c.transport, confidence: c.confidence,
    }));
    const modules = (JSON.parse(readFileSync(FILES.modules, "utf8")) as Record<string, unknown>[]).map((m) => ({
      address: m.address, short: m.short, safety: m.safety, confidence: m.confidence,
    }));
    for (const f of Object.values(FILES)) this.addWatchFile(f.pathname);
    return `export const chassis = ${JSON.stringify(chassis)};\nexport const modules = ${JSON.stringify(modules)};\n`;
  },
};

export default defineConfig({
  plugins: [react(), vehicleData],
  // Fonts stay real files so the policy can say font-src 'self' with no data: URLs.
  build: { assetsInlineLimit: 0 },
  server: { host: "127.0.0.1" },
  preview: { host: "127.0.0.1" },
});
