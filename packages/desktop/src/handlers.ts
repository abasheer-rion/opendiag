import { TimeoutError } from "../../core/src/util.ts";
import {
  CarState,
  DEMO_CAR_CODING_MODULE,
  DEMO_CAR_ORDER_DID,
  DiagClient,
  EnetLink,
  NegativeResponse,
  SIM_ORDER_DID,
  SimTransport,
  decodeVin,
  demoCar,
  demoVehicle,
  describeModule,
  discoverAdapters,
  loadModules,
  readOnly,
  readVehicleOrder,
  runDoctor,
  scanModules,
  scanPlan,
} from "../../core/src/index.ts";
import type { DiagTransport, DoctorOptions, DoctorResult, FoundAdapter } from "../../core/src/index.ts";
import { collectDtcReport } from "../../cli/src/dtc-cmd.ts";
import { ADAPTERS, CHANNELS, IpcRejected, isAllowedChannel, isLocalIpv4, parseConnect, parseDoctor, parseFaults, parseLive, parseNoArgs, parseOrder, parseScan , LIVE_PIDS } from "./contract.ts";
import { sensorsFrom } from "../../core/src/sensors.ts";
import type { ConnectArgs, DoctorArgs, LinkStatus, ScanArgs } from "./contract.ts";

/** Same cap the capture session uses for car time. */
export const MAX_SCAN_MS = 10 * 60 * 1000;
const DEFAULT_MODULE = 0x12;

export type OpenTransport = (a: ConnectArgs) => DiagTransport;

/** The only place a real adapter is created. Every transport is wrapped read-only before use. */
export const openTransport: OpenTransport = (a) =>
  a.adapter === "sim"
    ? new SimTransport(demoVehicle())
    : a.adapter === "demo"
      ? new SimTransport(demoCar())
      : new EnetLink({ host: a.host ?? "", ...(a.port === undefined ? {} : { port: a.port }) });

/** Where the pretend cars keep their (made-up) vehicle order. A real car has no known place, so none is offered. */
function orderHint(adapter: ConnectArgs["adapter"]): { target: number; did: number } | null {
  if (adapter === "demo") return { target: DEMO_CAR_CODING_MODULE, did: DEMO_CAR_ORDER_DID };
  if (adapter === "sim") return { target: 0x40, did: SIM_ORDER_DID };
  return null;
}

/** The network calls that do not use the open connection. Tests replace them. */
export interface NetworkTools {
  find: () => Promise<FoundAdapter[]>;
  doctor: (o: DoctorOptions) => Promise<DoctorResult>;
}

/** Only local network addresses are ever shown or connected to, whoever answered. */
const localOnly = (found: FoundAdapter[]): FoundAdapter[] => found.filter((f) => isLocalIpv4(f.host));

/**
 * One connection at a time, one request at a time. Every transport is wrapped in the read-only
 * guard here, so even a bug above this line cannot put a write on the wire.
 *
 * Plain reads may reconnect after a dropped link. The scan and the vehicle order never do.
 */
export class DesktopSession {
  private readonly make: OpenTransport;
  private readonly net: NetworkTools;
  private transport: DiagTransport | undefined;
  /** For work that must stop on a dropped link. */
  private strict: DiagTransport | undefined;
  private link: EnetLink | undefined;
  private args: ConnectArgs | undefined;
  /** The link is paused on purpose for the doctor. */
  private checking = false;
  /** What was read from this car, in memory only. A new connection starts empty. */
  readonly state = new CarState();
  private tail: Promise<unknown> = Promise.resolve();

  constructor(make: OpenTransport = openTransport, net: Partial<NetworkTools> = {}) {
    this.make = make;
    this.net = { find: () => discoverAdapters(), doctor: runDoctor, ...net };
  }

  /** Run jobs in order so two screens can never interleave requests on one link. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.tail.then(job, job);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private need(): { t: DiagTransport; strict: DiagTransport; adapter: ConnectArgs["adapter"] } {
    if (!this.transport || !this.strict || !this.args) throw new IpcRejected("not connected: pick an adapter first");
    return { t: this.transport, strict: this.strict, adapter: this.args.adapter };
  }

  connect(args: ConnectArgs) {
    return this.serial(async () => {
      await this.dropNow();
      const a = await this.resolveConnect(args);
      const raw = this.make(a);
      const t = readOnly(raw);
      await t.open();
      this.transport = t;
      this.link = raw instanceof EnetLink ? raw : undefined;
      this.strict = this.link ? readOnly(this.link.noReconnect()) : t;
      this.args = a;
      return {
        connected: true as const,
        adapter: a.adapter,
        ...(a.host === undefined ? {} : { host: a.host }),
        name: t.name,
        readOnly: true as const,
        orderHint: orderHint(a.adapter),
      };
    });
  }

  /**
   * ENET with no typed address: one UDP discovery message per network interface, then
   * connect to the single adapter that answers. This is the cable flow: plug the ENET
   * cable between computer and car, ignition on, and the gateway's link-local address
   * does not need to be known or typed. Never guesses between two adapters.
   */
  private async resolveConnect(args: ConnectArgs): Promise<ConnectArgs> {
    if (args.adapter !== "enet" || args.host !== undefined) return args;
    const found = localOnly(await this.net.find());
    if (found.length === 0) {
      throw new IpcRejected(
        "No ENET adapter answered. Plug the ENET cable between this computer and the car (or join the adapter's WiFi), switch the ignition on, close other diagnostic apps, then try again. Or type the adapter's address.",
      );
    }
    if (found.length > 1) {
      throw new IpcRejected(`${found.length} ENET adapters answered (${found.map((f) => f.host).join(", ")}). Type the address of the one on your car.`);
    }
    return { ...args, host: (found[0] as FoundAdapter).host };
  }

  private async dropNow(): Promise<void> {
    const t = this.transport;
    this.transport = undefined;
    this.strict = undefined;
    this.link = undefined;
    this.args = undefined;
    this.state.forget();
    if (t) await t.close().catch(() => undefined);
  }

  disconnect() {
    return this.serial(async () => {
      await this.dropNow();
      return { connected: false as const };
    });
  }

  /** From memory only: nothing is sent, so it answers even while a scan is running. */
  status(): LinkStatus {
    const s = this.link?.stats;
    return {
      connected: this.transport !== undefined,
      adapter: this.args?.adapter ?? null,
      state: this.checking && this.link ? "connecting" : (this.link?.state ?? (this.transport ? "ready" : "idle")),
      stats: s ? { requests: s.requests, timeouts: s.timeouts, reconnects: s.reconnects, drops: s.linkDrops, lastMs: Math.round(s.lastMs) } : null,
    };
  }

  find() {
    return this.serial(async () => localOnly(await this.net.find()));
  }

  /**
   * Cheap adapters often take one connection only, so an open ENET link is closed for the checks
   * and opened again afterwards.
   */
  doctor(a: DoctorArgs) {
    return this.serial(async () => {
      const open = this.args?.adapter === "enet" ? this.args : undefined;
      const host = a.host ?? open?.host;
      const port = a.host === undefined ? open?.port : a.port;
      const t = open ? this.transport : undefined;
      this.checking = true;
      await t?.close().catch(() => undefined);
      try {
        return await this.net.doctor({
          ...(host === undefined ? {} : { host }),
          ...(port === undefined ? {} : { port }),
          discover: async (o) => localOnly(await discoverAdapters(o)),
        });
      } finally {
        // If this fails the link says "lost", and the next plain read tries again.
        await t?.open().catch(() => undefined);
        this.checking = false;
      }
    });
  }

  scan(a: ScanArgs) {
    return this.serial(async () => {
      const { strict } = this.need();
      const plan = scanPlan("enet", a.range ? { range: a.range } : { quick: a.quick });
      const started = Date.now();
      const out = await scanModules(new DiagClient(strict), plan.addresses, { shouldStop: () => Date.now() - started > MAX_SCAN_MS });
      const rows = loadModules();
      const found = out.alive.map((address) => ({ address, name: describeModule(address, rows) }));
      this.state.recordModules(
        found.map((m) => ({ address: m.address, name: m.name.label, safetyCritical: m.name.safetyCritical })),
        { range: plan.range, complete: out.complete && plan.range[1] >= 0xef },
      );
      return {
        range: plan.range,
        complete: out.complete,
        modules: found.map((m) => ({ address: "0x" + m.address.toString(16).toUpperCase().padStart(2, "0"), name: m.name })),
      };
    });
  }

  faults(target: number | undefined) {
    return this.serial(async () => {
      const { t } = this.need();
      const module = target ?? DEFAULT_MODULE;
      const report = await collectDtcReport(t, "uds", module, { freeze: false, readiness: false, names: {} });
      this.state.recordFaults(module, report.faults.map((f) => f.detail));
      return report;
    });
  }

  vehicleInfo() {
    return this.serial(async () => {
      const { t } = this.need();
      // The VIN cannot change while connected: once read, answer from memory.
      let vin = this.state.vin();
      if (vin === undefined) {
        vin = await new DiagClient(t).readVinUds(DEFAULT_MODULE);
        this.state.recordVin(vin);
      }
      return { vin, decoded: decodeVin(vin), online: false as const };
    });
  }

  /** The list the car gave, kept for as long as this connection lasts. */
  private supported = new WeakMap<object, number[]>();

  private async supportedBy(t: ReturnType<DesktopSession["need"]>["t"]): Promise<number[]> {
    let list = this.supported.get(t);
    if (!list) this.supported.set(t, (list = await new DiagClient(t).supportedPids(DEFAULT_MODULE)));
    return list;
  }

  /** Every sensor the connected car says it has. */
  sensors() {
    return this.serial(async () => sensorsFrom(await this.supportedBy(this.need().t)));
  }

  /** The chosen sensors, one request each. One that does not answer is skipped. */
  live(pids: number[]) {
    return this.serial(async () => {
      const { t } = this.need();
      const c = new DiagClient(t);
      // Only the plain gauges, or what the car listed, are ever asked for.
      if (pids.some((p) => !LIVE_PIDS.includes(p))) {
        const listed = await this.supportedBy(t);
        const bad = pids.find((p) => !LIVE_PIDS.includes(p) && !listed.includes(p));
        if (bad !== undefined) throw new IpcRejected(`live: value 0x${bad.toString(16)} is not on the allowed list`);
      }
      const rows: { pid: number; name: string; value: number; unit: string }[] = [];
      let silent: unknown;
      for (const pid of pids) {
        try {
          const v = await c.readPid(pid, DEFAULT_MODULE);
          if (v) rows.push({ pid, name: v.name, value: v.value, unit: v.unit });
        } catch (e) {
          // One sensor that stays silent must not lose the others.
          if (e instanceof TimeoutError) silent = e;
          else if (!(e instanceof NegativeResponse)) throw e;
        }
      }
      if (silent !== undefined && rows.length === 0) throw silent;
      this.state.recordLive(rows);
      return rows;
    });
  }

  vehicleOrder(target: number, did: number) {
    return this.serial(async () => {
      const { strict } = this.need();
      return readVehicleOrder(strict, { target, did });
    });
  }
}

export interface Dispatcher {
  invoke(channel: unknown, args: unknown): Promise<unknown>;
}

/** Make a value safe to hand across the process boundary: plain data only. */
function plain(v: unknown): unknown {
  return v === undefined ? null : JSON.parse(JSON.stringify(v));
}

/**
 * The allow-list in one place. A channel that is not in CHANNELS gets IpcRejected before any
 * argument is read. Arguments are validated by the parsers in contract.ts.
 */
export function createDispatcher(session: DesktopSession = new DesktopSession()): Dispatcher {
  return {
    async invoke(channel, args) {
      if (!isAllowedChannel(channel)) throw new IpcRejected("unknown channel");
      switch (channel) {
        case CHANNELS.adaptersList:
          parseNoArgs(args, "adapters:list");
          return plain(ADAPTERS);
        case CHANNELS.connect:
          return plain(await session.connect(parseConnect(args)));
        case CHANNELS.disconnect:
          parseNoArgs(args, "session:disconnect");
          return plain(await session.disconnect());
        case CHANNELS.scan:
          return plain(await session.scan(parseScan(args)));
        case CHANNELS.faults:
          return plain(await session.faults(parseFaults(args).target));
        case CHANNELS.vehicleInfo:
          parseNoArgs(args, "vehicle:info");
          return plain(await session.vehicleInfo());
        case CHANNELS.live:
          return plain(await session.live(parseLive(args).pids));
        case CHANNELS.sensors:
          parseNoArgs(args, "live:sensors");
          return plain(await session.sensors());
        case CHANNELS.vehicleOrder: {
          const o = parseOrder(args);
          return plain(await session.vehicleOrder(o.target, o.did));
        }
        case CHANNELS.find:
          parseNoArgs(args, "adapters:find");
          return plain(await session.find());
        case CHANNELS.doctor:
          return plain(await session.doctor(parseDoctor(args)));
        case CHANNELS.status:
          parseNoArgs(args, "link:status");
          return plain(session.status());
        default: {
          const never: never = channel;
          throw new IpcRejected(`unhandled channel ${String(never)}`);
        }
      }
    },
  };
}

export type Reply = { ok: true; data: unknown } | { ok: false; error: string };

/** What the window gets back: data, or a short message. Never a stack trace or an internal object. */
export async function handleIpc(d: Dispatcher, channel: unknown, args: unknown): Promise<Reply> {
  try {
    return { ok: true, data: await d.invoke(channel, args) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}
