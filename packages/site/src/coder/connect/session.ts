// One read of a car through an ELM327 adapter. Pure apart from the byte stream handed in, so a fake adapter can test it.
// Only adapter setup commands and OBD modes 01, 03, 07 and 09 can leave this file.
import { Elm327Transport, type ByteStream } from "../../../../core/src/elm327.ts";
import { parseDtcList, parseVin } from "../../../../core/src/obd.ts";
import { readOnly } from "../../../../core/src/transport.ts";
import { normalizeVin, vinProblems } from "../../../../core/src/vin.ts";

/** A stream to one adapter. `released` resolves once the port is free to be opened again. */
export type Port = ByteStream & { released?: () => Promise<void> };
export type Opener = () => Promise<Port>;

export type Stage = "adapter" | "car" | "vin" | "codes";
export type Failure = "open" | "no-adapter" | "car-off" | "no-vin" | "timeout" | "unplugged" | "cancelled";

export class ConnectError extends Error {
  readonly kind: Failure;
  constructor(kind: Failure, message: string = kind) {
    super(message);
    this.name = "ConnectError";
    this.kind = kind;
  }
}

export interface CarReading {
  vin: string;
  /** Engine computer code counts. null: it did not answer, which is not the same as none. */
  stored: number | null;
  pending: number | null;
}

const ALLOWED = /^(AT(Z|E0|L0|S0|H0|CAF1|SP0|SH[0-9A-F]{3})|01[0-9A-F]{2}|03|07|09[0-9A-F]{2})\r$/;
/** Every module listens here. */
const ALL = 0x7df;
/** The engine computer. */
const ENGINE = 0x7e0;

export interface ReadOptions {
  signal?: AbortSignal;
  onStage?: (s: Stage) => void;
  /** How long opening the port may take. */
  openMs?: number;
}

const release = async (p: Port) => {
  p.close();
  await p.released?.().catch(() => undefined);
};

/** Opens a port, giving up on cancel or after `ms`. A port that turns up late is closed again. */
function open(opener: Opener, ms: number, signal?: AbortSignal): Promise<Port> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ConnectError("cancelled"));
    let over = false;
    const give = (e: ConnectError) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      reject(e);
    };
    const stop = () => give(new ConnectError("cancelled"));
    const timer = setTimeout(() => give(new ConnectError("open")), ms);
    signal?.addEventListener("abort", stop);
    opener().then(
      (port) => {
        if (over) return void release(port);
        over = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        resolve(port);
      },
      (e: unknown) => give(e instanceof ConnectError ? e : new ConnectError("open")),
    );
  });
}

/** Refuses anything off the list, and makes a lost or cancelled link fail at once rather than time out. */
function guard(port: Port) {
  let closed: () => void = () => {};
  const state = { lost: false, done: false };
  port.onClose(() => {
    if (state.done) return;
    state.lost = true;
    closed();
  });
  const stream: ByteStream = {
    write(data) {
      if (!ALLOWED.test(data)) throw new Error(`refused: ${data.trim()}`);
      if (state.lost || state.done) return closed();
      port.write(data);
    },
    onData: (cb) => port.onData(cb),
    onClose: (cb) => void (closed = cb),
    close() {
      state.done = true;
      closed();
    },
  };
  return { stream, state };
}

const isTimeout = (e: unknown) => e instanceof Error && e.name === "TimeoutError";
const silent = (e: unknown) => isTimeout(e) && (e as Error).message.includes("did not answer");

/** `openers` are tried in turn (a cable can run at more than one speed). The port is released before this returns. */
export async function readFromCar(openers: readonly Opener[], { signal, onStage, openMs = 15_000 }: ReadOptions = {}): Promise<CarReading> {
  for (const [i, opener] of openers.entries()) {
    const port = await open(opener, openMs, signal);
    const { stream, state } = guard(port);
    const stop = () => stream.close();
    signal?.addEventListener("abort", stop);
    /** Cancel and unplug outrank whatever the failed step looked like. */
    const why = (otherwise: Failure) => new ConnectError(signal?.aborted ? "cancelled" : state.lost ? "unplugged" : otherwise);
    const check = () => {
      if (signal?.aborted || state.lost) throw why("unplugged");
    };
    try {
      check();
      onStage?.("adapter");
      const elm = new Elm327Transport(stream);
      try {
        await elm.open();
      } catch {
        // A wrong serial speed can look like an unplugged adapter, so the next speed still gets a turn.
        if (!signal?.aborted && i < openers.length - 1) continue;
        check();
        throw why("no-adapter");
      }
      check();
      if (!elm.banner) {
        if (i < openers.length - 1) continue;
        throw why("no-adapter");
      }
      const car = readOnly(elm);
      const ask = async (target: number, bytes: number[], ms: number) => {
        const r = await car.request(target, Uint8Array.from(bytes), ms);
        check();
        return r;
      };

      onStage?.("car");
      try {
        if ((await ask(ALL, [0x01, 0x00], 12_000))[0] !== 0x41) throw why("car-off");
      } catch (e) {
        throw e instanceof ConnectError ? e : why("car-off");
      }

      onStage?.("vin");
      let vin = "";
      try {
        const r = await ask(ALL, [0x09, 0x02], 8_000);
        if (r[0] === 0x49 && r[1] === 0x02) vin = normalizeVin(parseVin(r.subarray(2)));
      } catch (e) {
        check();
        if (silent(e)) throw why("timeout");
      }
      if (vinProblems(vin).length) throw why("no-vin");

      onStage?.("codes");
      const count = async (mode: number): Promise<number | null> => {
        try {
          const r = await ask(ENGINE, [mode], 5_000);
          return r[0] === mode + 0x40 ? parseDtcList(r.subarray(1)).length : null;
        } catch {
          check();
          return null;
        }
      };
      return { vin, stored: await count(0x03), pending: await count(0x07) };
    } finally {
      signal?.removeEventListener("abort", stop);
      stream.close();
      await release(port);
    }
  }
  throw new ConnectError("open");
}
