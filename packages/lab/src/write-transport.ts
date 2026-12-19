import { ArmedLink } from "../../core/src/pro/index.ts";
import type { Bytes, DiagTransport } from "../../core/src/index.ts";

/**
 * The only door to a module's write services, and it takes nothing but an armed link. An armed link
 * exists for one job, one module and the exact blocks and bits that job listed, and every frame it
 * sends has passed the hard ceiling: no flashing, no programming session, no routines, no resets, no
 * key sends, no identifier or byte that was not listed. Handing this door a plain link, a read-only
 * link or anything else fails at once, in the types and again at run time.
 *
 * It lives in packages/lab and nothing in the front ends or the default CLI may import it.
 */
export class WriteTransport implements DiagTransport {
  readonly name: string;
  private readonly inner: ArmedLink;

  private constructor(inner: ArmedLink) {
    this.inner = inner;
    this.name = inner.name;
  }

  static open(inner: ArmedLink): WriteTransport {
    if (!(inner instanceof ArmedLink)) throw new TypeError("A write door needs an armed link. A plain link cannot write.");
    return new WriteTransport(inner);
  }

  /** Is the car behind this door a made-up one? Decided by the link's type, never its name. */
  get simulated(): boolean {
    return this.inner.simulated;
  }

  /** What this door may do, and how long it has. Read by the engine to decide whether to ask for a seed. */
  get armed(): ArmedLink {
    return this.inner;
  }

  open(): Promise<void> {
    return this.inner.open();
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  request(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    return this.inner.request(target, data, timeoutMs);
  }

  writeDid(target: number, did: number, value: Bytes): Promise<Bytes> {
    return this.inner.request(target, Uint8Array.of(0x2e, did >> 8, did & 0xff, ...value));
  }
}
