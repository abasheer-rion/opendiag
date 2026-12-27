/**
 * Build the desktop app for the machine it runs on: a .app on a Mac, a folder with OpenDiag.exe on Windows.
 *
 *   node scripts/build.ts                 compile everything, then make an UNSIGNED app in release/
 *   node scripts/build.ts --compile-only  compile only (no Electron download, runs anywhere)
 *   node scripts/build.ts --run           compile, then open the app in Electron
 *
 * Signing and notarisation are not done here. They need an Apple Developer account.
 * See docs/plan/mac-app.md.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(desktop, "..", "..");
const dist = join(desktop, "dist");
const args = new Set(process.argv.slice(2));

function run(cmd: string, argv: string[], cwd = repo): void {
  console.log(`> ${[cmd, ...argv].join(" ")}`);
  execFileSync(cmd, argv, { cwd, stdio: "inherit" });
}

function compile(): void {
  // 1. The plain web app, built by Vite. Not changed for the desktop.
  const vite = join(repo, "packages", "app", "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(vite)) throw new Error("run `pnpm install` first (vite is missing)");
  run(process.execPath, [vite, "build"], join(repo, "packages", "app"));

  // 2. Main process, preload and the core code they use.
  rmSync(dist, { recursive: true, force: true });
  const tsc = join(repo, "node_modules", "typescript", "bin", "tsc");
  run(process.execPath, [tsc, "-p", join(desktop, "tsconfig.build.json")]);

  // 3. Files the compiled code reads at run time.
  mkdirSync(dist, { recursive: true });
  cpSync(join(repo, "packages", "app", "dist"), join(dist, "app"), { recursive: true });
  cpSync(join(repo, "packages", "core", "data"), join(dist, "core", "data"), { recursive: true });
  console.log("compiled to packages/desktop/dist");
}

async function pack(): Promise<void> {
  const windows = process.platform === "win32";
  const { packager } = await import("@electron/packager");
  const out = await packager({
    dir: desktop,
    out: join(desktop, "release"),
    name: "OpenDiag",
    platform: windows ? "win32" : "darwin",
    // icon.icns is made from icon.svg with rsvg-convert + iconutil. There is no .ico yet, so Windows gets Electron's default icon.
    ...(windows ? {} : { icon: join(desktop, "icon.icns") }),
    overwrite: true,
    prune: false,
    // Ship only package.json and dist/. No sources, tests, node_modules or config.
    ignore: [/^\/(?!package\.json$|dist(\/|$)).+/],
    appCopyright: "Apache-2.0",
    // Deliberately unsigned. No osxSign, no osxNotarize: see docs/plan/mac-app.md.
  });
  console.log(`unsigned app: ${out.join(", ")}`);
}

compile();
if (args.has("--run")) {
  run(process.execPath, [join(desktop, "node_modules", "electron", "cli.js"), "."], desktop);
} else if (!args.has("--compile-only")) {
  await pack();
}
