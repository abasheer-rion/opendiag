import { app, BrowserWindow, ipcMain, protocol, session } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_SCHEME, APP_URL, CSP, MIME, WEB_PREFERENCES, isAllowedRequest, isAppUrl, resolveAppFile } from "../security.ts";
import { PRO_ALLOWED } from "./contract.ts";
import { createProDispatcher, handleProIpc } from "./handlers.ts";
import { ProSession } from "./session.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** build.ts copies the built Pro window here. */
const APP_ROOT = join(here, "..", "..", "..", "pro-app");
const PRELOAD = join(here, "preload.cjs");

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Starts on the simulator. A real car is connected from the window, and writes to it need Real car mode.
let dispatcher: ReturnType<typeof createProDispatcher>;
let proSession: ProSession | undefined;

function lockDownSession(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !isAllowedRequest(d.url) }));
  ses.protocol.handle(APP_SCHEME, async (req) => {
    const file = resolveAppFile(APP_ROOT, req.url);
    const headers = { "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" };
    if (!file) return new Response("not found", { status: 404, headers });
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), { headers: { ...headers, "Content-Type": MIME[extname(file)] ?? "application/octet-stream" } });
    } catch {
      return new Response("not found", { status: 404, headers });
    }
  });
}

function fromOurPage(e: IpcMainInvokeEvent): boolean {
  const f = e.senderFrame;
  return f !== null && f === e.sender.mainFrame && isAppUrl(f.url);
}

function registerIpc(): void {
  for (const channel of PRO_ALLOWED) {
    ipcMain.handle(channel, (e, args: unknown) => (fromOurPage(e) ? handleProIpc(dispatcher, channel, args) : { ok: false, error: "refused" }));
  }
}

function openWindow(): void {
  const win = new BrowserWindow({ width: 1180, height: 820, minWidth: 720, title: "OpenDiag Pro", show: false, backgroundColor: "#141414", webPreferences: { ...WEB_PREFERENCES, preload: PRELOAD } });
  win.once("ready-to-show", () => win.show());
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
  wc.on("will-redirect", (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
  wc.on("will-attach-webview", (e) => e.preventDefault());
  void win.loadURL(APP_URL);
}

void app.whenReady().then(() => {
  // A second copy of every saved copy goes to the Documents folder, outside the vault.
  proSession = new ProSession(join(app.getPath("userData"), "pro"), { mirrorDir: join(app.getPath("documents"), "OpenDiag backup copies") });
  dispatcher = createProDispatcher(proSession);
  lockDownSession();
  registerIpc();
  openWindow();
});

// Give the car's lock back on every way out. A crash leaves it to expire, and the next window takes it over.
app.on("before-quit", () => proSession?.close());
process.on("exit", () => proSession?.close());
app.on("window-all-closed", () => app.quit());
