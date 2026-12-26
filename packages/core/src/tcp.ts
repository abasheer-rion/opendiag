import net from "node:net";
import { TimeoutError } from "./util.ts";

/** Open a TCP connection with Nagle off and TCP keepalive on, or give up after `timeoutMs`. Never follows a name twice: callers pass a number address. */
export function connectSocket(host: string, port: number, timeoutMs: number, localAddress?: string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    // `localAddress` ties the connection to one network of this computer, so it cannot leave through another.
    const s = net.connect({ host, port, ...(localAddress === undefined ? {} : { localAddress }) });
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
