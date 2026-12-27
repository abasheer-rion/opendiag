/**
 * Package OpenDiag Pro as a Mac app or a Windows app folder.
 *
 *   node scripts/pro-package.ts                 build, then make "OpenDiag Pro.app" for Apple Silicon (arm64) in release-pro/
 *   node scripts/pro-package.ts --arch x64      the same for Intel Macs (Electron's x64 zip is downloaded once)
 *   node scripts/pro-package.ts --platform win32  a folder with "OpenDiag Pro.exe" for Windows x64 (the default on Windows).
 *                                               Unsigned, no installer, Electron's default icon.
 *   node scripts/pro-package.ts --skip-build    reuse dist-pro and pro-ui/dist as they are
 *
 * What it does: builds the Pro window and main process (scripts/pro.ts --compile), copies only what Pro needs into an empty
 * stage folder (compiled code, the built window, the data files; no sources, no tests, no dev packages, no site or app packages),
 * packs it with @electron/packager into an asar archive, and sets the Electron switches. On a Mac it then trims Info.plist to
 * what Pro needs and signs it AD HOC. On Windows nothing is signed.
 *
 * The result is NOT signed with a developer identity and NOT notarized. It is labelled so (build-info.json and
 * UNSIGNED-BUILD.txt beside the app). Signing, notarization and the DMG are the owner's steps: scripts/pro-sign-notarize.sh and
 * docs/ops/pro-release.md. This file never touches an identity, a certificate or an Apple credential.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FRAMEWORK_BINARY, WANTED, fuseProblems, setFuses } from "./pro-fuses.ts";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(desktop, "..", "..");
const args = process.argv.slice(2);
const platform = args.includes("--platform") ? (args[args.indexOf("--platform") + 1] ?? "") : process.platform === "win32" ? "win32" : "darwin";
if (platform !== "darwin" && platform !== "win32") throw new Error(`--platform must be darwin or win32, not "${platform}"`);
const mac = platform === "darwin";
const arch = args.includes("--arch") ? (args[args.indexOf("--arch") + 1] ?? "") : mac ? "arm64" : "x64";
if (arch !== "arm64" && arch !== "x64") throw new Error(`--arch must be arm64 or x64, not "${arch}"`);
if (!mac && arch !== "x64") throw new Error("Windows is built for x64 only");

/** The app's names. The bundle id is the reverse of the project's own domain (opendiag.endyland.com, docs/ops/website.md). */
const APP_NAME = "OpenDiag Pro";
const BUNDLE_ID = "com.endyland.opendiag.pro";
const pkg = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")) as { version: string; license: string; devDependencies: { electron: string } };
const outRoot = join(desktop, "release-pro");

function run(cmd: string, argv: string[], cwd = repo): string {
  console.log(`> ${[cmd, ...argv].join(" ")}`);
  return execFileSync(cmd, argv, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
}

if (!args.includes("--skip-build")) console.log(run(process.execPath, [join(desktop, "scripts", "pro.ts"), "--compile"], desktop));
if (!existsSync(join(desktop, "dist-pro", "desktop", "src", "pro", "main.js"))) throw new Error("dist-pro is missing: run without --skip-build");

// 1. An empty stage folder holding only what Pro needs.
const stage = mkdtempSync(join(tmpdir(), "opendiag-pro-stage-"));
process.on("exit", () => rmSync(stage, { recursive: true, force: true }));
cpSync(join(desktop, "dist-pro"), join(stage, "dist-pro"), { recursive: true });
writeFileSync(
  join(stage, "package.json"),
  JSON.stringify({ name: "opendiag-pro", productName: APP_NAME, version: pkg.version, description: "OpenDiag Pro: simulator first, Real car mode behind an owner switch.", main: "dist-pro/desktop/src/pro/main.js", type: "module", license: pkg.license, ...(mac ? {} : { author: APP_NAME }) }, null, 2) + "\n",
);

// 2. Pack. No signing identity here, on purpose.
const { packager } = await import("@electron/packager");
rmSync(join(outRoot, `${APP_NAME}-${platform}-${arch}`), { recursive: true, force: true });
mkdirSync(outRoot, { recursive: true });
const made = await packager({
  dir: stage,
  out: outRoot,
  name: APP_NAME,
  platform,
  arch,
  electronVersion: pkg.devDependencies.electron, // pinned exactly in package.json; the zip comes from the local cache or the official release
  appBundleId: BUNDLE_ID,
  appVersion: pkg.version,
  // A Windows file version is numbers only; the beta suffix stays in the product version.
  buildVersion: mac ? pkg.version : pkg.version.replace(/-.*$/, ""),
  appCategoryType: "public.app-category.utilities",
  appCopyright: `${pkg.license}. OpenDiag.`,
  // icon.icns, the same icon the read-only app uses; made from icon.svg. There is no .ico yet.
  ...(mac ? { icon: join(desktop, "icon") } : {}),
  asar: true,
  prune: false, // the stage has no node_modules at all
  overwrite: true,
  extendInfo: {
    LSMinimumSystemVersion: "13.0", // the Electron binary itself needs macOS 13 (its Mach-O header says so)
    // Shown by macOS the first time the app talks to the car adapter on the local network. The only permission Pro asks for.
    NSLocalNetworkUsageDescription: "OpenDiag Pro talks to your car's network adapter on your local network. It sends nothing to the internet unless you press Check for updates.",
  },
  // Deliberately no osxSign and no osxNotarize: see scripts/pro-sign-notarize.sh.
});
const dir = made[0];
if (!dir) throw new Error("the packager made nothing");
const app = mac ? join(dir, `${APP_NAME}.app`) : join(dir, `${APP_NAME}.exe`);
const plist = join(app, "Contents", "Info.plist");

// 3. Trim Info.plist: Electron's stock file carries permission texts for things Pro never touches.
const buddy = (cmd: string): void => void execFileSync("/usr/libexec/PlistBuddy", ["-c", cmd, plist], { stdio: "ignore" });
for (const k of !mac ? [] : ["NSCameraUsageDescription", "NSMicrophoneUsageDescription", "NSBluetoothAlwaysUsageDescription", "NSBluetoothPeripheralUsageDescription", "NSAudioCaptureUsageDescription"]) {
  try {
    buddy(`Delete :${k}`);
  } catch {
    // not present in this Electron version
  }
}

// 3b. Close the switches Electron ships open (run as plain node, NODE_OPTIONS, --inspect) and turn on the archive check, in the
// binary itself, before it is signed. Read back to prove it. See scripts/pro-fuses.ts.
const framework = mac ? join(app, ...FRAMEWORK_BINARY) : app; // on Windows the switches are in the .exe itself
const fuseBytes = readFileSync(framework);
const flipped = setFuses(fuseBytes, WANTED);
if (flipped.length > 0) writeFileSync(framework, fuseBytes);
const left = fuseProblems(readFileSync(framework));
if (left.length > 0) throw new Error(`the Electron switches are not as wanted: ${left.join("; ")}`);
console.log(`electron switches set: ${flipped.length > 0 ? flipped.join(", ") : "already as wanted"}`);

// 4. Ad-hoc signature with the same entitlements file the release signing uses. Not an identity: "-" means none.
// No hardened runtime here: with an ad-hoc signature macOS refuses Electron's own framework under it (the parts have no shared
// team id, so library validation fails). The release signing script turns the hardened runtime on, where every part shares the owner's team id.
const ent = join(desktop, "entitlements.pro.plist");
if (mac) {
  run("codesign", ["--force", "--deep", "--sign", "-", "--entitlements", ent, app]);
  run("codesign", ["--verify", "--deep", "--strict", app]);
}

// 5. Say what this is, beside the app (not inside, so the signature stays whole).
const asar = mac ? join(app, "Contents", "Resources", "app.asar") : join(dir, "resources", "app.asar");
const sha = createHash("sha256").update(readFileSync(asar)).digest("hex");
let commit = "unknown";
try {
  commit = run("git", ["rev-parse", "--short", "HEAD"]).trim();
} catch {
  // not a git checkout
}
const info = { app: APP_NAME, bundleId: BUNDLE_ID, version: pkg.version, platform, arch, signed: mac ? "ad-hoc only" : "not signed", notarized: false, commit, appAsarSha256: sha };
writeFileSync(join(dir, "build-info.json"), JSON.stringify(info, null, 2) + "\n");
const label = mac ? "AD-HOC SIGNED ONLY, NOT NOTARIZED" : "NOT SIGNED";
const warns = mac ? "macOS will warn on first open. Release signing is the owner's step: docs/ops/pro-release.md." : "Windows SmartScreen will warn on first open.";
writeFileSync(join(dir, "UNSIGNED-BUILD.txt"), `${APP_NAME} ${pkg.version} (${platform} ${arch}). ${label}, NOT FOR RELEASE.\n${warns}\n`);
console.log(`\n${APP_NAME} ${pkg.version} (${platform} ${arch}), ${label}:\n  ${app}\n  app.asar sha256 ${sha}`);
