// One ELM327-type adapter: one command at a time, everything checked against gate.ts before it is written.
import { TimeoutError, fromHex, toHex, type Bytes } from "../../../../core/src/util.ts";
import type { DiagTransport } from "../../../../core/src/transport.ts";
import type { Port } from "../connect/session.ts";
import { allowedLine, isRequestLine } from "./gate.ts";

/** The link to the adapter is gone: unplugged, closed by us, or it stopped answering. */
export class LinkGone extends Error {
  constructor() {
    super("the adapter connection is closed");
    this.name = "LinkGone";
  }
}

/** The adapter would not take a setup command, so this kind of request cannot be made with it. */
export class AdapterCannot extends Error {
  constructor(command: string) {
    super(`this adapter does not accept ${command}`);
    this.name = "AdapterCannot";
  }
}

export class AdapterError extends Error {
  constructor(line: string) {
    super(`adapter error: ${line}`);
    this.name = "AdapterError";
  }
}

/** The computer said "please wait" (7F xx 78) and the answer never came. Not the same as silence. */
export class StillWaiting extends Error {
  constructor() {
    super("the computer asked for more time, then did not answer");
    this.name = "StillWaiting";
  }
}

const ERRORS = /^(UNABLE TO CONNECT|CAN ERROR|BUS ERROR|BUS BUSY|BUFFER FULL|DATA ERROR|FB ERROR|LV RESET|STOPPED|ERR\d*|ACT ALERT|\?)|<(RX|DATA) ERROR/;

/** How long a late prompt gets after a command has run out of time, before the adapter is given up on. */
const LATE_MS = 3000;

/** The separate messages in an adapter reply (headers off, CAN auto formatting on). */
export function parseMessages(lines: readonly string[]): Bytes[] {
  const out: Bytes[] = [];
  let long: { length: number; hex: string } | undefined;
  const end = () => {
    if (!long) return;
    const b = fromHex(long.hex);
    // A part went missing: a cut answer must not pass for a whole one.
    if (b.length < long.length) throw new AdapterError("incomplete multi-frame answer");
    out.push(b.subarray(0, long.length));
    long = undefined;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s/g, "");
    if (/^FC:/i.test(line)) continue;
    const part = /^[0-9A-F]:((?:[0-9A-F]{2})*)$/i.exec(line);
    if (part && long) long.hex += part[1];
    else if (/^[0-9A-F]{3}$/i.test(line)) {
      end();
      long = { length: parseInt(line, 16), hex: "" };
    } else if (/^(?:[0-9A-F]{2})+$/i.test(line)) {
      end();
      out.push(fromHex(line));
    }
  }
  end();
  return out;
}

/** OBD request ids are used as they are. A module is a BMW one-byte address behind tester id 6F1. */
export type Target = { obd: number } | { module: number };

const hex = (n: number, width: number) => n.toString(16).toUpperCase().padStart(width, "0");

export class Adapter {
  banner = "";
  private port: Port;
  private buf = "";
  private waiting: ((text: string | undefined) => void) | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private gone = false;
  private header = "";
  private extended: string | undefined;
  private flowSet = false;
  /** The wait set with ATST. ATZ puts it back to 0x32. */
  private steps = 0x32;
  private protocolNumber: string | undefined;
  private onGone: (() => void) | undefined;

  constructor(port: Port, onGone?: () => void) {
    this.port = port;
    this.onGone = onGone;
    port.onData((c) => {
      this.buf += c;
      const i = this.buf.indexOf(">");
      if (i < 0 || !this.waiting) return;
      const text = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      this.waiting(text);
    });
    port.onClose(() => this.drop());
  }

  get lost(): boolean {
    return this.gone;
  }

  /** Close the port and fail whatever is waiting. Resolves once the port can be opened again. */
  async close(): Promise<void> {
    this.gone = true;
    this.waiting?.(undefined);
    this.port.close();
    await this.port.released?.().catch(() => undefined);
  }

  private drop(): void {
    if (this.gone) return;
    void this.close();
    this.onGone?.();
  }

  private send(line: string, ms: number): Promise<string[]> {
    const run = () =>
      new Promise<string[]>((resolve, reject) => {
        const data = line + "\r";
        if (!allowedLine(data)) return reject(new Error(`refused: ${line}`));
        // Module requests only with the module address set, everything else only without it.
        if (isRequestLine(data) && (this.header === "6F1") !== (this.extended !== undefined)) return reject(new Error(`refused: ${line} with header ${this.header}`));
        if (this.gone) return reject(new LinkGone());
        let late = false;
        const done = (text: string | undefined) => {
          clearTimeout(timer);
          this.waiting = undefined;
          if (text === undefined) return reject(new LinkGone());
          if (late) return reject(new TimeoutError(`adapter did not answer "${line}" in time`));
          resolve(text.split(/[\r\n]+/).map((l) => l.trim()).filter((l) => l && l !== line && !/^SEARCHING/.test(l)));
        };
        // Wait for the late prompt, so it is not taken as the answer to the next command.
        let timer = setTimeout(() => {
          late = true;
          timer = setTimeout(() => {
            this.drop();
          }, LATE_MS);
        }, ms);
        this.waiting = done;
        this.buf = "";
        try {
          this.port.write(data);
        } catch {
          this.drop();
        }
      });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async ok(command: string): Promise<void> {
    const lines = await this.send(command, 2000);
    if (!lines.includes("OK")) throw new AdapterCannot(command);
  }

  /** Reset the adapter to the plain OBD setup. False when it does not say what it is. */
  async init(): Promise<boolean> {
    const z = await this.send("ATZ", 4000);
    this.banner = z.find((l) => /ELM|STN|OBD/i.test(l)) ?? "";
    this.header = "";
    this.extended = undefined;
    this.flowSet = false;
    this.steps = 0x32;
    this.protocolNumber = undefined;
    for (const c of ["ATE0", "ATL0", "ATS0", "ATH0", "ATCAF1", "ATSP0"]) await this.send(c, 2000);
    return this.banner !== "";
  }

  /** The protocol number the adapter settled on: "6" is CAN, 11 bit, 500 kbit/s. */
  async protocol(): Promise<string | undefined> {
    const line = (await this.send("ATDPN", 2000))[0] ?? "";
    this.protocolNumber = /^A?([1-9A-C])$/.exec(line)?.[1];
    return this.protocolNumber;
  }

  /** How long the adapter waits for the car, in steps of 4 ms. */
  async wait(steps: number): Promise<void> {
    await this.send(`ATST${hex(steps, 2)}`, 2000);
    this.steps = steps;
  }

  private async address(target: Target): Promise<void> {
    if ("obd" in target) {
      if (this.extended !== undefined) await this.plain();
      const header = hex(target.obd, 3);
      if (this.header === header) return;
      await this.ok(`ATSH${header}`);
      this.header = header;
      return;
    }
    const to = hex(target.module, 2);
    if (this.extended === to && this.header === "6F1") return;
    if (this.header !== "6F1") {
      await this.ok("ATSH6F1");
      this.header = "6F1";
    }
    // Marked first: if a later step fails, OBD requests stay refused until this is undone.
    this.extended = "";
    await this.ok(`ATCEA${to}`);
    await this.ok(`ATCRA6${to}`);
    if (!this.flowSet) await this.ok("ATFCSH6F1");
    await this.ok(`ATFCSD${to}300000`);
    if (!this.flowSet) await this.ok("ATFCSM1");
    this.flowSet = true;
    this.extended = to;
  }

  /** Back from module addressing to plain OBD. Starts the adapter over if it will not undo a setting. */
  async plain(): Promise<void> {
    if (this.extended === undefined && this.header !== "6F1") return;
    try {
      await this.send("ATFCSM0", 2000);
      await this.ok("ATCEA");
      if (!(await this.send("ATCRA", 2000)).includes("OK")) await this.ok("ATAR");
      await this.ok("ATSH7DF");
      this.header = "7DF";
      this.extended = undefined;
      this.flowSet = false;
    } catch (e) {
      if (!(e instanceof AdapterCannot)) throw e;
      await this.init();
    }
  }

  /** One request, one final answer. Silence is a TimeoutError. A refusal comes back as its 7F bytes. */
  async request(target: Target, data: Bytes, ms = 5000): Promise<Bytes> {
    await this.address(target);
    try {
      return await this.once(data, ms);
    } catch (e) {
      if (!(e instanceof StillWaiting)) throw e;
      // Ask once more with the longest wait the adapter has.
      await this.send("ATAT0", 2000);
      await this.send("ATSTFF", 2000);
      try {
        return await this.once(data, ms);
      } catch (again) {
        throw again instanceof TimeoutError ? e : again;
      } finally {
        await this.send(`ATST${hex(this.steps, 2)}`, 2000).catch(() => undefined);
        await this.send("ATAT1", 2000).catch(() => undefined);
      }
    }
  }

  private async once(data: Bytes, ms: number): Promise<Bytes> {
    const lines = await this.send(toHex(data, ""), ms);
    const sid = data[0]!;
    const pending = `7F${hex(sid, 2)}78`;
    const waited = lines.some((l) => l.replace(/\s/g, "").toUpperCase() === pending);
    const silent = () => (waited ? new StillWaiting() : new TimeoutError("the car did not answer"));
    if (lines.some((l) => l.startsWith("NO DATA"))) throw silent();
    const bad = lines.find((l) => ERRORS.test(l));
    if (bad) throw new AdapterError(bad);
    // Several computers can answer a broadcast, and "please wait" can come first.
    const final = parseMessages(lines).filter((m) => !(m[0] === 0x7f && m[2] === 0x78));
    const good = final.filter((m) => m[0] === sid + 0x40);
    const answer = good[0] ?? final.find((m) => m[0] === 0x7f && m[1] === sid);
    if (!answer) throw silent();
    // Before CAN (protocols 1 to 5) a long code list arrives as several messages of three codes each.
    if (good.length < 2 || !(sid === 0x03 || sid === 0x07 || sid === 0x0a)) return answer;
    const protocol = this.protocolNumber ?? (await this.protocol());
    if (protocol === undefined) throw new AdapterError("several code messages on an unknown protocol");
    return /^[6-9]$/.test(protocol) ? answer : Uint8Array.from([sid + 0x40, ...good.flatMap((m) => [...m.subarray(1)])]);
  }

  /** The core readers' view of this adapter: module addresses, or OBD ids. */
  transport(kind: "obd" | "module", ms = 5000): DiagTransport {
    return {
      name: "elm327",
      open: async () => {},
      close: async () => {},
      request: (target, data, timeoutMs = ms) => this.request(kind === "obd" ? { obd: target } : { module: target }, data, timeoutMs),
    };
  }
}
