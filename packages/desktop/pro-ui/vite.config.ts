// Builds the Pro window. It reuses the React and UI copies the plain app already installs, so no new
// dependency is needed. Plain object, no "vite" import: the config is read from a folder with no node_modules.
const nm = new URL("../../app/node_modules/", import.meta.url).pathname;
const ui = new URL("../../ui/src/", import.meta.url).pathname;

export default {
  root: new URL(".", import.meta.url).pathname,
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
