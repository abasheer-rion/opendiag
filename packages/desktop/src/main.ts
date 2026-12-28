import { app, BrowserWindow, ipcMain, protocol, nativeTheme, session } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_CHANNELS } from "./contract.ts";
import { DesktopSession, createDispatcher, handleIpc } from "./handlers.ts";
import { APP_SCHEME, APP_URL, CSP, MIME, WEB_PREFERENCES, isAllowedRequest, isAppUrl, resolveAppFile, trustedSender } from "./security.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** build.ts copies the built web app here. */
const APP_ROOT = join(here, "..", "..", "app");
const PRELOAD = join(here, "preload.cjs");

// The app is always dark, so the title bar and system dialogs are too, even on a light system.
nativeTheme.themeSource = "dark";

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const dispatcher = createDispatcher(new DesktopSession());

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

/** Only our own page, in the top frame, may call in. */
function fromOurPage(e: IpcMainInvokeEvent): boolean {
  const f = e.senderFrame;
  return trustedSender(f, f !== null && f === e.sender.mainFrame);
}

function registerIpc(): void {
  for (const channel of ALLOWED_CHANNELS) {
    ipcMain.handle(channel, (e, args: unknown) =>
      fromOurPage(e) ? handleIpc(dispatcher, channel, args) : { ok: false, error: "refused" },
    );
  }
}

function openWindow(): void {
  const win = new BrowserWindow({
    width: 480,
    height: 820,
    minWidth: 360,
    title: "OpenDiag",
    show: false,
    webPreferences: { ...WEB_PREFERENCES, preload: PRELOAD },
  });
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

app.on("web-contents-created", (_e, wc) => {
  // Same rules for any contents ever created, not only our window.
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
});

void app.whenReady().then(() => {
  lockDownSession();
  registerIpc();
  openWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on("window-all-closed", () => {
  void dispatcher.invoke("session:disconnect", undefined).finally(() => app.quit());
});
