// The car engine the pages use. No UI here. See link.ts, scan.ts, live.ts, history.ts and sim.ts.
import { createCarLink, releaseOnPageHide } from "./link.ts";

export * from "./history.ts";
export * from "./link.ts";
export * from "./live.ts";
export * from "./scan.ts";
export * from "./sim.ts";
export { ConnectError, type Failure, type Opener } from "../connect/session.ts";
export { pickBluetooth, pickSerial, support } from "../connect/transports.ts";

/** The app's one connection: it stays open as the reader moves between pages. */
export const carLink = createCarLink();
if (typeof window !== "undefined") releaseOnPageHide(carLink, window);
