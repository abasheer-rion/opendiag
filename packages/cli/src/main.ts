import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import {
  DEMO_PACK,
  SIM_ORDER_DID,
  MODULE_FAMILIES,
  MODULE_NAME_NOTE,
  ClearingClient,
  DoipTransport,
  BleTransport,
  Elm327Transport,
  Recording,
  pickGauges,
  reportHtml,
  reportText,
  EnetLink,
  LinkError,
  discoverAdapters,
  findOneAdapter,
  formatDoctor,
  runDoctor,
  SimTransport,
  assertBackupShape,
  blockBytes,
  connectTcpStream,
  createBackup,
  decodeOption,
  describeModule,
  demoCar,
  demoVehicle,
  diffBackups,
  loadModules,
  formatDuration,
  parsePack,
  readOnly,
  readVehicleOrder,
  saveBackup,
  scanModules,
  scanPlan,
  suggestField,
  verifyBackupHash,
  worstCaseScanMs,
} from "../../core/src/index.ts";
import type { BlockSpec, DiagTransport, ModuleFamily, Pack } from "../../core/src/index.ts";
import { nobleLink } from "./ble-noble.ts";
import { bleScanCommand } from "./ble-cmd.ts";
import { SessionRefused, runSession } from "./session.ts";
import { collectDtcReport, explainReport, formatDtcReport } from "./dtc-cmd.ts";
import { modulesReport } from "./modules-cmd.ts";
import { backupsCommand, defaultStore, packCommand } from "./store-cmds.ts";
import { vehicleCommand } from "./vehicle-cmd.ts";
import { collectHealthReport, saveNewFile } from "./report-cmd.ts";
import { orderReadCommand, orderTextCommand, saveOrderJson } from "./order-cmd.ts";
import { runHelper } from "./helper.ts";

const HELP = `opendiag - open-source vehicle diagnostics

usage: opendiag <command> [--adapter <spec>] [--target <addr>] [--json]

commands
  find            look for ENET adapters (one discovery message per network, never a subnet scan)
          [--adapter enet:HOST]  ask one address only
  doctor [--adapter enet:HOST]
                  check the connection step by step and say what to fix (reads only)
  helper [--port N] [--origin URL]
                  local helper so the browser app can use ENET on this PC:
                  binds 127.0.0.1 only, prints a fresh pairing code, read-only.
                  --origin adds one exact web origin (self-hosted copy)
  ble-scan        list nearby Bluetooth LE devices (reads nothing from any car)
  vin             read the VIN
  vehicle         identify the car from its VIN: reads the VIN (read-only), decodes it offline
          [--vin STRING]  decode a VIN you type instead, no car needed
          [--online]      also ask NHTSA (US) for model and engine. Prints what will be sent
                          first. The serial number and check digit are never sent.
  order           read the vehicle order (the car's own list of options), read-only
          --adapter enet:HOST --target 0xNN --did 0xNNNN [--out DIR]
                          you must give the module and the identifier. No public source
                          names them, so nothing is guessed or swept. The method is
                          UNCONFIRMED. --out saves DIR/order.json (private, never overwritten).
          --adapter sim   practice run with a made-up order
          --text "STRING" decode an order text offline, no car needed [--vin STRING]
  dtc             read fault codes: exact code, hex bytes as received, status flags, meaning
          [--freeze]    also freeze frame / snapshot data (reads only)
          [--readiness] also emissions readiness monitors (information only)
          [--explain CODE]  look a code up offline, no car needed (P0301, 0301 or 030100)
          [--family E|F|G]  narrow the module name shown (enet and sim)
  clear --yes     clear fault codes (erases freeze frame data too)
  live [--count N] live engine data (OBD-II PIDs)
          [--out FILE.csv]  also save the readings (new file only; empty where nothing answered)
  report [--out FILE] [--include-vin]
                  health report: faults per module and readiness, as text, or a web page
                  when FILE ends in .html. The VIN is hidden unless you add --include-vin.
  pids            list supported OBD-II PIDs
  modules [--family E|F|G] [--address 0x12]
                  offline BMW control-unit names with sources, no car needed
  scan [--range LOW-HIGH | --quick]
                  find modules that answer a "tester present" ping
                  enet and sim: 0x00-0xEF except 0xDF (--quick: 0x10-0x7F)
                  other adapters: 0x10-0x7F
                  [--family E|F|G] narrows the module names shown (enet and sim)

capture session (one command for the research sprint, see docs/research/sprint/session-runbook.md)
  session --adapter enet:HOST --out DIR [--idle SECONDS] [--backup]
          [--range LOW-HIGH | --quick] [--family E|F|G]
          [--clear-target 0xNN --battery-volts N --yes-clear]
                                     reads only: vin, faults, pids, module scan with timing,
                                     identifiers, a second timing sample, an idle gap, and a
                                     trace. DIR must be new and outside the git repo (mode 700).
                                     --backup saves identification data for up to 5 modules.
                                     The optional clear runs once, last, on ONE module, only if
                                     the battery is 12.4 V or more, its faults are saved first,
                                     and you type CLEAR when asked.

read-only coding tools (never write to the car)
  did --target A --did 0xF190        read one data identifier
  probe --target A [--range 0xF180-0xF19F]   list readable data identifiers
  backup --target A (--did 0x3000[:LEN] ... | --pack FILE|demo) [--store DIR]
                                     save a verified, hashed copy of coding data
                                     (default store: ~/.opendiag/backups, private to you)
  backups list | verify [ID] | show ID    look after saved backups; verify checks every file
  backups export ID --out FILE [--include-serials]
                                     a copy that is safe to share: VIN replaced by a hash,
                                     serial numbers removed
  backups restore-plan ID [--current ID2] [--pack FILE|demo]
                                     DRY RUN: shows what a restore would write. Writes nothing.
  pack lint FILE [--share-alike]     check a coding pack: sources, licence, blocked topics
  pack init --from-diff DIFF.json [--did 0x3000] [--ignore 62,63] [--out FILE]
                                     start a pack entry from \`diff --json\` output
  inspect BACKUP.json --pack FILE|demo    show option values and checksum status
  diff A.json B.json [--suggest] [--ignore 62,63]
                                     show what changed between two backups
                                     (toggle ONE setting in the car's own menu between
                                     backups, then --suggest proposes the pack entry)

adapter specs
  sim                       built-in simulated car (default)
  elm:HOST[:PORT]           WiFi ELM327 adapter (default 192.168.0.10:35000)
  ble:NAME_OR_ADDRESS       Bluetooth LE adapter (OBDLink CX), read-only. UNTESTED on real hardware.
                            Needs the optional package @stoprocent/noble. Find names with: opendiag ble-scan
  enet:HOST[:PORT]          BMW ENET cable or WiFi adapter, HSFZ (default port 6801)
  enet:auto                 find the ENET adapter first (UNVERIFIED on real hardware)
  doip:HOST[:PORT]          ISO 13400 DoIP (default port 13400)
`;

interface Args {
  cmd: string;
  adapter: string;
  target?: number;
  json: boolean;
  yes: boolean;
  count: number;
  range: [number, number];
  rangeSet: boolean;
  rangeText?: string;
  quick: boolean;
  files: string[];
  dids: string[];
  did?: number;
  pack?: string;
  out?: string;
  suggest: boolean;
  ignore: number[];
  idle: number;
  backup: boolean;
  clearTargets: string[];
  batteryVolts?: string;
  yesClear: boolean;
  freeze: boolean;
  readiness: boolean;
  explain?: string;
  family?: string;
  address?: string;
  store?: string;
  current?: string;
  includeSerials: boolean;
  includeVin: boolean;
  vin?: string;
  text?: string;
  online: boolean;
  shareAlike: boolean;
  fromDiff?: string;
  helperPort?: number;
  origins: string[];
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    cmd: "", adapter: "sim", json: false, yes: false, count: 5, range: [0x10, 0x7f],
    rangeSet: false, quick: false, files: [], dids: [], suggest: false, ignore: [],
    idle: 0, backup: false, clearTargets: [], yesClear: false, freeze: false, readiness: false, includeSerials: false, includeVin: false, shareAlike: false, online: false, origins: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i] as string;
    const val = () => argv[++i] ?? "";
    if (t === "--adapter") a.adapter = val();
    else if (t === "--target") a.target = Number(val());
    else if (t === "--json") a.json = true;
    else if (t === "--yes") a.yes = true;
    else if (t === "--count") a.count = Number(val());
    else if (t === "--range") {
      a.rangeText = val();
      const [lo, hi] = a.rangeText.split("-").map(Number);
      a.range = [lo ?? 0x10, hi ?? 0x7f];
      a.rangeSet = true;
    } else if (t === "--quick") a.quick = true;
    else if (t === "--did") {
      const v = val();
      a.dids.push(v);
      a.did = Number(v.split(":")[0]);
    } else if (t === "--pack") a.pack = val();
    else if (t === "--out") a.out = val();
    else if (t === "--idle") a.idle = Number(val());
    else if (t === "--backup") a.backup = true;
    else if (t === "--clear-target") a.clearTargets.push(val());
    else if (t === "--battery-volts") a.batteryVolts = val();
    else if (t === "--yes-clear") a.yesClear = true;
    else if (t === "--freeze") a.freeze = true;
    else if (t === "--readiness") a.readiness = true;
    else if (t === "--explain") a.explain = val();
    else if (t === "--vin") a.vin = val();
    else if (t === "--text") a.text = val();
    else if (t === "--online") a.online = true;
    else if (t === "--family") a.family = val();
    else if (t === "--address") a.address = val();
    else if (t === "--store") a.store = val();
    else if (t === "--current") a.current = val();
    else if (t === "--include-serials") a.includeSerials = true;
    else if (t === "--include-vin") a.includeVin = true;
    else if (t === "--share-alike") a.shareAlike = true;
    else if (t === "--from-diff") a.fromDiff = val();
    else if (t === "--port") a.helperPort = Number(val());
    else if (t === "--origin") a.origins.push(val());
    else if (t === "--suggest") a.suggest = true;
    else if (t === "--ignore") a.ignore = val().split(",").map(Number);
    else if (!a.cmd) a.cmd = t;
    else a.files.push(t);
  }
  return a;
}

async function makeTransport(spec: string, reconnect = false): Promise<{ t: DiagTransport; kind: "obd" | "uds"; target: number }> {
  if (spec.startsWith("ble:")) {
    // Addresses contain colons, so take everything after "ble:" as one value.
    return { t: new BleTransport({ link: await nobleLink(), device: spec.slice(4) }), kind: "obd", target: 0x7e0 };
  }
  const [kind, host, port] = spec.split(":");
  const p = (d: number) => (port ? Number(port) : d);
  if (kind === "sim") {
    // sim or sim:ambient=2,welcome=1 (lets you try backup/diff by "changing a setting")
    const o = Object.fromEntries((host ?? "").split(",").filter(Boolean).map((kv) => kv.split("=")));
    const v = host === "car" ? demoCar() : demoVehicle({ ambient: Number(o.ambient ?? 1), welcome: Number(o.welcome ?? 0) });
    return { t: new SimTransport(v), kind: "obd", target: 0x12 };
  }
  if (kind === "elm") {
    const stream = await connectTcpStream(host || "192.168.0.10", p(35000));
    return { t: new Elm327Transport(stream), kind: "obd", target: 0x7e0 };
  }
  if (kind === "enet") {
    const auto = host === "auto" ? { host: "", findHost: () => findOneAdapter() } : { host: host ?? "" };
    return { t: new EnetLink({ ...auto, port: p(6801), reconnect }), kind: "uds", target: 0x12 };
  }
  if (kind === "doip") return { t: new DoipTransport({ host: host ?? "", port: p(13400) }), kind: "uds", target: 0x1000 };
  throw new Error(`unknown adapter "${spec}"`);
}

/** --range for scan and session: exactly LOW-HIGH, so a typo never widens a scan. */
function scanRange(args: Args): [number, number] | undefined {
  if (args.rangeText === undefined) return undefined;
  const m = args.rangeText.match(/^(0x[0-9a-f]+|[0-9]+)-(0x[0-9a-f]+|[0-9]+)$/i);
  if (!m) throw new Error(`bad --range "${args.rangeText}" (give LOW-HIGH, for example 0x10-0x7f)`);
  return [Number(m[1]), Number(m[2])];
}

/** --family for scan, dtc and session. Checked before anything is opened or sent. */
function familyArg(input: string | undefined): ModuleFamily | undefined {
  if (input === undefined) return undefined;
  const f = MODULE_FAMILIES.find((x) => x === input.toUpperCase());
  if (!f) throw new Error(`unknown family "${input}". Use ${MODULE_FAMILIES.join(", ")}.`);
  return f;
}

function out(args: Args, data: unknown, text: string): void {
  console.log(args.json ? JSON.stringify(data, null, 2) : text);
}

async function loadPack(spec: string): Promise<Pack> {
  if (spec === "demo") return DEMO_PACK;
  return parsePack(JSON.parse(await readFile(spec, "utf8")));
}

async function loadBackup(path: string | undefined) {
  if (!path) throw new Error("backup file required");
  const b = assertBackupShape(JSON.parse(await readFile(path, "utf8")));
  if (!(await verifyBackupHash(b))) throw new Error(`${path}: check code does not match contents (file was edited or damaged)`);
  return b;
}

async function inspect(args: Args): Promise<void> {
  const b = await loadBackup(args.files[0]);
  if (!args.pack) throw new Error("--pack FILE|demo required");
  const pack = await loadPack(args.pack);
  if (pack.simulator_only) console.log("note: this pack is simulator-only; its offsets mean nothing on a real car\n");
  const rows = [];
  for (const o of pack.coding) {
    const block = blockBytes(b, o.block.did);
    if (!block) continue;
    rows.push(decodeOption(o, block));
  }
  out(args, rows, rows.map((r) => `${r.label}: ${r.value ?? "raw " + r.raw}${r.isDefault === false ? " (changed from default)" : ""}${r.integrity ? (r.integrity.ok ? "  [checksum ok]" : "  [CHECKSUM MISMATCH]") : ""}`).join("\n") || "no options in this pack match the backup");
}

async function diff(args: Args): Promise<void> {
  const [a, b] = await Promise.all([loadBackup(args.files[0]), loadBackup(args.files[1])]);
  const res = diffBackups(a, b);
  const lines: string[] = [];
  for (const d of res) {
    const id = "0x" + d.did.toString(16);
    if (d.status === "same") lines.push(`${id}: identical`);
    else if (d.status !== "changed") lines.push(`${id}: ${d.status}`);
    else {
      lines.push(`${id}: ${d.changes.length} byte(s) changed`);
      for (const c of d.changes) lines.push(`  byte ${c.offset}: ${c.before.toString(16).padStart(2, "0")} -> ${c.after.toString(16).padStart(2, "0")}  bits ${c.bits.join(",")}`);
      if (args.suggest) {
        const f = suggestField(d.changes, args.ignore);
        lines.push(f ? `  suggested field: byte_offset ${f.byte_offset}, bit_offset ${f.bit_offset}, bit_length ${f.bit_length}` : "  no single-byte field to suggest (several bytes changed; pass --ignore for checksum bytes)");
      }
    }
  }
  out(args, res, lines.join("\n"));
}

function typedLine(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<string>((resolve) => {
    rl.once("close", () => resolve(""));
    rl.question("> ", (a) => {
      resolve(a);
      rl.close();
    });
  });
}

async function sessionCmd(args: Args): Promise<void> {
  const kind = args.adapter.split(":")[0] ?? "";
  if (kind !== "enet" && kind !== "sim") throw new Error("session needs --adapter enet:HOST (sim works for practice)");
  const host = args.adapter.split(":")[1] ?? "";
  if (kind === "enet" && !host) throw new Error("session needs --adapter enet:HOST");
  const family = familyArg(args.family);
  const { t, target } = await makeTransport(args.adapter);
  const wantsClear = args.clearTargets.length > 0 || args.batteryVolts !== undefined || args.yesClear;
  const range = scanRange(args);
  try {
    const r = await runSession({
      transport: t,
      adapter: kind,
      redact: host === "auto" ? [] : [host],
      outDir: args.out ?? "",
      target: args.target ?? target,
      family,
      idleSeconds: args.idle,
      backup: args.backup,
      quick: args.quick,
      ...(range ? { range } : {}),
      ...(wantsClear ? { clear: { targets: args.clearTargets, batteryVolts: args.batteryVolts, yes: args.yesClear } } : {}),
      confirm: typedLine,
      log: (l) => console.log(l),
    });
    console.log(`done: ${r.counts.requests} requests, ${r.counts.modules} modules, ${r.counts.errors} errors. Files are in ${args.out}`);
    if (r.stopped) process.exitCode = 1;
    else if (r.clear && !r.clear.done) process.exitCode = 2;
  } catch (e) {
    if (!(e instanceof SessionRefused)) throw e;
    console.error("refused, nothing was sent to the car:");
    for (const why of e.reasons) console.error(`  - ${why}`);
    process.exitCode = 2;
  }
}

async function vehicle(args: Args, vin: string): Promise<void> {
  process.exitCode = await vehicleCommand({
    vin,
    online: args.online,
    json: args.json,
    fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
    log: (l) => console.log(l),
    note: (l) => console.error(l),
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.cmd || args.cmd === "help") return void console.log(HELP);
  if (args.cmd === "helper") {
    if (args.helperPort !== undefined && (!Number.isInteger(args.helperPort) || args.helperPort < 1 || args.helperPort > 65535)) {
      throw new Error("--port must be a whole number from 1 to 65535");
    }
    for (const o of args.origins) {
      const u = new URL(o);
      if (u.origin !== o) throw new Error(`--origin must be an origin only, like https://example.com (got ${o})`);
    }
    return void (await runHelper({ ...(args.helperPort === undefined ? {} : { port: args.helperPort }), origins: args.origins }));
  }
  if (args.cmd === "inspect") return void (await inspect(args));
  if (args.cmd === "diff") return void (await diff(args));
  if (args.cmd === "session") return void (await sessionCmd(args));
  if (args.cmd === "vehicle" && args.vin !== undefined) return void (await vehicle(args, args.vin));
  if (args.cmd === "dtc" && args.explain !== undefined) {
    const r = explainReport(args.explain);
    out(args, r.data, r.text);
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (args.cmd === "modules") {
    const r = modulesReport(args.family, args.address);
    out(args, r.data, r.text);
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (args.cmd === "backups" || args.cmd === "pack") {
    const s = {
      sub: args.files[0] ?? "", rest: args.files.slice(1), json: args.json, includeSerials: args.includeSerials,
      shareAlike: args.shareAlike, ignore: args.ignore,
      ...(args.store ? { store: args.store } : {}),
      ...(args.out ? { out: args.out } : {}), ...(args.pack ? { pack: args.pack } : {}),
      ...(args.current ? { current: args.current } : {}), ...(args.fromDiff ? { fromDiff: args.fromDiff } : {}),
      ...(args.did !== undefined ? { did: args.did } : {}),
    };
    return void (await (args.cmd === "backups" ? backupsCommand(s) : packCommand(s)));
  }

  if (args.cmd === "find" || args.cmd === "doctor") {
    // The default adapter is the simulator, which has no network to check: look for a real one.
    const [akind, ahost, aport] = (args.adapter === "sim" ? "enet:auto" : args.adapter).split(":");
    if (akind !== "enet" || !ahost) throw new Error(`${args.cmd} takes --adapter enet:HOST or enet:auto`);
    if (args.cmd === "find") {
      const found = await discoverAdapters(ahost === "auto" ? {} : { host: ahost });
      const hint = "no ENET adapter answered. Join its WiFi, switch the ignition on, then run: opendiag doctor";
      out(args, found, found.map((f) => `enet:${f.host}${f.diagAddress === undefined ? "" : `  (diagnostic address 0x${f.diagAddress.toString(16).padStart(2, "0")})`}`).join("\n") || hint);
      if (!found.length) process.exitCode = 1;
      return;
    }
    const r = await runDoctor({ host: ahost, ...(aport ? { port: Number(aport) } : {}) });
    out(args, r, formatDoctor(r));
    if (!r.ok) process.exitCode = 1;
    return;
  }

  if (args.cmd === "ble-scan") {
    process.exitCode = await bleScanCommand({ link: await nobleLink(), json: args.json, log: (l) => console.log(l) });
    return;
  }

  // Work out the scan before connecting, so a bad --range sends nothing.
  const scheme = ["enet", "sim"].includes(args.adapter.split(":")[0] ?? "") ? "enet" : "other";
  const plan = args.cmd === "scan" ? scanPlan(scheme, { range: scanRange(args), quick: args.quick }) : undefined;

  if (args.cmd === "order" && args.text !== undefined) {
    process.exitCode = orderTextCommand({ text: args.text, vin: args.vin, json: args.json, log: (l) => console.log(l) });
    return;
  }
  if (args.cmd === "order") {
    const adapterKind = args.adapter.split(":")[0] ?? "";
    if (adapterKind !== "enet" && adapterKind !== "sim") throw new Error("order needs --adapter enet:HOST (or sim for practice), or --text STRING");
    if (adapterKind === "enet" && (args.target === undefined || args.did === undefined)) {
      throw new Error("order needs --target 0xNN and --did 0xNNNN. No public source gives them, so none is assumed. See docs/research/sprint/rd11-vehicle-order.md");
    }
  }

  // Refuse before anything is sent, so a long read is never thrown away at the end.
  if ((args.cmd === "live" || args.cmd === "report") && args.out !== undefined && existsSync(args.out)) {
    throw new Error(`${args.out} already exists. Give a new file name.`);
  }

  const family = args.cmd === "scan" || args.cmd === "dtc" ? familyArg(args.family) : undefined;

  // Only plain one-off reads may reconnect. scan, probe, backup, order and clear stop on a dropped link.
  const mayReconnect = ["vin", "vehicle", "dtc", "did", "live", "pids"].includes(args.cmd);
  const { t: rawT, kind, target: defaultTarget } = await makeTransport(args.adapter, mayReconnect);
  const READ_ONLY_CMDS = ["did", "probe", "backup", "scan", "vehicle", "order", "live", "report"];
  const t = READ_ONLY_CMDS.includes(args.cmd) ? readOnly(rawT) : rawT;
  const target = args.target ?? defaultTarget;
  await t.open();
  const c = new ClearingClient(t);
  try {
    switch (args.cmd) {
      case "did": {
        if (args.did === undefined) throw new Error("--did required");
        const d = await c.readDataByIdentifier(target, args.did);
        const text = d.every((x) => x >= 0x20 && x < 0x7f) ? ` "${Buffer.from(d).toString("ascii")}"` : "";
        out(args, { did: args.did, hex: Buffer.from(d).toString("hex"), length: d.length }, `0x${args.did.toString(16)} [${d.length}] ${Buffer.from(d).toString("hex")}${text}`);
        break;
      }
      case "probe": {
        const [lo, hi] = args.rangeSet ? args.range : [0xf180, 0xf19f];
        const found: { did: string; length: number }[] = [];
        for (let did = lo; did <= hi; did++) {
          try {
            const d = await c.readDataByIdentifier(target, did, 300);
            found.push({ did: "0x" + did.toString(16), length: d.length });
          } catch (e) {
            if (e instanceof LinkError) throw e;
            /* not readable */
          }
        }
        out(args, found, found.map((f) => `${f.did} (${f.length} bytes)`).join("\n") || "no readable data identifiers in range");
        break;
      }
      case "backup": {
        const pack = args.pack ? await loadPack(args.pack) : undefined;
        const blocks = new Map<number, BlockSpec>();
        for (const o of pack?.coding ?? []) blocks.set(o.block.did, { did: o.block.did, length: o.block.length });
        for (const s of args.dids) {
          const [d, l] = s.split(":");
          const spec: BlockSpec = { did: Number(d) };
          if (l) spec.length = Number(l);
          blocks.set(spec.did, spec);
        }
        if (!blocks.size) throw new Error("nothing to back up: give --did 0x3000[:LEN] or --pack FILE");
        const b = await createBackup(c, { target, blocks: [...blocks.values()], ...(pack ? { pack: pack.pack_id } : {}) });
        const root = args.store ?? args.out ?? defaultStore();
        const e = await saveBackup(root, b);
        out(args, { ...e, root }, `saved backup ${e.id.slice(0, 8)} in ${root}\nVIN ${b.vin ?? "unknown"}  blocks ${b.dids.length}  check ${b.sha256.slice(0, 12)}  verified by second read${e.first_seen ? "  (first backup of this module)" : ""}\nlist them with: opendiag backups list`);
        break;
      }
      case "vin": {
        const vin = kind === "obd" ? await c.readVinObd(target) : await c.readVinUds(target);
        out(args, { vin }, `VIN: ${vin}`);
        break;
      }
      case "vehicle": {
        await vehicle(args, kind === "obd" ? await c.readVinObd(target) : await c.readVinUds(target));
        break;
      }
      case "order": {
        const isSim = args.adapter.split(":")[0] === "sim";
        const r = await readVehicleOrder(t, {
          target: args.target ?? (isSim ? 0x40 : Number.NaN),
          did: args.did ?? (isSim ? SIM_ORDER_DID : Number.NaN),
        });
        process.exitCode = orderReadCommand(r, { json: args.json, log: (l) => console.log(l) });
        if (args.out !== undefined) console.error(`saved ${saveOrderJson(args.out, r)}`);
        break;
      }
      case "dtc": {
        const r = await collectDtcReport(readOnly(t), kind, target, { freeze: args.freeze, readiness: args.readiness, names: scheme === "enet" ? { family } : undefined });
        out(args, r, formatDtcReport(r));
        break;
      }
      case "clear": {
        if (!args.yes) throw new Error("clearing faults also erases freeze frame data and resets readiness; re-run with --yes");
        if (kind === "obd") await c.clearObdDtcs(target);
        else await c.clearUdsDtcs(target);
        console.log("cleared");
        break;
      }
      case "live": {
        const gauges = pickGauges([0x0c, 0x0d, 0x05, 0x04, 0x42]);
        const rec = new Recording(gauges);
        try {
          for (let i = 0; i < args.count; i++) {
            const row: Record<string, number | string> = {};
            const values = new Map<number, number>();
            for (const { pid } of gauges) {
              try {
                const v = await c.readPid(pid, target);
                if (v) {
                  row[v.name] = `${v.value} ${v.unit}`;
                  values.set(pid, v.value);
                }
              } catch (e) {
                if (e instanceof LinkError) throw e;
                /* PID not supported on this ECU */
              }
            }
            rec.add(Date.now(), values);
            out(args, row, Object.entries(row).map(([k, v]) => `${k}: ${v}`).join("  |  "));
          }
        } finally {
          // A dropped link still keeps what was read before it.
          if (args.out !== undefined && rec.rows) {
            saveNewFile(args.out, rec.toCsv());
            console.error(`saved ${rec.rows} readings to ${args.out}${rec.full ? " (full)" : ""}`);
          }
        }
        break;
      }
      case "report": {
        const r = await collectHealthReport(t, { scheme, kind, target, simulated: args.adapter.split(":")[0] === "sim" });
        const opts = { includeVin: args.includeVin };
        if (args.out === undefined) console.log(reportText(r, opts));
        else {
          saveNewFile(args.out, /\.html?$/i.test(args.out) ? reportHtml(r, opts) : reportText(r, opts));
          console.error(`saved ${args.out}${args.includeVin ? " (contains the VIN)" : ""}`);
        }
        break;
      }
      case "pids": {
        const p = await c.supportedPids(target);
        out(args, p, p.map((x) => "0x" + x.toString(16).padStart(2, "0")).join(" "));
        break;
      }
      case "scan": {
        const { addresses, skipped } = plan as NonNullable<typeof plan>;
        // Progress goes to stderr so --json output stays clean.
        console.error(`scan: ${addresses.length} addresses, at most ${formatDuration(worstCaseScanMs(addresses.length))}${skipped.length ? ` (${skipped.length} reserved addresses are never sent)` : ""}`);
        let found = 0;
        const { alive } = await scanModules(c, addresses, {
          onPing: (_a, _ms, answered, done, total) => {
            if (answered) found++;
            if (done % 32 === 0 || done === total) console.error(`scan: ${done}/${total} addresses, ${found} answered`);
          },
        });
        // Names only for one-byte ENET addresses. --json stays the plain list of addresses.
        let text = alive.map((x) => "0x" + x.toString(16).padStart(2, "0")).join(" ");
        if (scheme === "enet" && alive.length) {
          const rows = loadModules();
          const names = alive.map((x) => describeModule(x, rows, family));
          text = [text, ...names.map((n) => n.label), ...(names.some((n) => n.candidates.length) ? [MODULE_NAME_NOTE] : [])].join("\n");
        }
        out(args, alive, text || "no modules answered");
        break;
      }
      default:
        console.log(HELP);
    }
  } finally {
    await t.close();
  }
}

main().catch((e: unknown) => {
  console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
