/**
 * The browser preview helper (scripts/pro.ts --web) answers on a loopback port. A page from anywhere else in the same
 * browser can still send a request to a loopback port, and it arrives with the right Host. So the helper also looks at
 * Origin: a request that names another site is refused. A request with no Origin (the page's own GET, a local tool) is
 * left to the Host check.
 */
export function webRequestAllowed(host: string | undefined, origin: string | undefined, secFetchSite: string | undefined, expectedHost: string): boolean {
  if (host !== expectedHost) return false;
  if (origin !== undefined && origin !== `http://${expectedHost}`) return false;
  if (secFetchSite !== undefined && secFetchSite !== "same-origin" && secFetchSite !== "none") return false;
  return true;
}
