import { isAbsolute, join, normalize, relative, sep } from "node:path";

/** The one address the window ever loads. A custom scheme, so no file:// and no web server. */
export const APP_SCHEME = "opendiag";
export const APP_HOST = "app";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_URL = `${APP_ORIGIN}/index.html`;

/** Nothing may load from anywhere but the app itself. No network, no frames, no forms. */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "media-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export const WEB_PREFERENCES = Object.freeze({
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  experimentalFeatures: false,
  spellcheck: false,
});

/** Only pages of our own scheme and host may be shown or requested. */
export function isAppUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

/**
 * May this IPC call be answered? Only the top frame of our own page, never a sub-frame, never a page from anywhere else.
 * The event's own frame is what is checked, so a page that was navigated away or a frame inside ours is refused.
 */
export function trustedSender(frame: { url: string } | null | undefined, isTopFrame: boolean): boolean {
  return frame !== null && frame !== undefined && isTopFrame && isAppUrl(frame.url);
}

/** Requests the window may make: our own pages, and data: images. Everything else is cancelled. */
export function isAllowedRequest(url: string): boolean {
  return isAppUrl(url) || url.startsWith("data:");
}

/**
 * Map an app URL to a file under `root`. Returns undefined for anything that would leave it
 * (dot-dot, absolute paths, encoded separators), so the protocol handler cannot read other files.
 */
export function resolveAppFile(root: string, url: string): string | undefined {
  if (!isAppUrl(url)) return undefined;
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url).pathname);
  } catch {
    return undefined;
  }
  if (pathname.includes("\0") || pathname.includes("\\")) return undefined;
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  if (isAbsolute(rel)) return undefined;
  const full = normalize(join(root, rel));
  const back = relative(root, full);
  if (back === "" || back.startsWith("..") || isAbsolute(back) || back.split(sep).includes("..")) return undefined;
  return full;
}

export const MIME: Readonly<Record<string, string>> = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
});
