import { at, concat } from "./util.ts";
import type { Bytes } from "./util.ts";

/** ISO 15765-2 (ISO-TP) segmentation for classic CAN, 8-byte frames, payload up to 4095 bytes. */
export function segment(payload: Bytes): Bytes[] {
  const n = payload.length;
  if (n === 0) throw new Error("empty payload");
  if (n <= 7) return [concat(Uint8Array.of(n), payload)];
  if (n > 4095) throw new Error("payload too long for classic ISO-TP");
  const frames: Bytes[] = [concat(Uint8Array.of(0x10 | (n >> 8), n & 0xff), payload.subarray(0, 6))];
  let sn = 1;
  for (let o = 6; o < n; o += 7) {
    frames.push(concat(Uint8Array.of(0x20 | sn), payload.subarray(o, o + 7)));
    sn = (sn + 1) & 0xf;
  }
  return frames;
}

/** Flow control frame: continue to send, block size 0 (no limit), separation time `st` ms. */
export function flowControl(st = 0): Bytes {
  return Uint8Array.of(0x30, 0x00, st);
}

export class IsoTpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IsoTpError";
  }
}

/** Flow status in a flow control frame (ISO 15765-2): clear to send, wait, or receiver buffer too small. */
export type FlowStatus = "continue" | "wait" | "overflow";

export interface FlowControlFrame {
  status: FlowStatus;
  /** Consecutive frames allowed before the next flow control frame. 0 = no limit. */
  blockSize: number;
  /** Minimum gap between consecutive frames, in milliseconds (may be fractional). */
  stMinMs: number;
}

/**
 * Decode the separation-time byte. 0x00-0x7F are milliseconds, 0xF1-0xF9 are 100-900 microseconds.
 * Every other value is reserved; a sender must then use the slowest legal gap (127 ms), because
 * guessing fast can overrun a slow module.
 */
export function decodeStMin(raw: number): number {
  if (raw <= 0x7f) return raw;
  if (raw >= 0xf1 && raw <= 0xf9) return (raw - 0xf0) / 10;
  return 127;
}

/** Parse a flow control frame. A frame that is not flow control, or has a reserved status, throws. */
export function parseFlowControl(frame: Bytes): FlowControlFrame {
  const pci = at(frame, 0);
  if (pci >> 4 !== 3) throw new IsoTpError("not a flow control frame");
  const fs = pci & 0xf;
  const status: FlowStatus | undefined = fs === 0 ? "continue" : fs === 1 ? "wait" : fs === 2 ? "overflow" : undefined;
  if (!status) throw new IsoTpError(`reserved flow status ${fs}`);
  return { status, blockSize: at(frame, 1), stMinMs: decodeStMin(at(frame, 2)) };
}

export type SendStep =
  | { action: "send"; /** Frames to send now before the next flow control frame. */ count: number; gapMs: number }
  | { action: "wait" };

/**
 * What a sender does after a flow control frame: honour block size and separation time, keep
 * waiting on "wait" frames (at most `maxWaits` in a row), and stop on overflow.
 */
export function nextSendStep(fc: FlowControlFrame, remaining: number, waitsSoFar = 0, maxWaits = 10): SendStep {
  if (fc.status === "overflow") throw new IsoTpError("receiver reported overflow (its buffer is too small)");
  if (fc.status === "wait") {
    if (waitsSoFar + 1 > maxWaits) throw new IsoTpError(`receiver asked us to wait more than ${maxWaits} times`);
    return { action: "wait" };
  }
  const count = fc.blockSize === 0 ? remaining : Math.min(remaining, fc.blockSize);
  return { action: "send", count, gapMs: fc.stMinMs };
}

/** Longest the receiver may take between consecutive frames (N_Cr), in milliseconds. */
export const N_CR_MS = 1000;

export interface FeedResult {
  payload?: Bytes;
  /** True after a first frame: the sender is waiting for our flow control frame. */
  sendFlowControl?: boolean;
}

export class Reassembler {
  private buf: Uint8Array | undefined;
  private len = 0;
  private got = 0;
  private nextSn = 1;
  private lastAt = 0;

  /** True while a multi-frame message is half received. */
  get receiving(): boolean {
    return this.buf !== undefined;
  }

  /** True when a half-received message has waited longer than `limitMs` for its next frame. */
  stalled(now: number, limitMs = N_CR_MS): boolean {
    return this.buf !== undefined && now - this.lastAt > limitMs;
  }

  /** Drop a half-received message (after a stall). */
  abort(): void {
    this.reset();
  }

  /** `now` (ms, any clock) is only used for stall detection. */
  feed(frame: Bytes, now = 0): FeedResult {
    this.lastAt = now;
    const pci = at(frame, 0);
    const type = pci >> 4;
    if (type === 0) {
      const n = pci & 0xf;
      if (n === 0 || n > frame.length - 1) throw new IsoTpError("bad single frame length");
      this.reset();
      return { payload: frame.slice(1, 1 + n) };
    }
    if (type === 1) {
      const len = ((pci & 0xf) << 8) | at(frame, 1);
      this.reset(); // a new first frame restarts reception
      if (len < 8) throw new IsoTpError(`first frame length ${len} should have been a single frame`);
      if (frame.length < 8) throw new IsoTpError("first frame is shorter than 8 bytes");
      this.len = len;
      this.buf = new Uint8Array(this.len);
      const first = frame.subarray(2, 8);
      this.buf.set(first.subarray(0, this.len));
      this.got = Math.min(first.length, this.len);
      this.nextSn = 1;
      return { sendFlowControl: true };
    }
    if (type === 2) {
      if (!this.buf) throw new IsoTpError("consecutive frame without first frame");
      const sn = pci & 0xf;
      if (sn !== this.nextSn) {
        this.reset();
        throw new IsoTpError(`ISO-TP sequence error: expected ${this.nextSn}, got ${sn}`);
      }
      const chunk = frame.subarray(1, 1 + Math.min(7, this.len - this.got));
      this.buf.set(chunk, this.got);
      this.got += chunk.length;
      this.nextSn = (this.nextSn + 1) & 0xf;
      if (this.got >= this.len) {
        const payload = this.buf;
        this.reset();
        return { payload };
      }
      return {};
    }
    return {}; // flow control frames are for the sender side
  }

  private reset(): void {
    this.buf = undefined;
    this.len = 0;
    this.got = 0;
    this.nextSn = 1;
  }
}
