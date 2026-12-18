import { chmodSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite } from "../../../core/src/store.ts";
import type { VaultStorage } from "../../../core/src/pro/index.ts";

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
}
