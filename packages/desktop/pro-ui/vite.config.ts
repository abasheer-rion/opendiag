// Builds the Pro window. It reuses the React and UI copies the plain app already installs, so no new
// dependency is needed. Plain object, no "vite" import: the config is read from a folder with no node_modules.
import { fileURLToPath } from "node:url";

// A real file path, not a URL's path: on Windows that is "/D:/..." and the build finds nothing, and a space becomes "%20".
const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url)).replaceAll("\\", "/");
const nm = at("../../app/node_modules/");
const ui = at("../../ui/src/");

export default {
  root: at("."),
  base: "./",
  resolve: {
    alias: [
      { find: /^@opendiag\/ui$/, replacement: `${ui}index.ts` },
      { find: /^@opendiag\/ui\/(.*)$/, replacement: `${ui}$1` },
      { find: /^react$/, replacement: `${nm}react` },
      { find: /^react\/(.*)$/, replacement: `${nm}react/$1` },
      { find: /^react-dom$/, replacement: `${nm}react-dom` },
      { find: /^react-dom\/(.*)$/, replacement: `${nm}react-dom/$1` },
    ],
    dedupe: ["react", "react-dom"],
  },
  server: { host: "127.0.0.1", fs: { allow: ["../.."] } },
  build: { outDir: "dist", emptyOutDir: true },
};
