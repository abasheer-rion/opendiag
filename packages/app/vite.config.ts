import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const shim = fileURLToPath(new URL("./src/data/node-shim.ts", import.meta.url));

export default defineConfig({
  plugins: [react()],
  // Core's order and chassis code imports Node file helpers for its default table loaders. The app passes tables in, so stub them.
  resolve: { alias: [{ find: /^node:(fs|path|url)$/, replacement: shim }] },
  server: { host: "127.0.0.1" },
});
