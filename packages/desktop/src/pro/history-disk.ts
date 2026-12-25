import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { DiskStorage } from "./disk.ts";
import type { HistoryStorage } from "../../../core/src/pro/index.ts";

/** One folder of car history on disk: the vault's folder rules (mode 700, files written whole), plus a move-aside that never overwrites. */
export class DiskHistoryStorage extends DiskStorage implements HistoryStorage {
  rename(from: string, to: string): void {
    const ok = /^[\w.-]+$/;
    if (!ok.test(from) || !ok.test(to) || from.includes("..") || to.includes("..")) throw new Error("bad history file name");
    const target = join(this.dir, to);
    if (existsSync(target)) throw new Error("a file with that name is already there");
    renameSync(join(this.dir, from), target);
  }
}

/** Largest backup file the app will read. The archive code checks the same limit again. */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;

/**
 * Why a place the owner picked is not allowed for a backup file: inside the app's own data (the vault, the history, the second copy).
 * Compared on real paths, so a link or a `..` cannot reach inside. Undefined means it is fine.
 */
export function refusedPlace(path: string, protectedDirs: readonly string[]): string | undefined {
  if (typeof path !== "string" || path.length === 0 || path.length > 1024 || path.includes("\0")) return "That is not a usable place to save.";
  const abs = resolve(path);
  let parent: string;
  try {
    parent = realpathSync(dirname(abs));
  } catch {
    return "The folder to save into does not exist.";
  }
  const target = join(parent, basename(abs));
  for (const d of protectedDirs) {
    let real = resolve(d);
    try {
      real = realpathSync(d);
    } catch {
      // A folder that does not exist yet is still protected by its name.
    }
    if (target === real || target.startsWith(real + sep)) return "Pick a place outside the app's own folders. The backup file must not sit in the folder it is a backup of.";
  }
  try {
    if (lstatSync(target).isSymbolicLink()) return "That name is a shortcut to somewhere else, so nothing is written there.";
  } catch {
    // Does not exist yet: fine.
  }
  return undefined;
}

/** Writes bytes whole or not at all: a private temporary file, flushed, then renamed into place, mode 600. Never replaces a file that is already there. */
export function writeNewFile(path: string, bytes: Uint8Array): void {
  const abs = resolve(path);
  if (existsSync(abs)) throw new Error("A file with that name is already there. Pick a new name; nothing was replaced.");
  const tmp = `${abs}.part-${process.pid}-${Date.now()}`;
  mkdirSync(dirname(abs), { recursive: true });
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmp, abs);
  } catch (e) {
    unlinkSync(tmp);
    throw e;
  }
}

export function readCapped(path: string): Buffer {
  const abs = resolve(path);
  const st = statSync(abs);
  if (!st.isFile()) throw new Error("That is not a file.");
  if (st.size > MAX_FILE_BYTES) throw new Error("That file is larger than a backup file can be.");
  return readFileSync(abs);
}
