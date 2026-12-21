/**
 * OpenDiag Pro, stage 1 (simulator only).
 *
 *   node scripts/pro.ts --web [port]   build the window, serve it on 127.0.0.1 with a local helper (for a browser check)
 *   node scripts/pro.ts --run          build, then open the window in Electron
 *   node scripts/pro.ts --compile      build only
 *
 * Kept apart from build.ts on purpose: the read-only Mac app never contains the Pro code.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { MIME } from "../src/security.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { webRequestAllowed } from "../src/pro/web-guard.ts";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(desktop, "..", "..");
const ui = join(desktop, "pro-ui");
const out = join(desktop, "dist-pro");
const args = process.argv.slice(2);

function run(cmd: string, argv: string[], cwd = repo): void {
  console.log(`> ${[cmd, ...argv].join(" ")}`);
  execFileSync(cmd, argv, { cwd, stdio: "inherit" });
}

function buildWindow(): void {
  const vite = join(repo, "packages", "app", "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(vite)) throw new Error("run `pnpm install` first (vite is missing)");
  run(process.execPath, [vite, "build", "--config", join(ui, "vite.config.ts")], ui);
}

function compileMain(): void {
  rmSync(out, { recursive: true, force: true });
  run(process.execPath, [join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", join(desktop, "tsconfig.pro.build.json")]);
  cpSync(join(ui, "dist"), join(out, "pro-app"), { recursive: true });
  cpSync(join(repo, "packages", "core", "data"), join(out, "core", "data"), { recursive: true });
}

function serve(port: number): void {
  const dir = mkdtempSync(join(tmpdir(), "opendiag-pro-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const dispatcher = createProDispatcher(new ProSession(dir));
  const root = join(ui, "dist");
  const host = `127.0.0.1:${port}`;
  createServer(async (req, res) => {
    // Loopback only, and only our own page may call the helper.
    const h = req.headers;
    if (!webRequestAllowed(h.host, h.origin, h["sec-fetch-site"] as string | undefined, host)) return void res.writeHead(403).end();
    if (req.method === "POST" && req.url === "/pro-ipc") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      let body: { channel?: unknown; args?: unknown } = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        // falls through to "unknown channel"
      }
      const reply = await handleProIpc(dispatcher, body.channel, body.args);
      return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
    }
    const path = req.url === "/" || !req.url ? "/index.html" : decodeURIComponent(req.url.split("?")[0] ?? "/");
    const file = normalize(join(root, path));
    if (!file.startsWith(root) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  }).listen(port, "127.0.0.1", () => console.log(`OpenDiag Pro (simulator) on http://${host}/`));
}

buildWindow();
if (args.includes("--web")) {
  serve(Number(args[args.indexOf("--web") + 1]) || 5199);
} else {
  compileMain();
  if (args.includes("--run")) run(process.execPath, [join(desktop, "node_modules", "electron", "cli.js"), join(out, "desktop", "src", "pro", "main.js")], desktop);
}
