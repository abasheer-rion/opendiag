import { isGeneric } from "./src/coder/scan/results.ts";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { loadIssues } from "./src/coder/library/issues-data.ts";
import { blog } from "./blog.plugin.ts";
import { fileURLToPath } from "node:url";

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
      code: c.code, brand: c.brand, models: c.models, years: c.years, engineFamilies: c.engineFamilies, transport: c.transport, confidence: c.confidence,
    }));
    const modules = (JSON.parse(readFileSync(FILES.modules, "utf8")) as Record<string, unknown>[]).map((m) => ({
      address: m.address, short: m.short, function: m.function, safety: m.safety, confidence: m.confidence, families: m.families,
    }));
    for (const f of Object.values(FILES)) this.addWatchFile(f.pathname);
    return `export const chassis = ${JSON.stringify(chassis)};\nexport const modules = ${JSON.stringify(modules)};\n`;
  },
};

// Plain-words lines for standard codes (core/data/dtc) and BMW bulletin notes (core/data/dtc-maker), in a file of their
// own that loads when codes are shown.
const DTC = "virtual:opendiag-dtc";
const codeText = {
  name: "opendiag-dtc-text",
  resolveId(id: string) {
    return id === DTC ? `\0${DTC}` : null;
  },
  load(this: { addWatchFile(f: string): void }, id: string) {
    if (id !== `\0${DTC}`) return null;
    const table: Record<string, string[]> = {};
    const dir = new URL("../core/data/dtc/", import.meta.url);
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
      const file = new URL(name, dir);
      this.addWatchFile(file.pathname);
      for (const e of JSON.parse(readFileSync(file, "utf8")) as { code: string; text: string; confidence: string }[]) if (isGeneric(e.code)) table[e.code] = [e.text, e.confidence];
    }
    const bmw = new URL("../core/data/dtc-maker/bmw.json", import.meta.url);
    this.addWatchFile(bmw.pathname);
    for (const n of JSON.parse(readFileSync(bmw, "utf8")) as { code: string; address: string; text: string; note?: string; ref: string[]; confidence: string }[]) table[`${n.address}:${n.code}`] = [n.text, n.confidence, n.note ?? "", n.ref[0]!];
    return `export default JSON.parse(${JSON.stringify(JSON.stringify(table))});\n`;
  },
};

// Common issues for the Library, in a file of their own that loads when that page opens.
const LIB = "virtual:opendiag-library";
const library = {
  name: "opendiag-library-issues",
  resolveId(id: string) {
    return id === LIB ? `\0${LIB}` : null;
  },
  load(this: { addWatchFile(f: string): void }, id: string) {
    if (id !== `\0${LIB}`) return null;
    for (const dir of ["dtc-maker", "dtc"]) for (const n of readdirSync(new URL(`../core/data/${dir}/`, import.meta.url))) this.addWatchFile(new URL(`../core/data/${dir}/${n}`, import.meta.url).pathname);
    return `export const issues = JSON.parse(${JSON.stringify(JSON.stringify(loadIssues()))});\n`;
  },
};

// The site serves the Inter and Roboto Mono font files, so their licence texts ship with it.
const notices = {
  name: "third-party-notices",
  generateBundle(this: { emitFile(f: { type: "asset"; fileName: string; source: string }): void }) {
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    const source = `${read("../../THIRD_PARTY_NOTICES.md")}\n## Inter\n\n${read("../ui/src/fonts/OFL-Inter.txt")}\n## Roboto Mono\n\n${read("../ui/src/fonts/OFL-Roboto-Mono.txt")}`;
    this.emitFile({ type: "asset", fileName: "THIRD_PARTY_NOTICES.txt", source });
  },
};

// The version comes from package.json and the build id from git. /version.json lets an open app see a newer deploy.
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const git = (args: string) => execSync(`git ${args}`, { cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const buildId = (): string => {
  try {
    // "+" marks a build with changes that are not committed yet.
    return git("rev-parse --short HEAD") + (git("status --porcelain --untracked-files=no") ? "+" : "");
  } catch {
    return "unknown";
  }
};
const build = buildId();
const versionFile = {
  name: "version-file",
  generateBundle(this: { emitFile(f: { type: "asset"; fileName: string; source: string }): void }) {
    this.emitFile({ type: "asset", fileName: "version.json", source: `${JSON.stringify({ version, build })}\n` });
  },
};

// The first frame waits for the page's script, so a load or reload never paints an empty page in between.
const firstFrame = {
  name: "first-frame",
  transformIndexHtml: {
    order: "post" as const,
    handler: (html: string) => (html.includes('<div id="root"></div>') ? html.replaceAll('<script type="module" crossorigin', '<script type="module" blocking="render" crossorigin') : html),
  },
};

export default defineConfig({
  plugins: [react(), vehicleData, codeText, library, notices, versionFile, firstFrame, blog()],
  define: { __APP_VERSION__: JSON.stringify(version), __BUILD_ID__: JSON.stringify(build) },
  // Fonts stay real files so the policy can say font-src 'self' with no data: URLs.
  // The pages: the site, /blog/, the UI library gallery at /ui/, the Web coder at /coder/, /credits/, /privacy/, /terms/, /accessibility/, /changelog/, /support/, /download/, /roadmap/, /why/ and the 404 page.
  build: {
    assetsInlineLimit: 0,
    rolldownOptions: {
      // The shared chunk (React and the UI library) is named vendor instead of borrowing a component's name.
      // The sign-in library is only for the coder, so it stays out of what every page loads.
      output: { codeSplitting: { groups: [{ name: "accounts", test: /@supabase|iceberg-js|tslib/, priority: 1 }, { name: "vendor", test: /node_modules|packages\/ui\// }] } },
      input: { main: fileURLToPath(new URL("./index.html", import.meta.url)), ui: fileURLToPath(new URL("./ui/index.html", import.meta.url)), coder: fileURLToPath(new URL("./coder/index.html", import.meta.url)), credits: fileURLToPath(new URL("./credits/index.html", import.meta.url)), blog: fileURLToPath(new URL("./blog/index.html", import.meta.url)), privacy: fileURLToPath(new URL("./privacy/index.html", import.meta.url)), terms: fileURLToPath(new URL("./terms/index.html", import.meta.url)), accessibility: fileURLToPath(new URL("./accessibility/index.html", import.meta.url)), changelog: fileURLToPath(new URL("./changelog/index.html", import.meta.url)), support: fileURLToPath(new URL("./support/index.html", import.meta.url)), download: fileURLToPath(new URL("./download/index.html", import.meta.url)), roadmap: fileURLToPath(new URL("./roadmap/index.html", import.meta.url)), why: fileURLToPath(new URL("./why/index.html", import.meta.url)), missing: fileURLToPath(new URL("./404.html", import.meta.url)) },
    },
  },
  server: { host: "127.0.0.1" },
  preview: { host: "127.0.0.1" },
});
