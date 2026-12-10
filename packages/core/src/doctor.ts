import { TimeoutError } from "./util.ts";
import { EnetLink } from "./link.ts";
import { readDid, testerPresent } from "./uds.ts";
import { readOnly } from "./transport.ts";
import { discoverAdapters, localInterfaces } from "./discovery.ts";
import type { DiscoveryOptions, FoundAdapter, LocalInterface } from "./discovery.ts";
import { QUICK_RANGE } from "./scan.ts";

/** Ordered connection checks in plain words. Reads only: one identifier, then a short ping burst. */
export interface DoctorCheck {
  id: "network" | "discovery" | "port" | "read" | "latency";
  status: "ok" | "warn" | "fail" | "skip";
  text: string;
  /** One thing to try. Present on every warning and failure. */
  fix?: string;
}

export interface DoctorResult {
  ok: boolean;
  host: string | null;
  checks: DoctorCheck[];
}

export interface DoctorOptions {
  /** Adapter address. Leave out (or "auto") to find it. */
  host?: string;
  port?: number;
  interfaces?: readonly LocalInterface[];
  discover?: (o: DiscoveryOptions) => Promise<FoundAdapter[]>;
  connectTimeoutMs?: number;
  /** How long to watch a fresh connection for an immediate close. */
  settleMs?: number;
  readTimeoutMs?: number;
  burst?: number;
}

const ENGINE = 0x12;
const GATEWAY = 0x10;
const ORDER: DoctorCheck["id"][] = ["network", "discovery", "port", "read", "latency"];
const hex2 = (n: number): string => "0x" + n.toString(16).padStart(2, "0");
const BUSY_APP = "Possibly another app (for example bootmod3 or BimmerCode) is holding the adapter: close it on every phone and computer, then replug the adapter.";

export async function runDoctor(opts: DoctorOptions = {}): Promise<DoctorResult> {
  const checks: DoctorCheck[] = [];
  const manual = opts.host !== undefined && opts.host !== "auto" ? opts.host : undefined;
  let host = manual ?? null;
  const done = (): DoctorResult => {
    for (const id of ORDER) if (!checks.some((c) => c.id === id)) checks.push({ id, status: "skip", text: "not run: fix the failure above first" });
    return { ok: checks.every((c) => c.status === "ok" || c.status === "warn"), host, checks };
  };

  const interfaces = opts.interfaces ?? localInterfaces();
  if (interfaces.length === 0) {
    checks.push({ id: "network", status: "fail", text: "This computer has no network address apart from itself.", fix: "Join the adapter's WiFi (or plug in the ENET cable) and wait 30 seconds." });
    return done();
  }
  const list = interfaces.map((i) => `${i.name} ${i.address} (${i.linkLocal ? "link-local: no router gave an address" : "from a router or set by hand"})`);
  checks.push({ id: "network", status: "ok", text: list.join("; ") });

  let found: FoundAdapter[] = [];
  try {
    found = await (opts.discover ?? discoverAdapters)(manual === undefined ? { interfaces } : { host: manual });
  } catch {
    /* reported as nothing found */
  }
  if (manual === undefined && found.length !== 1) {
    checks.push({
      id: "discovery",
      status: "fail",
      text: found.length === 0 ? "No adapter answered the discovery message." : `${found.length} adapters answered: ${found.map((f) => f.host).join(", ")}.`,
      fix: found.length === 0 ? "Check you are on the adapter's WiFi with the ignition on, or give its address: --adapter enet:HOST." : "Choose one with --adapter enet:HOST.",
    });
    return done();
  }
  host = manual ?? (found[0] as FoundAdapter).host;
  checks.push(
    found.length > 0
      ? { id: "discovery", status: "ok", text: `Adapter answered at ${host}.` }
      : { id: "discovery", status: "warn", text: `${host} did not answer the discovery message. Some adapters may not (unverified).`, fix: "Carry on; if the next check fails, check the address." },
  );

  const link = new EnetLink({ host, reconnect: false, ...(opts.port === undefined ? {} : { port: opts.port }), ...(opts.connectTimeoutMs === undefined ? {} : { connectTimeoutMs: opts.connectTimeoutMs }) });
  try {
    try {
      await link.open();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (e instanceof TimeoutError) {
        checks.push({ id: "port", status: "fail", text: "The diagnostic port did not answer (timeout).", fix: "Check the address and that this computer is on the adapter's network." });
      } else if (code === "ECONNREFUSED") {
        checks.push({ id: "port", status: "fail", text: "The diagnostic port refused the connection.", fix: BUSY_APP });
      } else {
        checks.push({ id: "port", status: "fail", text: `Could not reach the adapter (${code ?? "network error"}).`, fix: "Check the address and rejoin the adapter's WiFi." });
      }
      return done();
    }
    await new Promise((r) => setTimeout(r, opts.settleMs ?? 500));
    if (link.state !== "ready") {
      checks.push({ id: "port", status: "fail", text: "The port opened and was closed again at once.", fix: BUSY_APP });
      return done();
    }
    checks.push({ id: "port", status: "ok", text: "The diagnostic port is open." });

    const t = readOnly(link);
    const named = found.find((f) => f.host === host)?.diagAddress;
    const gateway = named !== undefined && named >= QUICK_RANGE[0] && named <= QUICK_RANGE[1] ? named : GATEWAY;
    let module: number | undefined;
    try {
      for (const m of new Set([gateway, ENGINE])) {
        try {
          await t.request(m, readDid(0xf190), opts.readTimeoutMs ?? 2000);
          module = m;
          break;
        } catch (e) {
          if (!(e instanceof TimeoutError)) throw e;
        }
      }
    } catch {
      checks.push({ id: "read", status: "fail", text: "The connection closed during the first read.", fix: BUSY_APP });
      return done();
    }
    if (module === undefined) {
      checks.push({ id: "read", status: "fail", text: `No answer from module ${hex2(gateway)}${gateway === ENGINE ? "" : ` or ${hex2(ENGINE)}`}. The ignition may be off.`, fix: "Switch the ignition on (engine off), wait 30 seconds and run doctor again." });
      return done();
    }
    checks.push({ id: "read", status: "ok", text: `Module ${hex2(module)} answered a basic read.` });

    const lostLink = (): boolean => link.state === "lost";
    const count = opts.burst ?? 10;
    const times: number[] = [];
    let lost = 0;
    for (let i = 0; i < count && !lostLink(); i++) {
      const t0 = performance.now();
      try {
        await t.request(module, testerPresent(), 1000);
        times.push(performance.now() - t0);
      } catch {
        lost++;
      }
    }
    const sorted = [...times].sort((a, b) => a - b);
    const median = Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0);
    const max = Math.round(sorted[sorted.length - 1] ?? 0);
    const jitter = Math.round(times.slice(1).reduce((n, x, i) => n + Math.abs(x - (times[i] as number)), 0) / Math.max(1, times.length - 1));
    const text = `${times.length} of ${count} pings answered; typical ${median} ms, slowest ${max} ms, jitter ${jitter} ms.`;
    if (times.length === 0 || lostLink()) checks.push({ id: "latency", status: "fail", text, fix: "Move closer to the adapter, replug it and run doctor again." });
    else if (lost > 0 || median > 200 || jitter > 50) checks.push({ id: "latency", status: "warn", text, fix: "Move the laptop closer to the adapter and turn off other WiFi or VPN software." });
    else checks.push({ id: "latency", status: "ok", text });
    return done();
  } finally {
    await link.close();
  }
}

const MARK = { ok: "OK  ", warn: "WARN", fail: "FAIL", skip: "-   " } as const;
const TITLE: Record<DoctorCheck["id"], string> = { network: "Network", discovery: "Find adapter", port: "Open port", read: "Car answers", latency: "Link quality" };

export function formatDoctor(r: DoctorResult): string {
  return r.checks.map((c) => `${MARK[c.status]} ${TITLE[c.id]}: ${c.text}${c.fix ? `\n     Fix: ${c.fix}` : ""}`).join("\n");
}
