import { app, BrowserWindow, dialog, ipcMain, protocol, nativeTheme, session, shell } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_SCHEME, APP_URL, CSP, MIME, WEB_PREFERENCES, isAllowedRequest, isAppUrl, resolveAppFile, trustedSender } from "../security.ts";
import { STRICT_POLICY } from "../../../core/src/link-trust.ts";
import { PRO_ALLOWED } from "./contract.ts";
import { createProDispatcher, handleProIpc } from "./handlers.ts";
import { ProSession } from "./session.ts";
import { fetchManifestText } from "./update.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** build.ts copies the built Pro window here. */
const APP_ROOT = join(here, "..", "..", "..", "pro-app");
const PRELOAD = join(here, "preload.cjs");

/**
 * Launch check, started by the smoke script only (pnpm --filter @opendiag/desktop pro:smoke). It uses a throw-away data folder,
 * keeps the window hidden, waits until the window has drawn and the simulator answers, prints one result line and quits.
 * It changes no guard: the same window, the same checks, the same simulator start.
 */
const SMOKE = process.argv.includes("--opendiag-smoke");
if (SMOKE) app.setPath("userData", mkdtempSync(join(tmpdir(), "opendiag-pro-smoke-")));

// The app is always dark, so the title bar and system dialogs are too, even on a light system.
nativeTheme.themeSource = "dark";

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
  // No proxy, ever: nothing the window does goes through a middle man. Adapter traffic does not use this session at all.
  void ses.setProxy({ mode: "direct" });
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
  return trustedSender(f, f !== null && f === e.sender.mainFrame);
}

function registerIpc(): void {
  for (const channel of PRO_ALLOWED) {
    ipcMain.handle(channel, (e, args: unknown) => (fromOurPage(e) ? handleProIpc(dispatcher, channel, args) : { ok: false, error: "refused" }));
  }
}

function smokeRun(wc: Electron.WebContents): void {
  const errors: string[] = [];
  let failedLoad = "";
  wc.on("console-message", (e) => {
    if (e.level === "error") errors.push(String(e.message).slice(0, 200));
  });
  wc.on("did-fail-load", (_e, code, desc) => {
    failedLoad = `${code} ${desc}`;
  });
  const done = (ok: boolean, detail: Record<string, unknown>): void => {
    console.log(`SMOKE-RESULT ${JSON.stringify({ ok, pid: process.pid, version: app.getVersion(), ...detail })}`);
    app.exit(ok ? 0 : 1);
  };
  const started = Date.now();
  const poll = async (): Promise<void> => {
    try {
      const r = (await wc.executeJavaScript(`(async () => { const s = await window.opendiagPro.status(); return { stage: s.stage, drawn: (document.getElementById("root")?.childElementCount ?? 0) > 0, title: document.title }; })()`)) as { stage: string; drawn: boolean; title: string };
      if (r.drawn && r.stage === "simulator") {
        await new Promise((res) => setTimeout(res, 1500)); // let late console errors arrive
        return done(errors.length === 0 && failedLoad === "", { stage: r.stage, errors, failedLoad });
      }
    } catch {
      // the page is not there yet
    }
    if (Date.now() - started > 25_000) return done(false, { reason: "the window never reported ready", errors, failedLoad });
    setTimeout(() => void poll(), 300);
  };
  wc.once("did-finish-load", () => void poll());
}

function openWindow(): void {
  const win = new BrowserWindow({ width: 1180, height: 820, minWidth: 720, title: "OpenDiag Pro", show: false, backgroundColor: "#141414", webPreferences: { ...WEB_PREFERENCES, preload: PRELOAD } });
  if (!SMOKE) win.once("ready-to-show", () => win.show());
  const wc = win.webContents;
  if (SMOKE) smokeRun(wc);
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
  // Same rules for any contents ever created, not only our window: no new windows, no webviews, no navigation away.
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-attach-webview", (e) => e.preventDefault());
  wc.on("will-navigate", (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
});

void app.whenReady().then(() => {
  // A second copy of every saved copy goes to the Documents folder, outside the vault.
  const userData = app.getPath("userData");
  // Update checks: this app's version, and how to open the download page. Nothing else leaves the app, and only on a click.
  const update = { version: app.getVersion(), fetchText: fetchManifestText, openExternal: (url: string) => shell.openExternal(url) };
  // The only way a backup file gets a path: the owner picks it in the system's own save or open dialog. The window never names one.
  const files = {
    pickSave: async (suggestedName: string): Promise<string | undefined> => {
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const report = suggestedName.endsWith(".html");
      const o = { title: report ? "Save the car report" : "Save the backup file", defaultPath: join(app.getPath("documents"), suggestedName), filters: report ? [{ name: "Car report (web page)", extensions: ["html"] }] : [{ name: "OpenDiag backup", extensions: ["odbk"] }], properties: ["createDirectory" as const, "showOverwriteConfirmation" as const] };
      const r = await (win ? dialog.showSaveDialog(win, o) : dialog.showSaveDialog(o));
      return r.canceled ? undefined : r.filePath;
    },
    pickSaveCsv: async (suggestedName: string): Promise<string | undefined> => {
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const o = { title: "Save the recording as a spreadsheet file", defaultPath: join(app.getPath("documents"), suggestedName), filters: [{ name: "Spreadsheet file", extensions: ["csv"] }], properties: ["createDirectory" as const, "showOverwriteConfirmation" as const] };
      const r = await (win ? dialog.showSaveDialog(win, o) : dialog.showSaveDialog(o));
      return r.canceled ? undefined : r.filePath;
    },
    pickOpen: async (): Promise<string | undefined> => {
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const o = { title: "Open a backup file", defaultPath: app.getPath("documents"), filters: [{ name: "OpenDiag backup", extensions: ["odbk"] }], properties: ["openFile" as const] };
      const r = await (win ? dialog.showOpenDialog(win, o) : dialog.showOpenDialog(o));
      return r.canceled ? undefined : r.filePaths[0];
    },
  };
  proSession = new ProSession(join(userData, "pro"), { security: { policy: STRICT_POLICY }, files, mirrorDir: SMOKE ? join(userData, "backup-copies") : join(app.getPath("documents"), "OpenDiag backup copies"), update });
  dispatcher = createProDispatcher(proSession);
  lockDownSession();
  registerIpc();
  openWindow();
});

// Give the car's lock back on every way out. A crash leaves it to expire, and the next window takes it over.
app.on("before-quit", () => proSession?.close());
process.on("exit", () => proSession?.close());
app.on("window-all-closed", () => app.quit());
