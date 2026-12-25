import { test, mock } from "node:test";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault, VaultError } from "../../core/src/pro/index.ts";
import { DiskStorage } from "../src/pro/disk.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "vault-disk-"));
  dirs.push(dir);
  const store = new DiskStorage(join(dir, "v"));
  return { dir: store.dir, store, vault: new Vault(store) };
}
const good = (n: string) => ({ n, data: "x".repeat(2000) });
const only = (dir: string) => readdirSync(dir).filter((x) => /^\d{6}-/.test(x));

test("[SR-061] [H-020] a saved file is whole, private, and leaves no temporary file behind", async () => {
  const { dir, vault } = rig();
  const m = await vault.save("coding-backup", "one", "WBA00000000000001", good("a"));
  const names = readdirSync(dir).filter((n) => n !== "probe.tmp");
  assert.deepEqual(names, ["000001-coding-backup.json"]);
  assert.equal(statSync(join(dir, names[0]!)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(join(dir, names[0]!), "utf8")).id, m.id);
});

test("[SR-061] [H-020] a write that cannot finish leaves no half file and no temporary file", () => {
  const { dir, store } = rig();
  // The target name is a folder with something in it, so the final rename fails after the temporary file was written.
  mkdirSync(join(dir, "000001-coding-backup.json"));
  writeFileSync(join(dir, "000001-coding-backup.json", "keep"), "x");
  assert.throws(() => store.write("000001-coding-backup.json", "whole file"));
  assert.deepEqual(readdirSync(dir), ["000001-coding-backup.json"], "only the folder that was already there");
});

test("[SR-061] [H-020] a crash between the temporary file and the rename is ignored and does not block the next save", async () => {
  const { dir, vault } = rig();
  await vault.save("coding-backup", "one", null, good("a"));
  writeFileSync(join(dir, "000002-coding-backup.json.tmp-123-456"), '{"schema":1,"id":"half');
  const h = await vault.health();
  assert.equal(h.damaged, 0, "a leftover temporary file is not a saved copy");
  assert.equal((await vault.list()).length, 1);
  await vault.save("coding-backup", "two", null, good("b"));
  assert.equal((await vault.list()).filter((m) => m.ok).length, 2);
});

for (const [what, damage] of [
  ["torn (cut in half)", (p: string) => truncateSync(p, Math.floor(statSync(p).size / 2))],
  ["truncated to one byte", (p: string) => truncateSync(p, 1)],
  ["zero length", (p: string) => truncateSync(p, 0)],
  ["a byte flipped", (p: string) => writeFileSync(p, readFileSync(p, "utf8").replace("aaa", "bbb"))],
  ["empty object", (p: string) => writeFileSync(p, "{}")],
  ["null", (p: string) => writeFileSync(p, "null")],
] as const) {
  test(`[SR-056] [SR-060] [H-020] a vault file that is ${what} shows as bad, cannot be loaded, and stops the next save`, async () => {
    const { dir, vault } = rig();
    const m1 = await vault.save("coding-backup", "one", null, { n: 1, data: "aaa" });
    await vault.save("coding-backup", "two", null, { n: 2, data: "ccc" });
    const first = join(dir, only(dir)[0]!);
    damage(first);
    const before = readFileSync(first);
    const list = await vault.list();
    assert.equal(list.filter((x) => !x.ok).length >= 1, true, "the damage is shown, not hidden");
    assert.equal(list.length, 2);
    await assert.rejects(() => vault.load(m1.id), VaultError);
    assert.equal((await vault.health()).damaged >= 1, true);
    await assert.rejects(() => vault.save("coding-backup", "three", null, good("c")), /damaged file/);
    assert.deepEqual(readFileSync(first), before, "the damaged file was not overwritten");
    assert.equal(only(dir).length, 2, "no new file was added");
  });
}

test("[SR-056] [SR-060] [H-020] the newest file torn in half (a crash during the last save) is found and never trusted", async () => {
  const { dir, vault } = rig();
  await vault.save("coding-backup", "one", null, good("a"));
  const m2 = await vault.save("coding-change", "two", null, good("b"));
  const last = join(dir, only(dir)[1]!);
  truncateSync(last, Math.floor(statSync(last).size / 2));
  await assert.rejects(() => vault.load(m2.id));
  assert.equal(existsSync(last), true, "never deleted by the app");
});

test("[SR-061] [H-020] the file is flushed to disk before the rename, and the folder is flushed after it", () => {
  const { dir, store } = rig();
  const log: string[] = [];
  const opened = new Map<number, string>();
  const realOpen = fs.openSync;
  const realFsync = fs.fsyncSync;
  const realRename = fs.renameSync;
  mock.method(fs, "openSync", (...a: Parameters<typeof fs.openSync>) => {
    const fd = realOpen(...a);
    opened.set(fd, String(a[0]));
    return fd;
  });
  mock.method(fs, "fsyncSync", (fd: number) => {
    const p = opened.get(fd) ?? "";
    log.push(p === dir ? "fsync folder" : "fsync file");
    return realFsync(fd);
  });
  mock.method(fs, "renameSync", (a: string, b: string) => {
    log.push("rename");
    return realRename(a, b);
  });
  syncBuiltinESMExports();
  try {
    store.write("000001-coding-backup.json", "whole");
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(log, ["fsync file", "rename", "fsync folder"]);
});

test("[SR-061] [H-020] AC-13: if the folder cannot be flushed, the save fails and the caller is told, never a quiet success", async () => {
  const { dir, vault } = rig();
  const opened = new Map<number, string>();
  const realOpen = fs.openSync;
  const realFsync = fs.fsyncSync;
  mock.method(fs, "openSync", (...a: Parameters<typeof fs.openSync>) => {
    const fd = realOpen(...a);
    opened.set(fd, String(a[0]));
    return fd;
  });
  mock.method(fs, "fsyncSync", (fd: number) => {
    if (opened.get(fd) === dir) throw Object.assign(new Error("EIO: folder flush failed"), { code: "EIO" });
    return realFsync(fd);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(() => vault.save("coding-backup", "one", "WBA00000000000001", good("a")), /EIO/);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
  // The next save still works and never reuses or overwrites the file of the failed one.
  const m = await vault.save("coding-backup", "two", "WBA00000000000001", good("b"));
  assert.ok(m.ok);
  assert.equal(only(dir).length, 2, "the first file stays; the second has its own number");
});
