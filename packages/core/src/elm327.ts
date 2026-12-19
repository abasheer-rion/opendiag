import { TimeoutError, fromHex, toHex } from "./util.ts";
import type { Bytes } from "./util.ts";
import { DEFAULT_TIMEOUT_MS, isReadRequest } from "./transport.ts";
import type { DiagTransport } from "./transport.ts";

/** Text duplex stream to an ELM327-style adapter (TCP for WiFi adapters, serial/BLE wrappers later). */
export interface ByteStream {
  write(data: string): void;
  onData(cb: (chunk: string) => void): void;
  onClose(cb: () => void): void;
  close(): void;
}

const ERROR_LINES = /^(NO DATA|UNABLE TO CONNECT|CAN ERROR|BUS ERROR|BUS BUSY|BUFFER FULL|DATA ERROR|FB ERROR|LV RESET|STOPPED|\?)/;

const isPending = (r: Bytes): boolean => r.length === 3 && r[0] === 0x7f && r[2] === 0x78;

/**
 * Split adapter output into the responses it holds. One answer can be several lines (ISO-TP
 * multi-line output), and a module that needs more time can print a "response pending" line
 * before its real answer.
 */
export function splitElmResponses(lines: string[]): Bytes[] {
  const out: Bytes[] = [];
  const isRow = (l: string | undefined): boolean => l !== undefined && /^[0-9A-F]:/i.test(l);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as string;
    if (isRow(l)) continue;
    if (/^[0-9A-F]{3}$/i.test(l) && isRow(lines[i + 1])) {
      let body = "";
      let j = i + 1;
      for (; isRow(lines[j]); j++) body += (lines[j] as string).replace(/^[0-9A-F]:/i, "");
      out.push(fromHex(body).slice(0, parseInt(l, 16)));
      i = j - 1;
    } else if (/^[0-9A-F ]+$/i.test(l)) out.push(fromHex(l));
  }
  return out;
}

/** Turn the adapter's text lines into response bytes: the first real answer, else a pending notice. */
export function parseElmResponse(lines: string[]): Bytes {
  const all = splitElmResponses(lines);
  const real = all.find((r) => !isPending(r)) ?? all[0];
  if (!real) throw new Error(`unparseable adapter response: ${lines.join(" | ")}`);
  return real;
}

/** Adapter errors that mean the request was not answered and can be tried again (reads only). */
const TRANSIENT = /^(BUFFER FULL|BUS BUSY|CAN ERROR|FB ERROR)/;

export interface AdapterProfile {
  family: "elm327" | "stn" | "unknown";
  /** Version as printed, for example "1.5". */
  version: string;
  /** Likely a clone chip. A guess from the version and the description, never proof. */
  suspectedClone: boolean;
  /** Plain-language notes for the person using the adapter. */
  warnings: string[];
}

/**
 * Judge an adapter from its reset banner and its AT@1 description (undefined when it did not
 * answer). Heuristics from community reports, so a hint and nothing more: "v1.5" is the version
 * almost every cheap clone prints, and a genuine chip describes itself where clones often say "?".
 */
export function profileAdapter(banner: string, description?: string): AdapterProfile {
  const version = /v?(\d+\.\d+[a-z]?)/i.exec(banner)?.[1] ?? "";
  const family = /STN/i.test(banner) ? "stn" : /ELM327/i.test(banner) ? "elm327" : "unknown";
  const warnings: string[] = [];
  let suspectedClone = false;
  if (family === "unknown") warnings.push("This adapter did not identify itself, so its limits are unknown. Scans may be slow or incomplete.");
  if (family === "elm327") {
    if (version === "1.5") suspectedClone = true;
    if (description !== undefined && (description === "" || description === "?")) suspectedClone = true;
    if (suspectedClone) {
      warnings.push(
        "This looks like a low-cost ELM327 clone. Expect slow answers on long replies and missed modules. A genuine or STN-based adapter, or an ENET cable, is more reliable.",
      );
    }
  }
  return { family, version, suspectedClone, warnings };
}

export interface Elm327Options {
  /** Wait between retries. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /** Extra tries after a busy or "pending only" answer, for reads. Default 2. */
  retries?: number;
}

export class Elm327Transport implements DiagTransport {
  readonly name = "elm327";
  /** Adapter banner from ATZ/ATI, set after open(). */
  banner = "";
  /** What open() worked out about the adapter. */
  profile: AdapterProfile = profileAdapter("");
  private opts: Required<Elm327Options>;
  private st: number | undefined;
  private stream: ByteStream;
  private buf = "";
  private waiting: ((text: string) => void) | undefined;
  private closed: (() => void) | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private header: number | undefined;

  constructor(stream: ByteStream, opts: Elm327Options = {}) {
    this.opts = { sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), retries: opts.retries ?? 2 };
    this.stream = stream;
    stream.onData((c) => this.onChunk(c));
    stream.onClose(() => this.closed?.());
  }

  async open(): Promise<void> {
    const z = await this.command("ATZ", 4000);
    this.banner = z.find((l) => /ELM|STN|OBD/i.test(l)) ?? "";
    for (const c of ["ATE0", "ATL0", "ATS0", "ATH0", "ATCAF1", "ATSP0"]) await this.command(c);
    this.st = undefined;
    // Not every adapter knows this one; a failure here must not stop the connection.
    const description = await this.command("AT@1", 1500).then((l) => l.join(" "), () => undefined);
    this.profile = profileAdapter(this.banner, description);
  }

  /** Make the adapter wait about as long as we do, so a slow module is not cut off at its 200 ms default. */
  private async setWait(timeoutMs: number): Promise<void> {
    const st = Math.min(0xff, Math.max(1, Math.floor((timeoutMs * 0.9) / 4)));
    if (st === this.st) return;
    await this.command(`ATST${st.toString(16).toUpperCase().padStart(2, "0")}`);
    this.st = st;
  }

  async close(): Promise<void> {
    this.stream.close();
  }

  async request(target: number, data: Bytes, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Bytes> {
    if (this.header !== target) {
      await this.command(`ATSH${target.toString(16).toUpperCase().padStart(3, "0")}`);
      this.header = target;
    }
    await this.setWait(timeoutMs);
    // Only reads are ever sent again. A write whose outcome is unclear must never be repeated here.
    const tries = isReadRequest(data) ? 1 + this.opts.retries : 1;
    let note = "";
    for (let i = 0; i < tries; i++) {
      if (i > 0) await this.opts.sleep(50 * i);
      const lines = await this.command(toHex(data, ""), timeoutMs);
      const bad = lines.find((l) => ERROR_LINES.test(l));
      if (bad) {
        if (bad.startsWith("NO DATA")) throw new TimeoutError("adapter: NO DATA");
        // The adapter reset itself: it forgot the target module and the wait. Ask for both again next time, and never retry into the wrong module.
        if (/^LV RESET/.test(bad)) {
          this.header = undefined;
          this.st = undefined;
        }
        if (TRANSIENT.test(bad) && i + 1 < tries) {
          note = bad;
          continue;
        }
        throw new Error(`adapter error: ${bad}`);
      }
      const resp = parseElmResponse(lines);
      if (!isPending(resp)) return resp;
      note = "module still busy (response pending)";
    }
    if (tries === 1 && note) throw new TimeoutError(`${note}; not sent again because it is not a read`);
    throw new TimeoutError(`gave up after ${tries} tries: ${note}`);
  }

  private onChunk(chunk: string): void {
    this.buf += chunk;
    const i = this.buf.indexOf(">");
    if (i >= 0 && this.waiting) {
      const text = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      const w = this.waiting;
      this.waiting = undefined;
      w(text);
    }
  }

  private command(line: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string[]> {
    const run = () =>
      new Promise<string[]>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiting = undefined;
          this.closed = undefined;
          reject(new TimeoutError(`adapter did not answer "${line}"`));
        }, timeoutMs);
        this.closed = () => {
          clearTimeout(timer);
          reject(new Error("adapter connection closed"));
        };
        this.waiting = (text) => {
          clearTimeout(timer);
          this.closed = undefined;
          const lines = text
            .split(/[\r\n]+/)
            .map((l) => l.trim())
            .filter((l) => l && l !== line && !/^SEARCHING/.test(l));
          resolve(lines);
        };
        this.buf = "";
        this.stream.write(line + "\r");
      });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }
}
