/**
 * Turn what the adapter or the car code says into one plain sentence for the person using the app.
 * The raw message is only used when nothing here matches.
 */
export type ErrorContext = "connect" | "read";

export function plainError(e: unknown, ctx: ErrorContext = "read"): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (/ECONNREFUSED|connection refused/i.test(raw)) {
    return "The adapter refused the connection. Check that it is switched on and that the address and port are right.";
  }
  if (/ENET connection closed|DoIP connection closed|ECONNRESET|EPIPE|connection lost|socket (hang up|closed)|transport not open/i.test(raw)) {
    return "Link lost. The adapter stopped answering. Check the cable or WiFi, then go back and connect again.";
  }
  if (/ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EADDRNOTAVAIL|connect to .* timed out/i.test(raw)) {
    return "Adapter not found at that address. Check the cable or WiFi and the address, then try again.";
  }
  if (/not connected/i.test(raw)) return "Not connected. Go back and pick an adapter first.";
  if (/negative response/i.test(raw)) return "The car refused that read. Nothing was changed.";
  if (/read-only/i.test(raw)) return "This build only reads. It cannot change or clear anything.";
  if (/timed out|gave up|no answer/i.test(raw)) {
    return ctx === "connect"
      ? "Adapter not found at that address. Check the cable or WiFi and the address, then try again."
      : "The car did not answer in time. Check the ignition is on and try again.";
  }
  if (/^refused$/i.test(raw)) return "The app refused that request.";
  return raw.length > 0 ? raw : "Something went wrong.";
}
