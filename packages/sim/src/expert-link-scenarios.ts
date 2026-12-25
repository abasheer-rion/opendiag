/**
 * Scenarios for the Expert Link screen and the Verbau scan table (slices 2 and 3).
 *
 * The link scenarios run the real ENET link against the fake gateway on 127.0.0.1, because the counters, the clock and the
 * drop handling are the link's own. Only the wait for a silent address is shortened, so a connect takes seconds and not a
 * minute. The scan scenarios run on the pretend car. Nothing here has touched a real car.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENET_EXCLUDED, EnetLink, startSimHsfzServer } from "../../core/src/index.ts";
import type { DiagTransport, SimFault, SimHsfzServer } from "../../core/src/index.ts";
import { proCar } from "../../core/src/pro/index.ts";
import { ProSession } from "../../desktop/src/pro/session.ts";
import { diagFactFrom, linkTiming, linkVerdict, verdictIn } from "../../desktop/pro-ui/src/expert/link-rules.ts";
import type { Timing } from "../../desktop/pro-ui/src/expert/link-rules.ts";
import { buildScanRows, checklistVerdict } from "../../desktop/pro-ui/src/expert/scan-rules.ts";
import { buildTree, findNode } from "../../desktop/pro-ui/src/expert/model.ts";
import type { Vehicle } from "../../desktop/pro-ui/src/bridge.ts";
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";

/** The real link, with the wait for a silent scan address cut to a few milliseconds. Every other request keeps its own wait. */
class FastLink extends EnetLink {
  override noReconnect(): DiagTransport {
    const t = super.noReconnect();
    return { name: t.name, open: () => t.open(), close: () => t.close(), request: (a, d, ms) => t.request(a, d, ms === 300 ? 10 : ms) };
  }
}

interface Rig {
  s: ProSession;
  srv: SimHsfzServer;
  dir: string;
  /** From now on, the gateway applies this to every request. */
  fault: { now: ((n: number, target: number) => SimFault | undefined) | undefined };
  cleanup: () => Promise<void>;
}

async function enetRig(o: { singleClient?: boolean } = {}): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), "opendiag-link-"));
  const fault: Rig["fault"] = { now: undefined };
  const srv = await startSimHsfzServer(proCar().car, { ...(o.singleClient ? { singleClient: true } : {}), fault: (n, target) => fault.now?.(n, target) });
  const s = new ProSession(dir, { openCar: (host, port, c) => new FastLink({ host, ...(port === undefined ? {} : { port }), ...(c ? { tester: c.tester, ...c.link } : {}), drainMs: 0 }) });
  return {
    s,
    srv,
    dir,
    fault,
    cleanup: async () => {
      s.close();
      await s.connect("sim").catch(() => undefined);
      await srv.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const carLink = (s: ProSession) => (s as unknown as { carLink: EnetLink | undefined }).carLink;

/**
 * Open the real link with our own timing, read through it, and check the numbers on the screen are the link's own:
 * counters count, bytes add up, the verdict reads green, and the settings the link holds are the ones we asked for.
 * Anything but the default way in keeps the connection read only.
 */
export async function expertLinkCounters(): Promise<ScenarioResult> {
  const r = result("expert link: counters, settings and the read-only rule on a real ENET link");
  const x = await enetRig();
  try {
    const timing: Timing = { testerPresentMs: 1500, s3Ms: 5000, p2Ms: 50, p2StarMs: 1000, pendingLimit: 5, deadlineMs: 20_000, connectTimeoutMs: 4000, backoffMs: [250, 500] };
    await x.s.connect("enet", "127.0.0.1", x.srv.port, { timing });
    r.runs++;
    const info = x.s.linkInfo();
    const st = info.stats;
    if (info.kind !== "enet" || info.state !== "ready") r.problems.push(`state ${info.kind}/${info.state}, wanted enet/ready`);
    if (!st || st.requests === 0 || st.responses === 0 || st.acks === 0) r.problems.push("the counters did not count the connect scan");
    else if (st.txBytes === 0 || st.rxBytes === 0) r.problems.push("no bytes counted");
    else if (st.txBytes < st.requests * 9) r.problems.push(`${st.txBytes} bytes sent for ${st.requests} requests: a frame is at least 9 bytes`);
    const held = carLink(x.s)?.timing;
    const want = linkTiming(timing);
    if (!held || held.testerPresentMs !== want.testerPresentMs || held.pendingWaitMs !== want.pendingWaitMs || held.maxPending !== want.maxPending || held.deadlineMs !== want.deadlineMs) r.problems.push("the link does not hold the timing the screen sent");
    if (!info.readOnly.some((m) => /custom port/.test(m)) || !info.readOnly.some((m) => /non-default timing/.test(m))) r.problems.push(`read-only reasons missing: ${info.readOnly.join("; ")}`);
    const v = linkVerdict(verdictIn(info));
    // The read-only backup taken at connect may ask a module for a block it does not hold. That reply (out of range) is routine and the verdict keeps its green tone.
    if (!/^LINK OK \/ TRANSPORT OK \/ DIAG (OK|-|NEG [0-9A-Fa-fx]+ [0-9A-Fa-fx]+ requestOutOfRange)/.test(v.line) || v.tone !== "ok") r.problems.push(`verdict is ${v.line} (${v.tone})`);
    let refused = "";
    try {
      x.s.setRealCar(true, true);
    } catch (e) {
      refused = e instanceof Error ? e.message : "";
    }
    if (!/read only/.test(refused)) r.problems.push(`Real car mode was not refused on a custom port and timing: "${refused}"`);
    if (x.s.status().realCarMode) r.problems.push("Real car mode is on");
    r.notes.push(`${st?.requests} requests, ${st?.txBytes} B out, ${st?.rxBytes} B in, ${v.line}`);

    // Latency: a slow gateway shows in the counters, in the log and in the verdict's neighbours.
    x.fault.now = () => ({ delayMs: 80 });
    await x.s.faults(0x12);
    x.fault.now = undefined;
    const slow = x.s.linkInfo().stats;
    const logged = x.s.logRead(0).entries.filter((e) => e.dir === "rx" && (e.ms ?? 0) >= 70);
    if (!slow || slow.maxMs < 70) r.problems.push(`a delayed answer left max at ${slow?.maxMs} ms`);
    if (!logged.length) r.problems.push("the slow answer is not in the log with its time");
    r.notes.push(`slow answer: max ${slow?.maxMs} ms, ${logged.length} slow rows in the log`);

    // A pending storm bigger than our limit stops at the limit and is reported as no answer.
    x.fault.now = () => ({ pending: 30 });
    const m = await x.s.faults(0x12);
    x.fault.now = undefined;
    if (m.answered) r.problems.push("a module that said wait 30 times was read anyway, past the limit of 5");
    const after = x.s.linkInfo();
    if ((after.stats?.pendingFrames ?? 0) < 5) r.problems.push("pending frames were not counted");
    if (after.diag.kind !== "no-answer") r.problems.push(`last diag is ${after.diag.kind}, wanted no-answer`);
    r.notes.push(`pending storm: ${after.stats?.pendingFrames} pending, diag ${after.diag.kind} ${after.diag.target?.toString(16)}`);
    // The frame log also tells the verdict mapper the same thing.
    const fact = diagFactFrom(x.s.frames.all(), new Set([0x12]));
    if (fact.kind === "none") r.problems.push("the verdict mapper found no diagnostic exchange in the log");
  } finally {
    await x.cleanup();
  }
  return r;
}

/** The gateway drops the connection. The screen says so, nothing reconnects by itself, and a new connect starts clean and read only again. */
export async function expertLinkDropAndReconnect(): Promise<ScenarioResult> {
  const r = result("expert link: a dropped link is shown as lost and never reconnects by itself");
  const x = await enetRig();
  try {
    await x.s.connect("enet", "127.0.0.1", x.srv.port);
    r.runs++;
    x.fault.now = () => "drop";
    await x.s.faults(0x12).catch(() => undefined);
    x.fault.now = undefined;
    await wait(30);
    const info = x.s.linkInfo();
    const v = linkVerdict(verdictIn(info));
    r.notes.push(`${info.state}, ${v.line}, drops ${info.stats?.linkDrops}, reconnects ${info.stats?.reconnects}`);
    if (info.state === "ready") r.problems.push("the link still says ready after the gateway closed it");
    if (v.tone !== "alert" && v.tone !== "warn") r.problems.push(`the verdict is ${v.tone}: ${v.line}`);
    if ((info.stats?.reconnects ?? 0) !== 0) r.problems.push("the link reconnected by itself");
    if (!/LINK (LOST|DEGRADED|CLOSED)/.test(v.line)) r.problems.push(`the verdict does not name the link layer: ${v.line}`);
    await x.s.connect("enet", "127.0.0.1", x.srv.port);
    const again = x.s.linkInfo();
    if (again.state !== "ready" || (again.stats?.requests ?? 0) === 0) r.problems.push(`after connecting again: ${again.state}`);
    if (x.s.status().realCarMode) r.problems.push("Real car mode survived a new connection");
    if (!again.readOnly.some((m) => /custom port/.test(m))) r.problems.push("the read-only check was not made again on the new connection");
    r.runs++;
  } finally {
    await x.cleanup();
  }
  return r;
}

/** Another tester holds the gateway's one slot. Connect fails with words, nothing is left open, and it works once the slot is free. */
export async function expertLinkGatewayBusy(): Promise<ScenarioResult> {
  const r = result("expert link: a busy gateway turns the connect away and leaves nothing open");
  const x = await enetRig({ singleClient: true });
  const other = new EnetLink({ host: "127.0.0.1", port: x.srv.port });
  try {
    await other.open();
    r.runs++;
    let said = "";
    try {
      await x.s.connect("enet", "127.0.0.1", x.srv.port);
    } catch (e) {
      said = e instanceof Error ? e.message : "";
    }
    if (!said) r.problems.push("connect to a busy gateway did not fail");
    // A refused connect leaves the session where it was: on the pretend car, with no socket held.
    const info = x.s.linkInfo();
    if (info.kind !== "sim") r.problems.push(`after the refusal the screen says ${info.kind}`);
    if (carLink(x.s) !== undefined) r.problems.push("a refused connect left a link open");
    if (x.s.status().stage !== "simulator") r.problems.push("a refused connect moved the session to a real car");
    r.notes.push(`refused with: ${said.slice(0, 60)}`);
    await other.close();
    await wait(30);
    await x.s.connect("enet", "127.0.0.1", x.srv.port);
    if (x.s.linkInfo().state !== "ready") r.problems.push("connect did not work once the slot was free");
    r.runs++;
  } finally {
    await other.close().catch(() => undefined);
    await x.cleanup();
  }
  return r;
}

/* ------------------------------------------------------------------ the scan table */

function vehicleOf(v: Awaited<ReturnType<ProSession["vehicle"]>>): Vehicle {
  return v as unknown as Vehicle;
}

/** A module that is on the table and not on the car: its row says SILENT, the tree puts it in the no-answer group, and a check counts it unknown. */
export async function expertScanMissingModule(): Promise<ScenarioResult> {
  const r = result("expert scan: a missing module is a SILENT row, in the tree, and unknown to a check");
  const x = rig();
  try {
    x.s.pc.car.ecus.delete(0x18);
    const before = JSON.stringify(await x.s.checks());
    const reply = await x.s.scanRead();
    r.runs++;
    const rows = buildScanRows(reply.known, reply.results, reply.excluded);
    const row = rows.find((q) => q.address === 0x18);
    if (!row) r.problems.push("no row for 0x18 although the table knows it");
    else {
      if (row.status !== "SILENT") r.problems.push(`0x18 is ${row.status}, wanted SILENT`);
      if (checklistVerdict(row) !== "unknown") r.problems.push("a silent module counts as clean for a check");
    }
    if (!rows.some((q) => q.status === "OK" && q.address === 0x12)) r.problems.push("the engine computer is not an OK row");
    const tree = buildTree(vehicleOf(await x.s.vehicle()), rows);
    const n = findNode(tree, "mod:18");
    if (!n || n.note !== "silent") r.problems.push("0x18 is not in the tree as silent");
    if (n && (n.children?.length ?? 0) !== 0) r.problems.push("a silent module has panes to open");
    // The scan table is for the owner's eyes: it changes nothing a check reads.
    if (JSON.stringify(await x.s.checks()) !== before) r.problems.push("making a scan table changed the check results");
    r.notes.push(`${rows.length} rows, ${rows.filter((q) => q.status === "OK").length} OK, ${rows.filter((q) => q.status === "SILENT").length} silent`);
  } finally {
    x.cleanup();
  }
  return r;
}

/** A module that is fitted and does not answer (asleep, off): the same SILENT row, never an empty fault list. */
export async function expertScanSilentModule(): Promise<ScenarioResult> {
  const r = result("expert scan: a fitted module that stays silent is SILENT, and the SKIP rows are never sent to");
  const x = rig();
  try {
    x.s.pc.car.ecus.get(0x12)!.faults.offline = true;
    const reply = await x.s.scanRead();
    r.runs++;
    const rows = buildScanRows(reply.known, reply.results, reply.excluded);
    const dme = rows.find((q) => q.address === 0x12);
    if (dme?.status !== "SILENT") r.problems.push(`the silent engine computer is ${dme?.status}`);
    if (dme && (dme.sw || dme.hw)) r.problems.push("a silent module has software text");
    const skip = rows.filter((q) => q.status === "SKIP");
    if (!skip.some((q) => q.hex === "0xDF") || !skip.some((q) => q.hex === "0xF0-0xFF" && q.span === 16)) r.problems.push("the SKIP rows for the broadcast and the tester block are missing");
    if (skip.some((q) => checklistVerdict(q) !== "unknown")) r.problems.push("a skipped row can count as clean");
    const sent = new Set(x.s.frames.all().filter((e) => e.dir === "tx" && e.target !== null).map((e) => e.target as number));
    for (const a of ENET_EXCLUDED) if (sent.has(a)) r.problems.push(`a frame went to the reserved address 0x${a.toString(16)}`);
    if (x.s.frames.all().some((e) => e.changes)) r.problems.push("a scan sent a frame that changes the car");
    r.notes.push(`${rows.length} rows, ${skip.length} skip rows`);
  } finally {
    x.cleanup();
  }
  return r;
}

export const expertLinkScenarios = { expertLinkCounters, expertLinkDropAndReconnect, expertLinkGatewayBusy, expertScanMissingModule, expertScanSilentModule };
