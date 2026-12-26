import { chmodSync, closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { LOG_CAP_BYTES } from "../../../core/src/pro/index.ts";
import type { LogStorage } from "../../../core/src/pro/index.ts";

const NAME = /^[\w.-]+\.odlog$/;
/** The most a file may hold and still be read: one session at its limit, and room for a footer. Anything bigger is not one of ours. */
const READ_MAX = LOG_CAP_BYTES + 1024 * 1024;
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

/**
 * Where the log sessions live: one folder, mode 700, files mode 600. A session is created whole and exclusive (a private temporary
 * file, flushed, then linked into place, so a half-made file never has the final name), and after that only ever appended to.
 * Nothing here deletes, renames or rewrites a file.
 */
export class DiskLogStorage implements LogStorage {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  private path(name: string): string {
    if (!NAME.test(name) || name.includes("..")) throw new Error("bad log file name");
    return join(this.dir, name);
  }
  createNew(name: string, text: string): boolean {
    const path = this.path(name);
    const tmp = `${path}.new-${process.pid}-${Math.random().toString(36).slice(2)}`;
    const fd = openSync(tmp, "wx", 0o600);
    try {
      writeSync(fd, text);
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
  append(name: string, text: string): void {
    // Write-only and append-only, and without O_CREAT: the file must already exist, so appending can never make a session without its header.
    const fd = openSync(this.path(name), constants.O_WRONLY | constants.O_APPEND | NOFOLLOW);
    try {
      let off = 0;
      const buf = Buffer.from(text, "utf8");
      while (off < buf.length) {
        const n = writeSync(fd, buf, off, buf.length - off);
        if (n <= 0) throw new Error("the disk took no more bytes");
        off += n;
      }
    } finally {
      closeSync(fd);
    }
  }
  /** A plain file only: a link, a pipe or a device with a session's name is not read, and nothing past the size limit is read. */
  read(name: string): string | undefined {
    let fd: number | undefined;
    try {
      fd = openSync(this.path(name), constants.O_RDONLY | NOFOLLOW | (constants.O_NONBLOCK ?? 0));
      const st = fstatSync(fd);
      if (!st.isFile() || st.size > READ_MAX) return undefined;
      const buf = Buffer.alloc(st.size);
      let off = 0;
      while (off < buf.length) {
        const n = readSync(fd, buf, off, buf.length - off, off);
        if (n <= 0) break;
        off += n;
      }
      return buf.toString("utf8", 0, off);
    } catch {
      return undefined;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  names(): string[] {
    try {
      return readdirSync(this.dir).filter((n) => NAME.test(n) && this.bytes(n) !== undefined).sort();
    } catch {
      return [];
    }
  }
  /** The size of a plain file. A link, a pipe, a device or a folder with a session's name is not a recording and has no size here. */
  bytes(name: string): number | undefined {
    try {
      const st = lstatSync(this.path(name));
      return st.isFile() ? st.size : undefined;
    } catch {
      return undefined;
    }
  }
  sync(name: string): void {
    const fd = openSync(this.path(name), "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
}
