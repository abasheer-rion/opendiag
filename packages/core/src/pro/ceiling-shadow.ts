import type { Bytes } from "../util.ts";
import type { FrameVerdict, Grant } from "./ceiling.ts";

/**
 * The shadow switch of the Rust rewrite, phase 1 (docs/design/rust-core.md section 9). Off unless a test or the simulator check turns it on
 * in its own process: there is no setting, environment variable, flag or pack that does, and no product code calls `startCeilingShadow`.
 *
 * While it is on, `checkFrame` asks a second implementation the same question AFTER the TypeScript has decided. The TypeScript answer is the
 * one returned, always. A different answer, or a second implementation that throws, is counted, kept and logged; whoever turned the switch on
 * must fail on it. Nothing here can send, and nothing here returns a value to the caller of `checkFrame`.
 */
export type ShadowCheck = (target: number, data: Bytes, grant: Grant | undefined, now: number) => FrameVerdict;

export interface ShadowDifference {
  target: number;
  /** The frame, in hex, cut after 64 bytes. */
  data: string;
  now: number;
  armed: boolean;
  typescript: string;
  other: string;
}

export interface ShadowReport {
  compared: number;
  different: number;
  /** The first differences, at most ten. `different` counts them all. */
  first: ShadowDifference[];
}

interface Running extends ShadowReport {
  check: ShadowCheck;
  log: (line: string) => void;
}

let running: Running | undefined;

const say = (v: FrameVerdict): string => (v.ok ? "ok" : `${v.reason}: ${v.plain}`);

/** Turn the shadow on. Returns the only way to turn it off, which hands back what was seen. A second start while one is on is an error. */
export function startCeilingShadow(check: ShadowCheck, log: (line: string) => void = (l) => console.error(l)): () => ShadowReport {
  if (running) throw new Error("a ceiling shadow is already on");
  const mine: Running = { check, log, compared: 0, different: 0, first: [] };
  running = mine;
  return () => {
    if (running === mine) running = undefined;
    return { compared: mine.compared, different: mine.different, first: [...mine.first] };
  };
}

/** Called by `checkFrame` after it has decided. Does nothing while the shadow is off. Never throws. */
export function runShadow(target: number, data: Bytes, grant: Grant | undefined, now: number, v: FrameVerdict): void {
  const s = running;
  if (!s) return;
  try {
    s.compared++;
    let other: string;
    try {
      // Copies of the frame and the permission: the second implementation can never change the bytes about to be sent, nor a later answer.
      const o = s.check(target, Uint8Array.from(data), structuredClone(grant), now);
      if (v.ok ? o.ok : !o.ok && o.reason === v.reason && o.plain === v.plain) return;
      other = say(o);
    } catch (e) {
      try {
        other = `threw: ${e instanceof Error ? e.message : String(e)}`;
      } catch {
        // A thrown value with no text form is still a difference.
        other = "threw: a value that cannot be written as text";
      }
    }
    s.different++;
    const d: ShadowDifference = { target, data: Array.from(data.subarray(0, 64), (b) => b.toString(16).padStart(2, "0")).join(""), now, armed: grant !== undefined, typescript: say(v), other };
    if (s.first.length < 10) s.first.push(d);
    s.log(`CEILING SHADOW DIFFERENCE: ${JSON.stringify(d)}`);
  } catch {
    // The count above already moved; a failing log must not reach the link.
  }
}
