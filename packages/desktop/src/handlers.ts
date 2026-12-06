import {
  DiagClient,
  HsfzTransport,
  SimTransport,
  decodeVin,
  demoVehicle,
  describeModule,
  loadModules,
  readOnly,
  readVehicleOrder,
  scanModules,
  scanPlan,
} from "../../core/src/index.ts";
import type { DiagTransport } from "../../core/src/index.ts";
import { collectDtcReport } from "../../cli/src/dtc-cmd.ts";
import { ADAPTERS, CHANNELS, IpcRejected, isAllowedChannel, parseConnect, parseFaults, parseNoArgs, parseOrder, parseScan } from "./contract.ts";
import type { ConnectArgs } from "./contract.ts";

/** Same cap the capture session uses for car time. */
export const MAX_SCAN_MS = 10 * 60 * 1000;
const DEFAULT_MODULE = 0x12;

export type OpenTransport = (a: ConnectArgs) => DiagTransport;

/** The only place a real adapter is created. Every transport is wrapped read-only before use. */
export const openTransport: OpenTransport = (a) =>
  a.adapter === "sim" ? new SimTransport(demoVehicle()) : new HsfzTransport({ host: a.host ?? "" });

/**
 * One connection at a time, one request at a time. Every transport is wrapped in the read-only
 * guard here, so even a bug above this line cannot put a write on the wire.
 */
export class DesktopSession {
  private readonly make: OpenTransport;
  private transport: DiagTransport | undefined;
  private adapter: ConnectArgs["adapter"] | undefined;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(make: OpenTransport = openTransport) {
    this.make = make;
  }

  /** Run jobs in order so two screens can never interleave requests on one link. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.tail.then(job, job);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private need(): { t: DiagTransport; adapter: ConnectArgs["adapter"] } {
    if (!this.transport || !this.adapter) throw new IpcRejected("not connected: pick an adapter first");
    return { t: this.transport, adapter: this.adapter };
  }

  connect(a: ConnectArgs) {
    return this.serial(async () => {
      await this.dropNow();
      const t = readOnly(this.make(a));
      await t.open();
      this.transport = t;
      this.adapter = a.adapter;
      return { connected: true as const, adapter: a.adapter, name: t.name, readOnly: true as const };
    });
  }

  private async dropNow(): Promise<void> {
    const t = this.transport;
    this.transport = undefined;
    this.adapter = undefined;
    if (t) await t.close().catch(() => undefined);
  }

  disconnect() {
    return this.serial(async () => {
      await this.dropNow();
      return { connected: false as const };
    });
  }

  scan(quick: boolean) {
    return this.serial(async () => {
      const { t } = this.need();
      const plan = scanPlan("enet", { quick });
      const started = Date.now();
      const out = await scanModules(new DiagClient(t), plan.addresses, { shouldStop: () => Date.now() - started > MAX_SCAN_MS });
      const rows = loadModules();
      return {
        range: plan.range,
        complete: out.complete,
        modules: out.alive.map((address) => ({
          address: "0x" + address.toString(16).toUpperCase().padStart(2, "0"),
          name: describeModule(address, rows),
        })),
      };
    });
  }

  faults(target: number | undefined) {
    return this.serial(async () => {
      const { t } = this.need();
      return collectDtcReport(t, "uds", target ?? DEFAULT_MODULE, { freeze: false, readiness: false, names: {} });
    });
  }

  vehicleInfo() {
    return this.serial(async () => {
      const { t } = this.need();
      const vin = await new DiagClient(t).readVinUds(DEFAULT_MODULE);
      return { vin, decoded: decodeVin(vin), online: false as const };
    });
  }

  vehicleOrder(target: number, did: number) {
    return this.serial(async () => {
      const { t } = this.need();
      return readVehicleOrder(t, { target, did });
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
          return plain(await session.scan(parseScan(args).quick));
        case CHANNELS.faults:
          return plain(await session.faults(parseFaults(args).target));
        case CHANNELS.vehicleInfo:
          parseNoArgs(args, "vehicle:info");
          return plain(await session.vehicleInfo());
        case CHANNELS.vehicleOrder: {
          const o = parseOrder(args);
          return plain(await session.vehicleOrder(o.target, o.did));
        }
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
