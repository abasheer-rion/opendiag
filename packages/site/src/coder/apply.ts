// The one way settings change on the simulated car: check, back up, check the backup, write,
// read back. Any failure after writing starts puts the backup back.
import { byModule, type Car } from "./car.ts";
import { validValue, type Values } from "./catalogue.ts";
import { isBackup, makeBackup, type Backup, type BackupStore } from "./backups.ts";

export type StepId = "backup" | "check" | "write" | "verify" | "restore";

export const STEP_LABEL: Record<StepId, string> = {
  backup: "Making a backup",
  check: "Checking the backup",
  write: "Writing",
  verify: "Reading back",
  restore: "Putting old values back",
};

export type Result =
  | { status: "done"; backup: Backup }
  | { status: "unchanged" }
  /** Nothing was written. `backup` is set when only saving it failed. */
  | { status: "stopped"; reason: string; backup?: Backup }
  | { status: "restored"; reason: string; backup: Backup }
  | { status: "not-restored"; reason: string; backup: Backup };

export const MIN_VOLTS = 12.5;
export const UNSAVED = "This browser cannot save the backup.";

const same = (a: Values, b: Values) => Object.keys({ ...a, ...b }).every((k) => a[k] === b[k]);
const why = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export async function applyChanges(opts: {
  car: Car;
  store: BackupStore;
  changes: Values;
  label: string;
  /** Write even though the backup could not be saved, once the user has their own copy. */
  allowUnsaved?: boolean;
  onStep?: (s: StepId) => void | Promise<void>;
}): Promise<Result> {
  const { car, store, changes, label } = opts;
  const step = async (s: StepId) => void (await opts.onStep?.(s));
  let before: Record<string, number>;
  let backup: Backup;
  let patch: Record<string, number>;

  try {
    if (!Object.entries(changes).every(([id, v]) => validValue(id, v))) return { status: "stopped", reason: "That change is not offered." };
    if (car.volts() < MIN_VOLTS) return { status: "stopped", reason: `Battery is below ${MIN_VOLTS} V.` };
    await step("backup");
    before = await car.read();
    if (!same(before, await car.read())) return { status: "stopped", reason: "The car answered differently twice." };
    patch = Object.fromEntries(Object.entries(changes).filter(([id, v]) => before[id] !== v));
    if (Object.keys(patch).length === 0) return { status: "unchanged" };
    const made = makeBackup(before, label);
    store.add(made);
    await step("check");
    const stored = store.get(made.id);
    if (!stored || !isBackup(stored) || !same(stored.values, before)) return { status: "stopped", reason: "The backup did not check out." };
    backup = stored;
    if (!store.persisted() && !opts.allowUnsaved) return { status: "stopped", reason: UNSAVED, backup };
  } catch (e) {
    return { status: "stopped", reason: why(e) };
  }

  try {
    await step("write");
    for (const part of byModule(patch)) await car.write(part);
    await step("verify");
    if (!same(await car.read(), { ...before, ...patch })) throw new Error("The car did not keep the new values.");
    return { status: "done", backup };
  } catch (e) {
    const reason = why(e);
    try {
      await step("restore");
    } catch {
      // A screen problem must not stop the restore.
    }
    const old = Object.fromEntries(Object.keys(patch).map((id) => [id, backup.values[id]!]));
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await car.reconnect();
        for (const part of byModule(old)) await car.write(part);
        if (same(await car.read(), backup.values)) return { status: "restored", reason, backup };
      } catch {
        // try again
      }
    }
    return { status: "not-restored", reason, backup };
  }
}

/** The changes that take the car back to a backup. */
export function restoreChanges(current: Values, backup: Backup): Record<string, number> {
  return Object.fromEntries(Object.entries(backup.values).filter(([id, v]) => current[id] !== v));
}
