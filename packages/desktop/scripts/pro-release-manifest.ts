/**
 * OWNER-RUN at release time. Writes the signed update file (pro-latest.json) that the app's "Check for updates" button reads.
 *
 *   security find-generic-password -s opendiag-pro-release-ed25519 -w | node scripts/pro-release-manifest.ts \
 *       --version 0.2.0 --notes "Plain words about what changed." --out release/pro-latest.json
 *
 * The private key arrives on stdin (base64 PKCS8) straight from the Keychain. It is never an argument, never printed, never written.
 * The file is {"payload": base64(JSON), "signature": base64(Ed25519 over those bytes)}. After signing, the script checks its own
 * output against the public key that is built into the app, and refuses if they do not match.
 */
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { PRODUCT, UPDATE_HOST, checkForUpdate, parseVersion } from "../src/pro/update.ts";
import { RELEASE_PUBLIC_KEY } from "../src/pro/update-key.ts";

const argv = process.argv.slice(2);
const arg = (n: string): string => argv[argv.indexOf(n) + 1] ?? "";
const version = arg("--version");
const notes = arg("--notes");
const out = arg("--out");
const download = arg("--download") || `https://${UPDATE_HOST}/download/`;
if (!parseVersion(version)) throw new Error("--version must be three plain numbers, like 0.2.0");
if (!notes || notes.length > 1000) throw new Error("--notes is required, plain words, at most 1000 characters");
if (!out) throw new Error("--out <file> is required");
if (RELEASE_PUBLIC_KEY === "") throw new Error("REFUSED: update-key.ts is still empty (the placeholder). Create the key first (docs/ops/pro-release.md).");

const keyB64 = readFileSync(0, "utf8").trim();
if (!keyB64) throw new Error("REFUSED: no private key on stdin");
const priv = createPrivateKey({ key: Buffer.from(keyB64, "base64"), format: "der", type: "pkcs8" });
const pub = createPublicKey(priv).export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
if (pub !== RELEASE_PUBLIC_KEY) throw new Error("REFUSED: this private key does not match the public key built into the app");

const payload = Buffer.from(JSON.stringify({ product: PRODUCT, version, released: new Date().toISOString().slice(0, 10), notes, download }));
const file = JSON.stringify({ payload: payload.toString("base64"), signature: sign(null, payload, priv).toString("base64") }) + "\n";
// Prove the app would accept it, one version below.
const [a, b, c] = version.split(".").map(Number) as [number, number, number];
const below = c > 0 ? `${a}.${b}.${c - 1}` : b > 0 ? `${a}.${b - 1}.0` : `${Math.max(a - 1, 0)}.0.0`;
const r = await checkForUpdate({ current: below, publicKey: pub, fetchText: async () => file });
if (r.reply.state !== "available") throw new Error(`REFUSED: the app would not accept this file (${r.reply.message})`);
writeFileSync(out, file);
console.log(`wrote ${out} (version ${version}). Upload it to the update address.`);
