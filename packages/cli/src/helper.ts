import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { DesktopSession, createDispatcher, handleIpc } from "../../desktop/src/handlers.ts";
import type { Dispatcher } from "../../desktop/src/handlers.ts";

/**
 * Browser ENET helper.
 *
 * A web page cannot open the TCP/UDP sockets an ENET (HSFZ) adapter needs, so this
 * small process runs on the same PC as the browser and bridges exactly one thing:
 * the fixed, read-only OpenDiag channel list (see desktop/src/contract.ts) to the
 * existing DesktopSession, which wraps every transport in the read-only guard.
 * There is deliberately no raw-UDS, clear, write, reset or shell channel.
 *
 * Threat model: any website the owner visits could try to reach 127.0.0.1. So the
 * helper binds loopback only, checks the Host header (DNS-rebinding), only answers
 * CORS for allow-listed origins, and requires a fresh pairing token printed in this
 * terminal for every RPC/WebSocket session. The token is never accepted in a URL.
 */
export const HELPER_PORT = 17321;
export const HELPER_ORIGINS: readonly string[] = ["https://opendiag.endyland.com"];
const MAX_BODY = 64 * 1024;
const MAX_WS_PAYLOAD = 64 * 1024;
const AUTH_TIMEOUT_MS = 5_000;

export interface HelperOptions {
  port?: number;
  /** Extra exact origins, for a self-hosted copy of the web app. Loopback dev origins are always allowed. */
  origins?: readonly string[];
  /** Fixed token for tests. Normally a fresh one is generated per run. */
  token?: string;
  dispatcher?: Dispatcher;
  session?: DesktopSession;
}

export interface RunningHelper {
  port: number;
  token: string;
  url: string;
  close(): Promise<void>;
}

const normalizeToken = (s: string): string => s.replace(/[\s-]/g, "");
const digest = (s: string): Buffer => createHash("sha256").update(normalizeToken(s)).digest();

export function tokenMatches(given: unknown, expected: string): boolean {
  return typeof given === "string" && given.length >= 16 && timingSafeEqual(digest(given), digest(expected));
}

/** Exact allow-list, plus any loopback origin (local development of the web app). */
export function originAllowed(origin: string | undefined, extra: readonly string[] = []): boolean {
  if (!origin) return false;
  if (HELPER_ORIGINS.includes(origin) || extra.includes(origin)) return true;
  try {
    const u = new URL(origin);
    return (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]") &&
      u.origin === origin;
  } catch {
    return false;
  }
}

/** DNS-rebinding guard: the request must be addressed to this loopback helper by name. */
export function hostAllowed(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}` ||
    (port === 80 && (host === "127.0.0.1" || host === "localhost" || host === "[::1]"));
}

class RateLimit {
  private hits: number[] = [];
  private readonly max: number;
  private readonly windowMs: number;
  constructor(max: number, windowMs = 60_000) { this.max = max; this.windowMs = windowMs; }
  take(now = Date.now()): boolean {
    this.hits = this.hits.filter((t) => now - t < this.windowMs);
    if (this.hits.length >= this.max) return false;
    this.hits.push(now);
    return true;
  }
}

function cors(req: IncomingMessage, res: ServerResponse, extra: readonly string[]): boolean {
  const origin = req.headers.origin;
  if (origin !== undefined && !originAllowed(origin, extra)) return false;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    // Chrome Private Network Access: a public page may only reach loopback after this.
    res.setHeader("Access-Control-Allow-Private-Network", "true");
  }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  return true;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += b.length;
    if (size > MAX_BODY) throw new Error("request too large");
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString("utf8");
}

interface RpcMessage { id?: unknown; channel?: unknown; args?: unknown }

async function rpc(dispatcher: Dispatcher, msg: RpcMessage): Promise<Record<string, unknown>> {
  const reply = await handleIpc(dispatcher, msg.channel, msg.args);
  return { ...(msg.id === undefined ? {} : { id: msg.id }), ...reply };
}

// --- Minimal RFC 6455 server: text messages, ping/pong, close. No extensions. ---
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function wsAccept(key: string): string {
  return createHash("sha1").update(key + WS_GUID).digest("base64");
}

function wsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  const head = len < 126 ? Buffer.alloc(2) : len <= 0xffff ? Buffer.alloc(4) : Buffer.alloc(10);
  head[0] = 0x80 | opcode;
  if (len < 126) head[1] = len;
  else if (len <= 0xffff) { head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

interface WsFrame { fin: boolean; opcode: number; payload: Buffer; rest: Buffer }

/** Parse one client frame. Client frames must be masked; anything else ends the connection. */
export function parseWsFrame(buf: Buffer): WsFrame | undefined {
  if (buf.length < 2) return undefined;
  const fin = (buf[0] as number & 0x80) !== 0;
  const opcode = (buf[0] as number) & 0x0f;
  const masked = (buf[1] as number & 0x80) !== 0;
  let len = (buf[1] as number) & 0x7f;
  let off = 2;
  if (!masked) throw new Error("unmasked client frame");
  if (len === 126) {
    if (buf.length < off + 2) return undefined;
    len = buf.readUInt16BE(off); off += 2;
  } else if (len === 127) {
    if (buf.length < off + 8) return undefined;
    const big = buf.readBigUInt64BE(off); off += 8;
    if (big > BigInt(MAX_WS_PAYLOAD)) throw new Error("frame too large");
    len = Number(big);
  }
  if (len > MAX_WS_PAYLOAD) throw new Error("frame too large");
  if (buf.length < off + 4 + len) return undefined;
  const mask = buf.subarray(off, off + 4); off += 4;
  const payload = Buffer.alloc(len);
  for (let i = 0; i < len; i++) payload[i] = (buf[off + i] as number) ^ (mask[i % 4] as number);
  return { fin, opcode, payload, rest: buf.subarray(off + len) };
}

export async function startHelper(opts: HelperOptions = {}): Promise<RunningHelper> {
  const token = opts.token ?? randomBytes(24).toString("base64url");
  const extra = opts.origins ?? [];
  const session = opts.session ?? new DesktopSession();
  const dispatcher = opts.dispatcher ?? createDispatcher(session);
  const authLimit = new RateLimit(20);
  const rpcLimit = new RateLimit(1200);
  const sockets = new Set<Socket>();
  let port = opts.port ?? HELPER_PORT;

  const authed = (req: IncomingMessage): boolean => {
    const h = req.headers.authorization;
    return typeof h === "string" && h.startsWith("Bearer ") && tokenMatches(h.slice(7), token);
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      if (!hostAllowed(req.headers.host, port)) return json(res, 403, { ok: false, error: "bad host" });
      if (!cors(req, res, extra)) return json(res, 403, { ok: false, error: "origin not allowed" });
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "OPTIONS" && url.pathname === "/rpc") {
        res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        res.setHeader("Access-Control-Max-Age", "600");
        res.writeHead(204); return res.end();
      }
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { ok: true, service: "opendiag-helper", readOnly: true, authRequired: true });
      }
      if (req.method !== "POST" || url.pathname !== "/rpc") return json(res, 404, { ok: false, error: "not found" });
      if (!authed(req)) {
        if (!authLimit.take()) return json(res, 429, { ok: false, error: "too many pairing attempts" });
        return json(res, 401, { ok: false, error: "pairing code needed" });
      }
      if (!rpcLimit.take()) return json(res, 429, { ok: false, error: "too many requests" });
      if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
        return json(res, 415, { ok: false, error: "send JSON" });
      }
      let msg: RpcMessage;
      try {
        msg = JSON.parse(await readBody(req)) as RpcMessage;
        if (typeof msg !== "object" || msg === null || Array.isArray(msg)) throw new Error("bad message");
      } catch {
        return json(res, 400, { ok: false, error: "bad request" });
      }
      return json(res, 200, await rpc(dispatcher, msg));
    })().catch(() => { if (!res.headersSent) json(res, 500, { ok: false, error: "helper error" }); });
  });

  server.on("upgrade", (req, socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const deny = (status: string) => { socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`); };
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const key = req.headers["sec-websocket-key"];
    if (url.pathname !== "/ws" || typeof key !== "string") return deny("404 Not Found");
    if (!hostAllowed(req.headers.host, port)) return deny("403 Forbidden");
    // Browsers always send Origin on WebSocket; a page from anywhere else never gets in.
    if (!originAllowed(req.headers.origin, extra)) return deny("403 Forbidden");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${wsAccept(key)}\r\n\r\n`,
    );
    let buf = Buffer.alloc(0);
    let fragments: Buffer[] = [];
    let fragmentBytes = 0;
    let isAuthed = false;
    const authTimer = setTimeout(() => socket.destroy(), AUTH_TIMEOUT_MS);
    const send = (obj: unknown) => socket.write(wsFrame(0x1, Buffer.from(JSON.stringify(obj))));
    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      try {
        for (;;) {
          const frame = parseWsFrame(buf);
          if (!frame) break;
          buf = frame.rest;
          if (frame.opcode === 0x8) { socket.end(wsFrame(0x8, Buffer.alloc(0))); return; }
          if (frame.opcode === 0x9) { socket.write(wsFrame(0xa, frame.payload)); continue; }
          if (frame.opcode === 0xa) continue;
          if (frame.opcode !== 0x1 && frame.opcode !== 0x0) throw new Error("text only");
          fragments.push(frame.payload);
          fragmentBytes += frame.payload.length;
          if (fragmentBytes > MAX_WS_PAYLOAD) throw new Error("message too large");
          if (!frame.fin) continue;
          const text = Buffer.concat(fragments).toString("utf8");
          fragments = []; fragmentBytes = 0;
          const msg = JSON.parse(text) as Record<string, unknown>;
          if (!isAuthed) {
            if (msg.type !== "auth" || !tokenMatches(msg.token, token)) {
              if (!authLimit.take()) { send({ ok: false, error: "too many pairing attempts" }); socket.destroy(); return; }
              send({ ok: false, error: "pairing code needed" });
              socket.end(wsFrame(0x8, Buffer.alloc(0)));
              return;
            }
            isAuthed = true;
            clearTimeout(authTimer);
            send({ ok: true, type: "auth", readOnly: true });
            continue;
          }
          if (!rpcLimit.take()) { send({ ok: false, error: "too many requests" }); continue; }
          void rpc(dispatcher, msg as RpcMessage).then(send, () => send({ ok: false, error: "helper error" }));
        }
      } catch {
        socket.destroy();
      }
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => clearTimeout(authTimer));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (addr && typeof addr === "object") port = addr.port;

  return {
    port,
    token,
    url: `http://127.0.0.1:${port}`,
    async close() {
      for (const s of sockets) s.destroy();
      await session.disconnect().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Run until Ctrl+C. Prints the pairing code once; it changes every run. */
export async function runHelper(opts: HelperOptions = {}): Promise<void> {
  const h = await startHelper(opts);
  console.log(`OpenDiag helper on ${h.url} (this computer only, read-only)`);
  console.log(`Pairing code: ${h.token}`);
  console.log("Open OpenDiag in your browser, choose ENET, and paste the pairing code.");
  console.log("Keep this window open while you read the car. Ctrl+C stops the helper and frees the adapter.");
  await new Promise<void>((resolve) => {
    const stop = () => { void h.close().then(resolve); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}
