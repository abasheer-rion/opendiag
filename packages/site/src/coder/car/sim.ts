// A pretend ELM327 in front of the pretend car from core (demo-car.ts), so the demo uses the same code as a
// real car. Nothing here comes from a real vehicle. Its port says `simulated`, and so does everything read.
import { demoCar } from "../../../../core/src/demo-car.ts";
import type { SimVehicle } from "../../../../core/src/sim.ts";
import { fromHex, toHex, type Bytes } from "../../../../core/src/util.ts";
import type { Opener, Port } from "../connect/session.ts";

/** The reply text for a message, as an ELM327 prints it with headers and spaces off. */
export function elmText(b: Bytes): string {
  if (b.length <= 6) return toHex(b, "");
  const h = toHex(b, "");
  const out = [b.length.toString(16).toUpperCase().padStart(3, "0"), `0:${h.slice(0, 12)}`];
  for (let o = 12, n = 1; o < h.length; o += 14, n++) out.push(`${(n % 16).toString(16).toUpperCase()}:${h.slice(o, o + 14)}`);
  return out.join("\r");
}

export interface SimAdapterOptions {
  vehicle?: SimVehicle;
  /** Change the reply to a command: text, null for no reply at all, "UNPLUG", or undefined to leave it. */
  reply?: (command: string, to: { header: string; module: number | undefined }) => string | null | undefined;
  delayMs?: number;
  /** Every command written, in order. */
  log?: string[];
}

export function simulatedAdapter({ vehicle, reply, delayMs = 0, log }: SimAdapterOptions = {}): Opener {
  return async (): Promise<Port> => {
    const car = vehicle ?? demoCar();
    let data: (c: string) => void = () => {};
    let lost: () => void = () => {};
    let closed = false;
    let header = "7DF";
    let module: number | undefined;

    const answer = (cmd: string): string => {
      if (cmd === "ATZ") {
        header = "7DF";
        module = undefined;
        return "SIMULATED ELM327 v1.5";
      }
      if (cmd === "ATDPN") return "A6";
      if (cmd.startsWith("ATSH")) header = cmd.slice(4);
      if (cmd.startsWith("ATCEA")) module = cmd.length > 5 ? parseInt(cmd.slice(5), 16) : undefined;
      if (cmd.startsWith("AT")) return "OK";
      const target = header === "6F1" ? module : header === "7DF" ? 0x7e0 : parseInt(header, 16);
      const r = target === undefined ? undefined : car.respond(target, fromHex(cmd));
      return r ? elmText(r) : "NO DATA";
    };

    return {
      simulated: true,
      write(line) {
        const cmd = line.replace("\r", "");
        log?.push(cmd);
        const over = reply?.(cmd, { header, module });
        if (over === null) return;
        const send = () => {
          if (closed) return;
          if (over === "UNPLUG") return lost();
          data(`${over ?? answer(cmd)}\r\r>`);
        };
        if (delayMs) setTimeout(send, delayMs);
        else queueMicrotask(send);
      },
      onData: (cb) => void (data = cb),
      onClose: (cb) => void (lost = cb),
      close: () => void (closed = true),
    };
  };
}
