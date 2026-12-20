import { sha256Hex } from "../backup.ts";
import type { VaultStorage } from "./vault.ts";

/**
 * A second copy of every saved copy, in a different folder from the vault. The vault is one folder
 * with one chain of files: if that folder is damaged or moved, the copy that could put a module back
 * goes with it. This keeps plain files elsewhere, each one written whole, read back and compared
 * before the job goes on. It is written and never deleted by the app, and nothing reads it during a
 * job: it is for the owner, and for a person helping them, when the vault cannot be trusted.
 */
export class MirrorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MirrorError";
  }
}

export interface MirrorFile {
  schema: 1;
  kind: string;
  label: string;
  vin: string | null;
  created: string;
  payloadSha256: string;
  payload: unknown;
}

const stamp = (d: Date): string => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const safe = (s: string): string => s.replace(/[^\w.-]+/g, "-").slice(0, 40);

export class BackupMirror {
  private readonly store: VaultStorage;
  private readonly now: () => Date;
  constructor(store: VaultStorage, now: () => Date = () => new Date()) {
    this.store = store;
    this.now = now;
  }

  /** Writes one file, reads it back and compares. Throws plain words if either fails. Returns the file name. */
  async save(kind: string, label: string, vin: string | null, payload: unknown): Promise<string> {
    const payloadSha256 = await sha256Hex(new TextEncoder().encode(JSON.stringify(payload)));
    const file: MirrorFile = { schema: 1, kind, label, vin, created: this.now().toISOString(), payloadSha256, payload };
    const text = JSON.stringify(file, null, 2);
    let name = `${stamp(this.now())}-${safe(kind)}-${payloadSha256.slice(0, 12)}.json`;
    // Never overwrite: two saves of the same thing in one second get their own file.
    for (let i = 2; this.store.read(name) !== undefined; i++) name = `${stamp(this.now())}-${safe(kind)}-${payloadSha256.slice(0, 12)}-${i}.json`;
    try {
      this.store.write(name, text);
    } catch (e) {
      throw new MirrorError(`The extra copy could not be saved (${e instanceof Error ? e.message : String(e)}). Nothing was changed on the car.`);
    }
    if (this.store.read(name) !== text) throw new MirrorError("The extra copy did not read back the same. Nothing was changed on the car.");
    return name;
  }

  /** Is there a file here for exactly this payload, and does it still read back whole? Reads only. */
  async holds(kind: string, payload: unknown): Promise<boolean> {
    const sha = await sha256Hex(new TextEncoder().encode(JSON.stringify(payload)));
    for (const name of this.store.names().filter((n) => n.endsWith(".json") && n.includes(`-${safe(kind)}-${sha.slice(0, 12)}`))) {
      try {
        const f = JSON.parse(this.store.read(name) ?? "") as MirrorFile;
        if (f.payloadSha256 === sha && (await sha256Hex(new TextEncoder().encode(JSON.stringify(f.payload)))) === sha) return true;
      } catch {
        // A damaged file does not count.
      }
    }
    return false;
  }

  /** Every copy this folder holds, with a flag for any whose contents no longer match their hash. */
  async list(): Promise<{ name: string; ok: boolean }[]> {
    const out: { name: string; ok: boolean }[] = [];
    for (const name of this.store.names().filter((n) => n.endsWith(".json"))) {
      try {
        const f = JSON.parse(this.store.read(name) ?? "") as MirrorFile;
        out.push({ name, ok: (await sha256Hex(new TextEncoder().encode(JSON.stringify(f.payload)))) === f.payloadSha256 });
      } catch {
        out.push({ name, ok: false });
      }
    }
    return out;
  }
}
