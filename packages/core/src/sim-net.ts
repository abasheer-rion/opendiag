import net from "node:net";
import { fromHex, toHex, u8 } from "./util.ts";
import type { Bytes } from "./util.ts";
import type { SimVehicle } from "./sim.ts";
import type { ByteStream } from "./elm327.ts";
import { HSFZ_CTRL, HsfzDecoder, diagFrame, encodeHsfz, parseDiagPayload } from "./hsfz.ts";
import { DOIP_TYPE, DoipDecoder, diagMessage, encodeDoip, parseDiagMessage, u16 } from "./doip.ts";

export interface SimServer {
  port: number;
  close(): Promise<void>;
}

/**
 * What the fake ENET gateway does wrong with one request.
 * drop: close the connection. stall: acknowledge, never answer. half-open: from now on say
 * nothing on this connection but keep it open. alive-check: ask first, then answer.
 */
export type SimFault = "drop" | "stall" | "half-open" | "alive-check" | { delayMs: number } | { pending: number };

export interface SimHsfzServer extends SimServer {
  /** Connections accepted, including refused ones. */
  readonly connections: number;
  /** Every frame received, in order. */
  readonly received: { control: number; hex: string }[];
}

export interface SimServerOptions {
  port?: number;
  /** Send a "response pending" (NRC 0x78) before every real response. */
  pendingFirst?: boolean;
  /** HSFZ only. Called for each diagnostic request, counted from 1 across all connections. */
  fault?: (n: number, target: number, uds: Bytes) => SimFault | undefined;
  /** HSFZ only. Close any connection made while another is open, like a busy adapter. */
  singleClient?: boolean;
}

function listen(server: net.Server, port: number): Promise<SimServer> {
  const sockets = new Set<net.Socket>();
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        close: () =>
          new Promise<void>((r) => {
            server.close(() => r());
            for (const s of sockets) s.destroy();
          }),
      });
    });
  });
}

const pending = (sid: number): Bytes => Uint8Array.of(0x7f, sid, 0x78);

/** Fake ENET gateway speaking HSFZ on 127.0.0.1. */
export async function startSimHsfzServer(vehicle: SimVehicle, opts: SimServerOptions = {}): Promise<SimHsfzServer> {
  let connections = 0;
  let open = 0;
  let requests = 0;
  const received: SimHsfzServer["received"] = [];
  const server = net.createServer((sock) => {
    connections++;
    sock.on("error", () => {});
    if (opts.singleClient && open > 0) return void sock.destroy();
    open++;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    sock.on("close", () => {
      open--;
      for (const t of timers) clearTimeout(t);
    });
    sock.setNoDelay(true); // two small writes per reply: without this Linux holds the second about 40 ms
    const dec = new HsfzDecoder();
    let mute = false;
    sock.on("data", (chunk) => {
      for (const f of dec.push(chunk)) {
        received.push({ control: f.control, hex: toHex(f.payload, "") });
        if (f.control !== HSFZ_CTRL.DIAG || mute || sock.destroyed) continue;
        const { source, target, uds } = parseDiagPayload(f.payload);
        const fault = opts.fault?.(++requests, target, uds);
        if (fault === "drop") return void sock.destroy();
        if (fault === "half-open") {
          mute = true;
          continue;
        }
        sock.write(encodeHsfz(HSFZ_CTRL.ACK, f.payload.subarray(0, 2)));
        if (fault === "stall") continue;
        if (fault === "alive-check") sock.write(encodeHsfz(HSFZ_CTRL.ALIVE_CHECK, new Uint8Array(0)));
        const waits = typeof fault === "object" && "pending" in fault ? fault.pending : opts.pendingFirst ? 1 : 0;
        for (let i = 0; i < waits; i++) sock.write(diagFrame(target, source, pending(u8(uds, 0))));
        const resp = vehicle.respond(target, uds);
        if (!resp) continue;
        const send = () => void sock.write(diagFrame(target, source, resp));
        if (typeof fault === "object" && "delayMs" in fault) timers.add(setTimeout(send, fault.delayMs));
        else send();
      }
    });
  });
  const base = await listen(server, opts.port ?? 0);
  return {
    ...base,
    get connections() {
      return connections;
    },
    received,
  };
}

/** Fake DoIP entity on 127.0.0.1. */
export function startSimDoipServer(vehicle: SimVehicle, opts: SimServerOptions = {}): Promise<SimServer> {
  const server = net.createServer((sock) => {
    sock.setNoDelay(true); // two small writes per reply: without this Linux holds the second about 40 ms
    const dec = new DoipDecoder();
    sock.on("data", (chunk) => {
      for (const f of dec.push(chunk)) {
        if (f.type === DOIP_TYPE.ROUTING_ACTIVATION_REQ) {
          const tester = (u8(f.payload, 0) << 8) | u8(f.payload, 1);
          sock.write(
            encodeDoip(
              DOIP_TYPE.ROUTING_ACTIVATION_RES,
              new Uint8Array([...u16(tester), ...u16(0x1000), 0x10, 0, 0, 0, 0]),
            ),
          );
        } else if (f.type === DOIP_TYPE.DIAG_MESSAGE) {
          const { source, target, uds } = parseDiagMessage(f.payload);
          sock.write(encodeDoip(DOIP_TYPE.DIAG_ACK, new Uint8Array([...u16(target), ...u16(source), 0x00])));
          if (opts.pendingFirst) sock.write(diagMessage(target, source, pending(u8(uds, 0))));
          const resp = vehicle.respond(target, uds);
          if (resp) sock.write(diagMessage(target, source, resp));
        }
      }
    });
    sock.on("error", () => {});
  });
  return listen(server, opts.port ?? 0);
}

/** Adapter quirks the simulated ELM327 can show. All off by default. */
export interface SimElmQuirks {
  /** Reset banner. Default "ELM327 v1.5". */
  banner?: string;
  /** Answer to AT@1. Default is a genuine-looking description; "?" means the adapter does not know it. */
  description?: string;
  /** Print this many "response pending" lines before every real answer. */
  pendingLines?: number;
  /** The first N data requests get only a "response pending" line and no answer. */
  pendingOnly?: number;
  /** The first N data requests get this adapter error instead of an answer. */
  errorFirst?: { count: number; text: string };
}

/** In-memory ELM327 emulator (echo on until ATE0, multi-line ISO-TP style output). */
export class SimElm implements ByteStream {
  /** Every command line received, in order. */
  readonly log: string[] = [];
  private quirks: SimElmQuirks;
  private dataRequests = 0;
  private vehicle: SimVehicle;
  private dataCb: (c: string) => void = () => {};
  private header = 0x7e0;
  private echo = true;
  private partial = "";

  constructor(vehicle: SimVehicle, quirks: SimElmQuirks = {}) {
    this.vehicle = vehicle;
    this.quirks = quirks;
  }

  onData(cb: (chunk: string) => void): void {
    this.dataCb = cb;
  }
  onClose(): void {}
  close(): void {}

  write(data: string): void {
    this.partial += data;
    let i: number;
    while ((i = this.partial.indexOf("\r")) >= 0) {
      const line = this.partial.slice(0, i).trim();
      this.partial = this.partial.slice(i + 1);
      const out = this.run(line);
      setImmediate(() => this.dataCb((this.echo ? line + "\r" : "") + out + "\r\r>"));
    }
  }

  private run(line: string): string {
    const l = line.toUpperCase().replace(/\s+/g, "");
    this.log.push(l);
    if (l === "ATZ") {
      this.echo = true;
      return "\r\r" + (this.quirks.banner ?? "ELM327 v1.5");
    }
    if (l === "AT@1") return this.quirks.description ?? "OBDII to RS232 Interpreter";
    if (l === "ATE0") {
      this.echo = false;
      return "OK";
    }
    if (l.startsWith("ATSH")) {
      this.header = parseInt(l.slice(4), 16);
      return "OK";
    }
    if (l.startsWith("AT")) return "OK";
    let req: Bytes;
    try {
      req = fromHex(l);
    } catch {
      return "?";
    }
    const target = this.header === 0x7df ? 0x7e0 : this.header;
    const n = this.dataRequests++;
    const q = this.quirks;
    if (q.errorFirst && n < q.errorFirst.count) return q.errorFirst.text;
    const pending = toHex(Uint8Array.of(0x7f, req[0] ?? 0, 0x78), "");
    if (q.pendingOnly !== undefined && n < q.pendingOnly) return pending;
    const resp = this.vehicle.respond(target, req);
    if (!resp) return "NO DATA";
    const lead = Array.from({ length: q.pendingLines ?? 0 }, () => pending).join("\r");
    const body = this.answer(resp);
    return lead ? lead + "\r" + body : body;
  }

  private answer(resp: Bytes): string {
    if (resp.length <= 7) return toHex(resp, "");
    const rows: string[] = [resp.length.toString(16).toUpperCase().padStart(3, "0")];
    rows.push(`0: ${toHex(resp.subarray(0, 6), " ")}`);
    for (let o = 6, n = 1; o < resp.length; o += 7, n++) {
      rows.push(`${(n & 0xf).toString(16).toUpperCase()}: ${toHex(resp.subarray(o, o + 7), " ")}`);
    }
    return rows.join("\r");
  }
}
