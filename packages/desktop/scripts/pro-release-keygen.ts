/**
 * OWNER-RUN, ONCE, AFTER THE OWNER APPROVES CREATING THE KEY (dev-box rule: ask before creating a key). Nobody else runs this.
 *
 * Makes the Ed25519 key that signs the update file. The PRIVATE half goes straight into the macOS Keychain
 * (item opendiag-pro-release-ed25519) and is never printed. The PUBLIC half is printed: paste it into
 * packages/desktop/src/pro/update-key.ts, then ship that change through the reviewed release.
 * Refuses if the Keychain item already exists (never overwrites a key).
 */
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";

const ITEM = "opendiag-pro-release-ed25519";
if (process.platform !== "darwin") throw new Error("run this on the Mac that holds the Keychain");
try {
  execFileSync("security", ["find-generic-password", "-s", ITEM], { stdio: "ignore" });
  throw new Error(`REFUSED: the Keychain already has ${ITEM}. This script never replaces a key.`);
} catch (e) {
  if (e instanceof Error && e.message.startsWith("REFUSED")) throw e;
}
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
// -U not used: a clash must fail. The value is on the command line for this one call only.
execFileSync("security", ["add-generic-password", "-a", "opendiag", "-s", ITEM, "-l", "OpenDiag Pro update signing key (Ed25519)", "-w", priv], { stdio: "ignore" });
console.log(`Stored the private key in the Keychain item ${ITEM}. It was not printed.\n\nPublic key (put this in update-key.ts, nothing else is secret):\n${pub}\n`);
console.log(`Add this row to ~/.claude/CREDENTIALS.md:\n| ${ITEM} | OpenDiag Pro updates | opendiag | signs the release file pro-latest.json | macOS Keychain (login), item ${ITEM} | sign one small JSON file; cannot sign an app | ${new Date().toISOString().slice(0, 10)} | no expiry; rotate with a new app release |`);
