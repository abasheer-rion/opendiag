import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const shim = fileURLToPath(new URL("./src/data/node-shim.ts", import.meta.url));

// The built app carries imported fault texts and a font, so their licence texts ship with it (the Mac app copies this build).
const notices = {
  name: "third-party-notices",
  generateBundle(this: { emitFile(f: { type: "asset"; fileName: string; source: string }): void }) {
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    const source = `${read("../../THIRD_PARTY_NOTICES.md")}\n## Inter\n\n${read("../ui/src/fonts/OFL-Inter.txt")}\n## Roboto Mono\n\n${read("../ui/src/fonts/OFL-Roboto-Mono.txt")}`;
    this.emitFile({ type: "asset", fileName: "THIRD_PARTY_NOTICES.txt", source });
  },
};

export default defineConfig({
  plugins: [react(), notices],
  // Core's order and chassis code imports Node file helpers for its default table loaders. The app passes tables in, so stub them.
  resolve: { alias: [{ find: /^node:(fs|path|url)$/, replacement: shim }] },
  server: { host: "127.0.0.1" },
});
