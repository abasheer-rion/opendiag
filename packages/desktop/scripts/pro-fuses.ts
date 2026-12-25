/**
 * Electron "fuses": switches inside the Electron binary that are fixed at build time. Electron ships with several of them in the
 * unsafe position for an app like this one. This file reads and sets them with no extra package (the fuse block is a marker, a
 * version byte, a length byte and one ASCII byte per switch: "1" on, "0" off, "r" removed).
 *
 * For OpenDiag Pro the wanted positions are:
 *   RunAsNode off                              the app cannot be turned into a plain node program with ELECTRON_RUN_AS_NODE
 *   EnableNodeOptionsEnvironmentVariable off   NODE_OPTIONS cannot inject code
 *   EnableNodeCliInspectArguments off          no --inspect debugging port can be asked for
 *   EnableEmbeddedAsarIntegrityValidation on   the app archive is checked against the hash in Info.plist at start
 *   OnlyLoadAppFromAsar on                     only the sealed archive is loaded, never a loose app folder beside it
 *   GrantFileProtocolExtraPrivileges off       file:// pages get no extra power (the window uses its own scheme only)
 */
export const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
/** The order of the switches in fuse wire version 1. */
export const FUSE_ORDER = [
  "RunAsNode",
  "EnableCookieEncryption",
  "EnableNodeOptionsEnvironmentVariable",
  "EnableNodeCliInspectArguments",
  "EnableEmbeddedAsarIntegrityValidation",
  "OnlyLoadAppFromAsar",
  "LoadBrowserProcessSpecificV8Snapshot",
  "GrantFileProtocolExtraPrivileges",
  "WasmTrapHandlers",
] as const;
export type FuseName = (typeof FUSE_ORDER)[number];
export type FuseState = "on" | "off" | "removed";

export const WANTED: Readonly<Partial<Record<FuseName, boolean>>> = Object.freeze({
  RunAsNode: false,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  GrantFileProtocolExtraPrivileges: false,
});

/** Where the switches start in this binary. Throws when there is not exactly one fuse block of a version this file understands. */
function locate(bin: Uint8Array): { start: number; count: number } {
  const b = Buffer.from(bin.buffer, bin.byteOffset, bin.byteLength);
  const first = b.indexOf(SENTINEL);
  if (first < 0) throw new Error("no fuse block in this binary");
  if (b.indexOf(SENTINEL, first + 1) >= 0) throw new Error("more than one fuse block in this binary");
  const version = b[first + SENTINEL.length];
  const count = b[first + SENTINEL.length + 1];
  if (version !== 1) throw new Error(`fuse block version ${version} is not one this script knows`);
  if (count === undefined || count < FUSE_ORDER.length) throw new Error(`the fuse block has ${count} switches, fewer than the ${FUSE_ORDER.length} this script names`);
  return { start: first + SENTINEL.length + 2, count };
}

export function readFuses(bin: Uint8Array): Record<FuseName, FuseState> {
  const { start } = locate(bin);
  const out = {} as Record<FuseName, FuseState>;
  FUSE_ORDER.forEach((n, i) => {
    const v = bin[start + i];
    out[n] = v === 0x31 ? "on" : v === 0x30 ? "off" : v === 0x72 ? "removed" : (() => { throw new Error(`fuse ${n} holds an unknown byte ${v}`); })();
  });
  return out;
}

/** Sets the listed switches in place. A removed switch cannot be set and is an error. Returns the names it changed. */
export function setFuses(bin: Uint8Array, want: Readonly<Partial<Record<FuseName, boolean>>>): FuseName[] {
  const { start } = locate(bin);
  const changed: FuseName[] = [];
  FUSE_ORDER.forEach((n, i) => {
    const w = want[n];
    if (w === undefined) return;
    const have = bin[start + i];
    if (have === 0x72) throw new Error(`fuse ${n} was removed from this build and cannot be set`);
    const next = w ? 0x31 : 0x30;
    if (have !== next) {
      bin[start + i] = next;
      changed.push(n);
    }
  });
  return changed;
}

/** The wanted positions that this binary does not have. Empty means the binary is as OpenDiag Pro needs it. */
export function fuseProblems(bin: Uint8Array): string[] {
  const now = readFuses(bin);
  const out: string[] = [];
  for (const [n, w] of Object.entries(WANTED) as [FuseName, boolean][]) if (now[n] !== (w ? "on" : "off")) out.push(`${n} is ${now[n]}, wanted ${w ? "on" : "off"}`);
  return out;
}

export const FRAMEWORK_BINARY = ["Contents", "Frameworks", "Electron Framework.framework", "Versions", "A", "Electron Framework"] as const;
