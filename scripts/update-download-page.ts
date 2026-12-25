// Rewrites packages/site/src/data/download.ts from a built OpenDiag Pro zip: its name, size and sha256.
//
//   node scripts/update-download-page.ts <path to OpenDiag-Pro-<version>-mac-arm64.zip> [--released "25 December 2026"]
//   node scripts/update-download-page.ts <zip> --check      only compare, change nothing (exit 1 if the page data is out of date)
//
// The version comes from the file name and must equal packages/desktop/package.json. The zip itself is never copied into the repo:
// it is uploaded to the GitHub release (docs/ops/pro-release.md). Run this after every rebuild of the zip, then rebuild the site.
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const target = join(root, "packages", "site", "src", "data", "download.ts");
const REPO = "https://github.com/abasheer-rion/opendiag";
const NAME = /^OpenDiag-Pro-(\d+\.\d+\.\d+(?:-beta\.[1-9]\d{0,3})?)-mac-arm64\.zip$/;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface DownloadData { version: string; tag: string; file: string; url: string; sha256: string; bytes: number; released: string }

/** The whole data file, from the facts. Exported so the test can prove the format a script writes is the one the page reads. */
export function render(d: DownloadData): string {
  return `// Written by scripts/update-download-page.ts from the built zip. Do not edit by hand: run the script.
// The zip itself is on the GitHub release named by \`tag\`, not in this repo.
export const DOWNLOAD = {
  version: ${JSON.stringify(d.version)},
  tag: ${JSON.stringify(d.tag)},
  file: ${JSON.stringify(d.file)},
  url: ${JSON.stringify(d.url)},
  sha256: ${JSON.stringify(d.sha256)},
  bytes: ${d.bytes},
  released: ${JSON.stringify(d.released)},
} as const;
`;
}

export function facts(zip: string, released: string): DownloadData {
  const file = basename(zip);
  const m = NAME.exec(file);
  if (!m) throw new Error(`the file must be named OpenDiag-Pro-<version>-mac-arm64.zip, not "${file}"`);
  const version = m[1] as string;
  const app = (JSON.parse(readFileSync(join(root, "packages", "desktop", "package.json"), "utf8")) as { version: string }).version;
  if (version !== app) throw new Error(`the zip is version ${version} but packages/desktop/package.json says ${app}`);
  const bytes = statSync(zip).size;
  if (bytes < 1_000_000) throw new Error(`${file} is only ${bytes} bytes: not a built app`);
  const sha256 = createHash("sha256").update(readFileSync(zip)).digest("hex");
  const tag = `pro-v${version}`;
  return { version, tag, file, url: `${REPO}/releases/download/${tag}/${file}`, sha256, bytes, released };
}

function today(): string {
  const n = new Date();
  return `${n.getDate()} ${MONTHS[n.getMonth()]} ${n.getFullYear()}`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const zip = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--released");
  if (!zip) throw new Error("usage: node scripts/update-download-page.ts <zip> [--released \"25 December 2026\"] [--check]");
  const at = args.indexOf("--released");
  const released = at >= 0 ? (args[at + 1] ?? "") : today();
  if (!/^\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/.test(released)) throw new Error(`--released must look like "25 December 2026", not "${released}"`);
  const next = render(facts(zip, released));
  const now = readFileSync(target, "utf8");
  if (args.includes("--check")) {
    console.log(now === next ? "download page data is up to date" : "download page data is OUT OF DATE: run without --check");
    process.exit(now === next ? 0 : 1);
  }
  writeFileSync(target, next);
  console.log(`wrote ${target}\n  ${basename(zip)}\n  ${statSync(zip).size} bytes\n  sha256 ${/sha256: "([0-9a-f]+)"/.exec(next)?.[1]}`);
}
