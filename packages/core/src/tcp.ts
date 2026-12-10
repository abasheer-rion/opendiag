import net from "node:net";
import { TimeoutError } from "./util.ts";

/** Open a TCP connection with Nagle off and TCP keepalive on, or give up after `timeoutMs`. */
export function connectSocket(host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port });
    s.setNoDelay(true);
    s.setKeepAlive(true, 5000);
    const timer = setTimeout(() => {
      s.destroy();
      reject(new TimeoutError(`connect to ${host}:${port} timed out`));
    }, timeoutMs);
    s.once("connect", () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}
