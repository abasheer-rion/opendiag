// Reads content/blog at build time, hands the pages their posts, and writes one HTML file per blog
// address plus the RSS and Atom feeds. The dev server also shows drafts.
import type { Plugin } from "vite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build, feed, newestFirst, pageHtml, pages, readPost, type BuiltPost } from "./src/lib/newsroom.ts";

const VIRTUAL = "virtual:opendiag-blog";
const DIRS = ["posts", "drafts"].map((d) => fileURLToPath(new URL(`./content/blog/${d}/`, import.meta.url)));

export function loadPosts(drafts = false, watch: (file: string) => void = () => {}): BuiltPost[] {
  const posts = DIRS.flatMap((dir) =>
    readdirSync(dir).filter((n) => n.endsWith(".md")).map((n) => {
      watch(dir + n);
      return readPost(n, readFileSync(dir + n, "utf8"));
    }),
  );
  if (new Set(posts.map((p) => p.slug)).size !== posts.length) throw new Error("two posts share a slug");
  return newestFirst(posts.filter((p) => drafts || p.status === "published")).map(build);
}

export function blog(): Plugin {
  let dev = false;
  return {
    name: "opendiag-blog",
    configResolved(c) {
      dev = c.command === "serve";
    },
    resolveId: (id) => (id === VIRTUAL ? `\0${VIRTUAL}` : null),
    load(id) {
      if (id !== `\0${VIRTUAL}`) return null;
      return `export const POSTS = ${JSON.stringify(loadPosts(dev, (f) => this.addWatchFile(f)))};\n`;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        if (path === "/blog/feed.xml" || path === "/blog/atom.xml") {
          res.setHeader("content-type", "application/xml; charset=utf-8");
          res.end(feed(path.endsWith("atom.xml") ? "atom" : "rss", loadPosts()));
          return;
        }
        if (/^\/(blog|authors|tags)(\/[a-z0-9-]+)*\/?$/.test(path)) req.url = "/blog/index.html";
        next();
      });
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const shell = bundle["blog/index.html"];
        if (!shell || shell.type !== "asset") throw new Error("blog/index.html was not built");
        const html = String(shell.source);
        const posts = loadPosts();
        for (const page of pages(posts)) {
          if (page.path === "/blog/") continue;
          this.emitFile({ type: "asset", fileName: `${page.path.slice(1)}index.html`, source: pageHtml(html, page) });
        }
        this.emitFile({ type: "asset", fileName: "blog/feed.xml", source: feed("rss", posts) });
        this.emitFile({ type: "asset", fileName: "blog/atom.xml", source: feed("atom", posts) });
      },
    },
  };
}
