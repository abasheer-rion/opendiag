import { chmodSync, closeSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, statfsSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite } from "../../../core/src/store.ts";
import type { LeaseStorage, VaultStorage } from "../../../core/src/pro/index.ts";

/** Vault files on disk: one folder, mode 700, files written whole or not at all. Never deleted by the app. */
export class DiskStorage implements VaultStorage {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  names(): string[] {
    return readdirSync(this.dir).sort();
  }
  read(name: string): string | undefined {
    try {
      return readFileSync(join(this.dir, name), "utf8");
    } catch {
      return undefined;
    }
  }
  write(name: string, text: string): void {
    if (!/^[\w.-]+$/.test(name) || name.includes("..")) throw new Error("bad vault file name");
    atomicWrite(join(this.dir, name), text);
  }
  /** Can a file be written here, and how much room is left? One small file is rewritten in place, so nothing is ever deleted. */
  probe(): { writable: boolean; freeBytes?: number } {
    let writable = true;
    try {
      writeFileSync(join(this.dir, "probe.tmp"), "ok", { mode: 0o600 });
    } catch {
      writable = false;
    }
    try {
      const f = statfsSync(this.dir);
      return { writable, freeBytes: Number(f.bavail) * Number(f.bsize) };
    } catch {
      return { writable };
    }
  }
}

const LEASE_NAME = /^[\w.-]+$/;

/**
 * Lease files for the car lock, kept in the vault folder. Created whole and exclusive (written to a
 * private temporary file, then linked into place, so a reader never sees half a lease), mode 600.
 * The vault reader ignores these names, so they never look like saved copies.
 */
export class DiskLeaseStorage implements LeaseStorage {
  readonly dir: string;
  private readonly clock: () => number;
  constructor(dir: string, clock: () => number = Date.now) {
    this.dir = dir;
    this.clock = clock;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  private path(name: string): string {
    if (!LEASE_NAME.test(name) || name.includes("..")) throw new Error("bad lock file name");
    return join(this.dir, name);
  }
  create(name: string, text: string): boolean {
    const path = this.path(name);
    const tmp = `${path}.new-${process.pid}-${Math.random().toString(36).slice(2)}`;
    const fd = openSync(tmp, "wx", 0o600);
    try {
      writeSync(fd, text);
    } finally {
      closeSync(fd);
    }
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
  read(name: string): string | undefined {
    try {
      return readFileSync(this.path(name), "utf8");
    } catch {
      return undefined;
    }
  }
  replace(name: string, text: string): void {
    atomicWrite(this.path(name), text);
  }
  remove(name: string): void {
    try {
      unlinkSync(this.path(name));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  ageMs(name: string): number | undefined {
    try {
      return Math.max(0, this.clock() - statSync(this.path(name)).mtimeMs);
    } catch {
      return undefined;
    }
  }
}

/** True while a process with this id exists. When the system will not say, it counts as alive: never steal on a guess. */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}
