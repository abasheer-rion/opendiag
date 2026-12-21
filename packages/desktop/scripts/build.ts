/**
 * Build the desktop app (Windows PC, Mac or Linux; the same Electron shell and screens).
 *
 *   node scripts/build.ts                    compile, then pack UNSIGNED for this computer's platform
 *   node scripts/build.ts --platform=win32   pack for Windows (OpenDiag.exe in release/)
 *   node scripts/build.ts --platform=darwin  pack for macOS (OpenDiag.app in release/)
 *   node scripts/build.ts --compile-only     compile only (no Electron download, runs anywhere)
 *   node scripts/build.ts --run              compile, then open the app in Electron
 *
 * Signing and notarisation are not done here. They need a developer account per platform.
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
const PLATFORMS = ["win32", "darwin", "linux"] as const;
type Platform = (typeof PLATFORMS)[number];
function platform(): Platform {
  const asked = [...args].find((a) => a.startsWith("--platform="))?.slice("--platform=".length);
  const chosen = asked ?? process.platform;
  if (!(PLATFORMS as readonly string[]).includes(chosen)) {
    throw new Error(`unknown platform "${chosen}": use --platform=win32, --platform=darwin or --platform=linux`);
  }
  return chosen as Platform;
}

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
  const target = platform();
  const { packager } = await import("@electron/packager");
  const out = await packager({
    dir: desktop,
    out: join(desktop, "release"),
    name: "OpenDiag",
    platform: target,
    // Windows and Linux packs are x64; a Mac pack keeps the build machine's architecture.
    ...(target === "darwin" ? {} : { arch: "x64" as const }),
    // Only macOS has an icon file so far (made from icon.svg with rsvg-convert + iconutil);
    // Windows/Linux packs use the default Electron icon until an .ico/.png set is added.
    ...(target === "darwin" ? { icon: join(desktop, "icon.icns") } : {}),
    overwrite: true,
    prune: false,
    // Ship only package.json and dist/. No sources, tests, node_modules or config.
    ignore: [/^\/(?!package\.json$|dist(\/|$)).+/],
    appCopyright: "Apache-2.0",
    // Deliberately unsigned on every platform. No osxSign, no osxNotarize: see docs/plan/mac-app.md.
  });
  console.log(`unsigned app: ${out.join(", ")}`);
}

compile();
if (args.has("--run")) {
  run(process.execPath, [join(desktop, "node_modules", "electron", "cli.js"), "."], desktop);
} else if (!args.has("--compile-only")) {
  await pack();
}
