/**
 * The manual update check. Runs only in the main process, only when the owner clicks "Check for updates".
 *
 * It fetches one signed release manifest from one fixed address, checks the signature, compares versions and says so. It never
 * downloads or installs anything. It sends a bare GET: no query, no cookies, no VIN, no car data, no identifier, a generic
 * user agent. Any problem (network, size, shape, signature, version, link) ends in a plain "could not check" and nothing else.
 * No electron import, so the tests run on plain Node.
 */
import { createPublicKey, verify } from "node:crypto";
import { RELEASE_PUBLIC_KEY } from "./update-key.ts";

/** The one address the check ever fetches. The release file is put there by the owner (docs/ops/pro-release.md). */
export const UPDATE_URL = "https://opendiag.endyland.com/updates/pro-latest.json";
/** The download page may only be on this host, with no port and no login part. */
export const UPDATE_HOST = "opendiag.endyland.com";
export const PRODUCT = "opendiag-pro";
export const USER_AGENT = "OpenDiag-update-check";
export const MAX_BODY = 16 * 1024;
export const TIMEOUT_MS = 10_000;
const NOTES_MAX = 1000;

export type UpdateReply =
  | { state: "blocked"; message: string }
  | { state: "up-to-date"; message: string; current: string }
  | { state: "available"; message: string; current: string; version: string; notes: string; released: string }
  | { state: "failed"; message: string };
export interface UpdateOpenReply { opened: boolean; message: string }
/** What the checker hands back to its caller (the session keeps the link; the window never sees it). */
export type UpdateResult = { reply: UpdateReply; download?: string };

export interface UpdateDeps {
  /** The version of this app. */
  current: string;
  /** Base64 of the 32 raw bytes of the public key. Empty means "not set up": refuse without any network call. */
  publicKey?: string;
  /** Returns the body text of one GET. The default is `fetchManifestText`. A test hands in its own. */
  fetchText?: (url: string) => Promise<string>;
}

const fail = (message: string): UpdateResult => ({ reply: { state: "failed", message } });
const SIMPLE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** Three whole numbers, nothing else (no "v", no "-beta"). Undefined for anything that is not exactly that. */
export function parseVersion(v: unknown): [number, number, number] | undefined {
  if (typeof v !== "string") return undefined;
  const m = SIMPLE.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}
/** Negative when a is older than b, zero when equal, positive when newer. Undefined when either is not a plain version. */
export function compareVersions(a: string, b: string): number | undefined {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return undefined;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
  return 0;
}

const BETA = /^(.+)-beta\.([1-9]\d{0,3})$/;
/**
 * This app's own version: three plain numbers, or three plain numbers plus "-beta.N" (for example 0.1.0-beta.1).
 * Release files are always plain (no tail), so a beta is always older than the plain version with the same numbers,
 * and beta.N is older than beta.N+1. Undefined for anything else.
 */
export function parseOwnVersion(v: unknown): { base: [number, number, number]; beta: number | undefined } | undefined {
  if (typeof v !== "string") return undefined;
  const m = BETA.exec(v);
  const base = parseVersion(m ? m[1] : v);
  return base ? { base, beta: m ? Number(m[2]) : undefined } : undefined;
}
/** Negative when a plain release version is older than this app, zero when equal, positive when newer. Undefined when either is not a version. */
export function compareToOwn(release: string, own: string): number | undefined {
  const r = parseVersion(release);
  const o = parseOwnVersion(own);
  if (!r || !o) return undefined;
  for (let i = 0; i < 3; i++) if (r[i] !== o.base[i]) return (r[i] as number) - (o.base[i] as number);
  return o.beta === undefined ? 0 : 1;
}

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** True only for a valid Ed25519 signature of exactly these bytes. Never throws. */
export function signatureHolds(publicKeyB64: string, message: Uint8Array, signatureB64: string): boolean {
  try {
    if (!B64.test(publicKeyB64) || !B64.test(signatureB64)) return false;
    const raw = Buffer.from(publicKeyB64, "base64");
    const sig = Buffer.from(signatureB64, "base64");
    if (raw.length !== 32 || sig.length !== 64) return false;
    const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw]), format: "der", type: "spki" });
    return verify(null, message, key, sig);
  } catch {
    return false;
  }
}

/** A download page on our own host, https, no port, no login part. Returns the cleaned address or undefined. */
export function cleanDownloadUrl(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 200) return undefined;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.hostname !== UPDATE_HOST || u.port !== "" || u.username !== "" || u.password !== "") return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

const plainText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  return t.length === 0 || t.length > max ? undefined : t;
};

/** YYYY-MM-DD that is a real calendar day (no 2026-02-30, no 9999-99-99). */
function isRealDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

export const NOT_SET_UP = "Update checks are not set up in this build yet. Nothing was sent.";
const COULD_NOT = "Could not check for updates.";

/**
 * Manifest file: {"payload": base64(JSON bytes), "signature": base64(ed25519 over those exact bytes)}.
 * The signature covers the payload bytes as they are, so there is no re-encoding step to attack.
 * Payload: {"product","version","released","notes","download"}.
 */
export async function checkForUpdate(d: UpdateDeps): Promise<UpdateResult> {
  const key = d.publicKey ?? RELEASE_PUBLIC_KEY;
  if (key === "") return fail(NOT_SET_UP);
  if (!parseOwnVersion(d.current)) return fail(`${COULD_NOT} This app's own version is not a plain number.`);
  let body: string;
  try {
    body = await (d.fetchText ?? fetchManifestText)(UPDATE_URL);
  } catch (e) {
    return fail(`${COULD_NOT} ${e instanceof UpdateNetworkError ? e.message : "The update server did not answer."}`);
  }
  if (typeof body !== "string" || body.length === 0 || body.length > MAX_BODY) return fail(`${COULD_NOT} The answer was not what was expected.`);
  let outer: unknown;
  try {
    outer = JSON.parse(body);
  } catch {
    return fail(`${COULD_NOT} The answer was not what was expected.`);
  }
  if (typeof outer !== "object" || outer === null || Array.isArray(outer)) return fail(`${COULD_NOT} The answer was not what was expected.`);
  const o = outer as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "payload" && k !== "signature") || typeof o.payload !== "string" || typeof o.signature !== "string" || !B64.test(o.payload)) {
    return fail(`${COULD_NOT} The answer was not what was expected.`);
  }
  const bytes = Buffer.from(o.payload, "base64");
  if (!signatureHolds(key, bytes, o.signature)) return fail(`${COULD_NOT} The answer is not signed by OpenDiag, so it was ignored.`);
  let p: unknown;
  try {
    p = JSON.parse(bytes.toString("utf8"));
  } catch {
    return fail(`${COULD_NOT} The signed answer could not be read.`);
  }
  if (typeof p !== "object" || p === null || Array.isArray(p)) return fail(`${COULD_NOT} The signed answer could not be read.`);
  const m = p as Record<string, unknown>;
  const version = typeof m.version === "string" ? m.version : "";
  const released = plainText(m.released, 10);
  const notes = plainText(m.notes, NOTES_MAX);
  const download = cleanDownloadUrl(m.download);
  if (m.product !== PRODUCT || !parseVersion(version) || !released || !isRealDay(released) || !notes || !download) {
    return fail(`${COULD_NOT} The signed answer is not for this app or is incomplete.`);
  }
  const cmp = compareToOwn(version, d.current) as number;
  if (cmp <= 0) return { reply: { state: "up-to-date", message: "Up to date", current: d.current } };
  return { reply: { state: "available", message: `Version ${version} available`, current: d.current, version, notes, released }, download };
}

export class UpdateNetworkError extends Error {}

/**
 * The one network call. A bare GET: no query string, no cookies, no body, a fixed generic user agent, no redirects, a size cap and a time cap.
 * Node's own fetch, in the main process. The window itself can reach no network (its content policy is connect-src 'none').
 */
export async function fetchManifestText(url: string): Promise<string> {
  if (url !== UPDATE_URL) throw new UpdateNetworkError("Refused an address that is not the update address.");
  let res: Response;
  try {
    res = await fetch(url, { method: "GET", redirect: "error", cache: "no-store", credentials: "omit", headers: { "user-agent": USER_AGENT, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new UpdateNetworkError("The update server could not be reached.");
  }
  if (res.status !== 200) throw new UpdateNetworkError("The update server did not have the release file.");
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > MAX_BODY) throw new UpdateNetworkError("The answer was too large.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for await (const c of res.body ?? []) {
      total += (c as Uint8Array).length;
      if (total > MAX_BODY) throw new UpdateNetworkError("The answer was too large.");
      chunks.push(c as Uint8Array);
    }
  } catch (e) {
    if (e instanceof UpdateNetworkError) throw e;
    throw new UpdateNetworkError("The answer was cut off.");
  }
  return Buffer.concat(chunks).toString("utf8");
}
