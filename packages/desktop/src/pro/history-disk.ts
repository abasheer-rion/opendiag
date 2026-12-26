import { constants as fsConstants, closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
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

  /** A private temporary file, flushed, then linked into place: the link fails if the name is taken, so a record is never replaced. */
  writeNew(name: string, text: string): boolean {
    if (!/^[\w.-]+$/.test(name) || name.includes("..")) throw new Error("bad history file name");
    const path = join(this.dir, name);
    const tmp = `${path}.new-${process.pid}-${Math.random().toString(36).slice(2)}`;
    const fd = openSync(tmp, "wx", 0o600);
    try {
      writeAll(fd, Buffer.from(text, "utf8"));
      fsyncSync(fd);
    } catch (e) {
      closeSync(fd);
      unlinkSync(tmp);
      throw e;
    }
    closeSync(fd);
    try {
      linkSync(tmp, path);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw e;
    } finally {
      unlinkSync(tmp);
    }
  }
}

/** Writes every byte. One write call may take only part of a large buffer. */
function writeAll(fd: number, bytes: Uint8Array): void {
  let off = 0;
  while (off < bytes.length) {
    const n = writeSync(fd, bytes, off, bytes.length - off);
    if (n <= 0) throw new Error("the disk took no more bytes");
    off += n;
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
  // A link in place of the file could point anywhere. Refused, never followed.
  try {
    if (lstatSync(abs).isSymbolicLink()) return "That is a shortcut (a symbolic link), not a file. Pick a real file or a new name.";
  } catch {
    // Not there yet: a new file.
  }
  for (const d of protectedDirs) {
    let real = resolve(d);
    try {
      real = realpathSync(d);
    } catch {
      // A folder that does not exist yet is still protected by its name.
    }
    // The disk on a Mac or a PC ignores letter case, so the names are compared without it. Stricter than needed on other systems, never looser.
    const t = target.toLowerCase();
    const r = real.toLowerCase();
    if (t === r || t.startsWith(r + sep)) return "Pick a place outside the app's own folders. The backup file must not sit in the folder it is a backup of.";
  }
  try {
    if (lstatSync(target).isSymbolicLink()) return "That name is a shortcut to somewhere else, so nothing is written there.";
  } catch {
    // Does not exist yet: fine.
  }
  return undefined;
}

/**
 * Writes bytes whole or not at all: a private temporary file, every byte written, flushed, then linked into place with mode 600.
 * The link fails if the name is taken, even if the file appeared a moment ago, so a file that is already there is never replaced.
 * The temporary file is removed on any failure.
 */
export function writeNewFile(path: string, bytes: Uint8Array): void {
  const abs = resolve(path);
  if (existsSync(abs)) throw new Error("A file with that name is already there. Pick a new name; nothing was replaced.");
  const tmp = `${abs}.part-${process.pid}-${Date.now()}`;
  mkdirSync(dirname(abs), { recursive: true });
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeAll(fd, bytes);
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    unlinkSync(tmp);
    throw e;
  }
  closeSync(fd);
  try {
    linkSync(tmp, abs);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Error("A file with that name is already there. Pick a new name; nothing was replaced.");
    throw e;
  } finally {
    unlinkSync(tmp);
  }
}

/** Reads a file of at most `MAX_FILE_BYTES`. The size is taken from the open file and the read stops at the limit, so a file that grows meanwhile cannot fill memory. */
export function readCapped(path: string): Buffer {
  const abs = resolve(path);
  // O_NOFOLLOW: the last part of the path may not be a symbolic link.
  const fd = openSync(abs, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error("That is not a file.");
    if (st.size > MAX_FILE_BYTES) throw new Error("That file is larger than a backup file can be.");
    const buf = Buffer.alloc(Math.min(st.size, MAX_FILE_BYTES) + 1);
    let n = 0;
    for (;;) {
      const got = readSync(fd, buf, n, buf.length - n, null);
      if (got === 0) break;
      n += got;
      if (n > MAX_FILE_BYTES || n === buf.length) break;
    }
    if (n > st.size || n > MAX_FILE_BYTES) throw new Error("That file changed while it was being read, or is larger than a backup file can be.");
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}
