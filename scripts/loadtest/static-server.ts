/**
 * Local stand-in for the website host: serves the built site (packages/site/dist) on 127.0.0.1 only.
 * Mimics what matters for load: the cache headers from packages/site/public/_headers, a 308 from /dir to /dir/,
 * ETag and 304, gzip made once at start (the real edge compresses for free, so this server does not pay for it per request).
 * It is a ceiling for the test machine, not a forecast for the real host. See docs/ops/capacity.md.
 *
 *   node scripts/loadtest/static-server.ts [--port 8788] [--dir packages/site/dist]
 */
import { createServer } from "node:http";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { extname, join, resolve } from "node:path";

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? String(process.argv[i + 1]) : def;
};
const PORT = Number(arg("port", "8788"));
const ROOT = resolve(arg("dir", "packages/site/dist"));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".xml": "application/xml", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png",
  ".jpg": "image/jpeg", ".woff2": "font/woff2", ".webp": "image/webp",
};
const TEXT = new Set([".html", ".js", ".css", ".json", ".svg", ".xml", ".txt", ".webmanifest"]);

type Entry = { body: Buffer; gz: Buffer | null; type: string; etag: string; cache: string };
const files = new Map<string, Entry>();
const walk = (dir: string): void => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else {
      const ext = extname(name);
      const body = readFileSync(p);
      const url = "/" + p.slice(ROOT.length + 1);
      files.set(url, {
        body,
        gz: TEXT.has(ext) ? gzipSync(body) : null,
        type: TYPES[ext] ?? "application/octet-stream",
        etag: `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`,
        cache: url.startsWith("/assets/") ? "public, max-age=31536000, immutable" : url === "/version.json" ? "no-store" : "public, max-age=0, must-revalidate",
      });
    }
  }
};
walk(ROOT);

const SECURITY = { "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
let served = 0;
const server = createServer((req, res) => {
  served++;
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  let path = decodeURIComponent(url.pathname);
  if (path === "/__stats") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ served, files: files.size }));
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" });
    res.end();
    return;
  }
  if (path.includes("..")) {
    res.writeHead(400);
    res.end();
    return;
  }
  let e = files.get(path);
  if (!e && !path.endsWith("/") && files.has(path + "/index.html")) {
    res.writeHead(308, { location: path + "/" + url.search });
    res.end();
    return;
  }
  if (!e && path.endsWith("/")) e = files.get(path + "index.html");
  let status = 200;
  if (!e) {
    e = files.get("/404.html");
    status = 404;
    if (!e) {
      res.writeHead(404);
      res.end();
      return;
    }
  }
  const headers: Record<string, string | number> = { ...SECURITY, "content-type": e.type, "cache-control": e.cache, etag: e.etag, vary: "accept-encoding" };
  if (status === 200 && req.headers["if-none-match"] === e.etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  const useGz = e.gz !== null && String(req.headers["accept-encoding"] ?? "").includes("gzip");
  const payload = useGz && e.gz ? e.gz : e.body;
  if (useGz) headers["content-encoding"] = "gzip";
  headers["content-length"] = payload.length;
  res.writeHead(status, headers);
  res.end(req.method === "HEAD" ? undefined : payload);
});
server.keepAliveTimeout = 30_000;
server.listen(PORT, "127.0.0.1", () => console.log(`static-server: ${files.size} files from ${ROOT} on http://127.0.0.1:${PORT}`));
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => server.close(() => process.exit(0)));
