// The blog's content model: posts are Markdown files with front matter between two +++ lines
// (content/blog/). Pure functions only, so the build and the tests share them. How to write one:
// docs/guides/writing-a-blog-post.md.

export const HOST = "https://opendiag.endyland.com";
export const PAGE_SIZE = 12;

export const TYPES = ["Research", "Analysis", "Opinion", "Explainer", "Project update"] as const;
export type PostType = (typeof TYPES)[number];
export type Stance = "Fact-based reporting" | "Analysis" | "Opinion";

export const ALLOWED: Record<PostType, readonly Stance[]> = {
  Research: ["Fact-based reporting", "Analysis"],
  Analysis: ["Analysis"],
  Opinion: ["Opinion"],
  Explainer: ["Fact-based reporting", "Analysis"],
  "Project update": ["Fact-based reporting"],
};

export const STANCE_NOTES: Record<Stance, string> = {
  "Fact-based reporting": "Reports what happened or what was built. Every claim can be checked in the project's files.",
  Analysis: "Interprets sourced facts. The reasoning is shown and the sources are listed below.",
  Opinion: "The writer's view, argued from the sources below.",
};

/** Real people only. Nobody is made up. */
export const AUTHORS: Record<string, { name: string; role: string }> = {
  ayan: { name: "Ayan Basheer", role: "OpenDiag" },
};

export const DISCLOSURE = "OpenDiag has not been tried on a real adapter or car. Use at your own risk.";

export interface Source { id: string; title: string; url: string; publisher?: string }
export interface Hero { src: string; alt: string; credit: string; width: number; height: number; caption?: string }
export interface Correction { date: string; text: string }

export interface Post {
  slug: string;
  title: string;
  dek: string;
  date: string;
  updated?: string;
  type: PostType;
  stance: Stance;
  status: "draft" | "review" | "published";
  authors: string[];
  tags: string[];
  related: string[];
  featured: boolean;
  hero?: Hero;
  sources: Source[];
  corrections: Correction[];
  body: string;
}

export interface BuiltPost extends Omit<Post, "body"> {
  html: string;
  minutes: number;
}

// ---------------------------------------------------------------- front matter

type Table = Record<string, unknown>;

/** The small part of TOML that posts use: key = value, [table] and [[list of tables]]. Anything else is an error. */
export function parseFrontMatter(text: string): { meta: Table; body: string } {
  const m = /^\+\+\+\n([\s\S]*?)\n\+\+\+\n?/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) throw new Error("no front matter: the file starts with a +++ line, fields, and another +++ line");
  const meta: Table = {};
  let into = meta;
  for (const line of m[1]!.split("\n").map((l) => l.trim())) {
    if (!line || line.startsWith("#")) continue;
    const list = /^\[\[([a-z_]+)\]\]$/.exec(line);
    if (list) {
      into = {};
      ((meta[list[1]!] ??= []) as Table[]).push(into);
      continue;
    }
    const table = /^\[([a-z_]+)\]$/.exec(line);
    if (table) {
      into = {};
      meta[table[1]!] = into;
      continue;
    }
    const pair = /^([a-z_]+)\s*=\s*(.+)$/.exec(line);
    if (!pair) throw new Error(`cannot read the line: ${line}`);
    const value = pair[2]!;
    try {
      into[pair[1]!] = /^\d{4}-\d\d-\d\d$/.test(value) ? value : JSON.parse(value);
    } catch {
      throw new Error(`cannot read the value: ${line}`);
    }
  }
  return { meta, body: m.input.slice(m[0].length) };
}

const CITE = /\[\^([A-Za-z0-9_-]+)\]/g;
const DATE = /^\d{4}-\d\d-\d\d$/;

/** Reads one file and applies every rule. Throws with all the problems at once. */
export function readPost(file: string, text: string): Post {
  const { meta, body } = parseFrontMatter(text);
  const post = { tags: [], related: [], sources: [], corrections: [], featured: false, ...meta, body } as unknown as Post;
  const bad: string[] = [];
  for (const k of ["title", "dek", "slug", "date", "type", "stance", "status"] as const) if (!post[k]) bad.push(`missing ${k}`);
  if (post.slug && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(post.slug)) bad.push("slug: lower case, digits and hyphens");
  if (["page", "category", "feed", "authors", "tags"].includes(post.slug)) bad.push("slug is reserved");
  if (post.date && !DATE.test(post.date)) bad.push("date: YYYY-MM-DD");
  if (file !== `${post.date}-${post.slug}.md`) bad.push("the file name must be <date>-<slug>.md");
  if (!TYPES.includes(post.type)) bad.push(`type must be one of ${TYPES.join(", ")}`);
  else if (!ALLOWED[post.type].includes(post.stance)) bad.push(`a ${post.type} post cannot carry the label ${post.stance}`);
  if (!["draft", "review", "published"].includes(post.status)) bad.push("status: draft, review or published");
  if (!post.authors?.length || post.authors.some((a) => !AUTHORS[a])) bad.push("authors must be ids from AUTHORS");
  if (post.tags.some((t) => !/^[a-z0-9][a-z0-9-]*$/.test(t))) bad.push("tags: lower case and hyphens");
  if ((post.type === "Research" || post.type === "Analysis") && !post.sources.length) bad.push(`${post.type} posts list their sources`);
  for (const s of post.sources) if (!s.id || !s.title || !/^https:\/\//.test(s.url ?? "")) bad.push("each source needs id, title and an https url");
  for (const [, id] of body.matchAll(CITE)) if (!post.sources.some((s) => s.id === id)) bad.push(`[^${id}] has no source`);
  const h = post.hero;
  if (h && !(h.src?.startsWith("/") && h.alt && h.credit && h.width > 0 && h.height > 0)) bad.push("hero needs src, alt, credit, width and height");
  for (const c of post.corrections) if (!DATE.test(c.date ?? "") || !c.text) bad.push("each correction needs date and text");
  if (/[—–‘’“”…]/.test(text)) bad.push("no long dashes, curly quotes or ellipsis characters");
  if (bad.length) throw new Error(`${file}: ${bad.join("; ")}`);
  return post;
}

// ---------------------------------------------------------------- Markdown

export const escapeHtml = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Headings, paragraphs, lists, tables, fenced code, quotes, pull quotes, notes, bold, italic, code, links and [^id]. Raw HTML is shown as text. */
export function renderMarkdown(md: string, sources: readonly Source[] = []): string {
  const inline = (text: string): string => {
    const pat = /\[\^([A-Za-z0-9_-]+)\]|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|\*(.+?)\*|`([^`]+)`/g;
    let out = "";
    let pos = 0;
    for (const m of text.matchAll(pat)) {
      out += escapeHtml(text.slice(pos, m.index));
      pos = m.index + m[0].length;
      const [, cite, label, href, strong, em, code] = m;
      if (cite) {
        const n = sources.findIndex((s) => s.id === cite) + 1;
        out += `<sup class="nr-cite"><a href="#source-${n}" aria-label="Source ${n}">[${n}]</a></sup>`;
      } else if (label) {
        // An unknown kind of address keeps the words and drops the link.
        out += /^(https:\/\/|\/(?!\/)|#)/.test(href!) ? `<a href="${escapeHtml(href!)}">${inline(label)}</a>` : inline(label);
      } else if (strong) out += `<strong>${inline(strong)}</strong>`;
      else if (em) out += `<em>${inline(em)}</em>`;
      else out += `<code>${escapeHtml(code!)}</code>`;
    }
    return out + escapeHtml(text.slice(pos));
  };

  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  const item = /^\s*(?:[-*]|\d+\.)\s+(.*)$/;
  let i = 0;
  const take = (keep: (l: string) => boolean): string[] => {
    const got: string[] = [];
    while (i < lines.length && keep(lines[i]!)) got.push(lines[i++]!);
    return got;
  };
  while (i < lines.length) {
    const s = lines[i]!.trim();
    const heading = /^(#{2,3})\s+(.*)$/.exec(s);
    if (!s) i++;
    else if (s.startsWith("```")) {
      i++;
      out.push(`<pre><code>${escapeHtml(take((l) => !l.trim().startsWith("```")).join("\n"))}</code></pre>`);
      i++;
    } else if (heading) {
      const id = heading[2]!.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      out.push(`<h${heading[1]!.length} id="${id}">${inline(heading[2]!)}</h${heading[1]!.length}>`);
      i++;
    } else if (s.startsWith(">")) {
      const text = take((l) => l.trim().startsWith(">")).map((l) => l.replace(/^\s*>\s?/, "").trim()).join(" ").trim();
      const kind = /^\[!(pull|note)\]\s*(.*)$/i.exec(text);
      if (!kind) out.push(`<blockquote><p>${inline(text)}</p></blockquote>`);
      else if (kind[1]!.toLowerCase() === "pull") out.push(`<figure class="nr-pull"><blockquote><p>${inline(kind[2]!)}</p></blockquote></figure>`);
      else out.push(`<aside class="nr-note"><p>${inline(kind[2]!)}</p></aside>`);
    } else if (s.startsWith("|")) {
      const rows = take((l) => l.trim().startsWith("|")).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      const hasHead = rows[1]?.every((c) => /^:?-{3,}:?$/.test(c)) ?? false;
      const head = hasHead ? `<thead><tr>${rows[0]!.map((c) => `<th scope="col">${inline(c)}</th>`).join("")}</tr></thead>` : "";
      const bodyRows = rows.slice(hasHead ? 2 : 0).map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("");
      out.push(`<div class="nr-table" tabindex="0"><table>${head}<tbody>${bodyRows}</tbody></table></div>`);
    } else if (item.test(lines[i]!)) {
      const tag = /^\s*\d+\./.test(lines[i]!) ? "ol" : "ul";
      const items: string[] = [];
      for (const l of take((x) => x.trim() !== "")) {
        const m = item.exec(l);
        if (m) items.push(m[1]!);
        else items[items.length - 1] += ` ${l.trim()}`;
      }
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</${tag}>`);
    } else {
      const para = [lines[i++]!, ...take((l) => l.trim() !== "" && !/^\s*(#{2,3}\s|>|\||```|(?:[-*]|\d+\.)\s)/.test(l))];
      out.push(`<p>${inline(para.map((l) => l.trim()).join(" "))}</p>`);
    }
  }
  return out.join("\n");
}

export function build(post: Post): BuiltPost {
  const { body, ...rest } = post;
  const words = body.match(/[A-Za-z0-9']+/g)?.length ?? 0;
  return { ...rest, html: renderMarkdown(body, post.sources), minutes: Math.max(1, Math.round(words / 230)) };
}

/** Newest first; a featured post leads among posts of the same day. */
export const newestFirst = <T extends { date: string; featured: boolean; slug: string }>(posts: readonly T[]): T[] =>
  [...posts].sort((a, b) => b.date.localeCompare(a.date) || Number(b.featured) - Number(a.featured) || a.slug.localeCompare(b.slug));

// ---------------------------------------------------------------- addresses

export const typeSlug = (t: string): string => t.toLowerCase().replace(/ /g, "-");
export const postPath = (slug: string): string => `/blog/${slug}/`;

export function fmtDate(d: string): string {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export type Route =
  | { kind: "list"; type?: PostType; tag?: string; author?: string; page: number }
  | { kind: "post"; slug: string }
  | { kind: "tags" }
  | { kind: "authors" }
  | { kind: "missing" };

export function route(pathname: string): Route {
  const [a, b, c, d] = pathname.replace(/index\.html$/, "").split("/").filter(Boolean);
  if (a === "authors") return b ? { kind: "list", author: b, page: 1 } : { kind: "authors" };
  if (a === "tags") return b ? { kind: "list", tag: b, page: 1 } : { kind: "tags" };
  if (a !== "blog") return { kind: "missing" };
  if (!b) return { kind: "list", page: 1 };
  if (b === "page" && Number(c) > 0) return { kind: "list", page: Number(c) };
  if (b === "category") {
    const type = TYPES.find((t) => typeSlug(t) === c);
    return type && !d ? { kind: "list", type, page: 1 } : { kind: "missing" };
  }
  return c ? { kind: "missing" } : { kind: "post", slug: b };
}

export interface Page { path: string; title: string; description: string; post?: BuiltPost }

const LEDE = "Explainers, project updates and opinion about OpenDiag.";
export const BLOG_LEDE = LEDE;

/** Every address the blog answers, for the built pages and the sitemap. */
export function pages(posts: readonly BuiltPost[]): Page[] {
  const list: Page[] = [{ path: "/blog/", title: "OpenDiag blog", description: LEDE }];
  for (const p of posts) list.push({ path: postPath(p.slug), title: `${p.title} — OpenDiag`, description: p.dek, post: p });
  for (let n = 2; n <= Math.ceil((posts.length - 1) / PAGE_SIZE); n++) list.push({ path: `/blog/page/${n}/`, title: `Blog, page ${n} — OpenDiag`, description: LEDE });
  for (const t of TYPES) if (posts.some((p) => p.type === t)) list.push({ path: `/blog/category/${typeSlug(t)}/`, title: `${t} posts — OpenDiag`, description: LEDE });
  list.push({ path: "/authors/", title: "Authors — OpenDiag", description: "Who writes the OpenDiag blog." });
  for (const [id, a] of Object.entries(AUTHORS)) list.push({ path: `/authors/${id}/`, title: `${a.name} — OpenDiag`, description: `Posts by ${a.name}.` });
  list.push({ path: "/tags/", title: "Tags — OpenDiag", description: "OpenDiag blog posts by tag." });
  for (const t of [...new Set(posts.flatMap((p) => p.tags))].sort()) list.push({ path: `/tags/${t}/`, title: `Posts tagged ${t} — OpenDiag`, description: `OpenDiag blog posts tagged ${t}.` });
  return list;
}

/** The built /blog/ page, re-addressed: its own title, description, canonical and share tags. */
export function pageHtml(shell: string, page: Page): string {
  const url = `${HOST}${page.path}`;
  const t = escapeHtml(page.title);
  const d = escapeHtml(page.description);
  const p = page.post;
  const article = p
    ? `<meta property="article:published_time" content="${p.date}">\n<meta property="article:modified_time" content="${p.updated ?? p.date}">\n<meta property="article:section" content="${p.type}">\n`
    : "";
  let html = shell
    .replace(/<title>.*?<\/title>/, () => `<title>${t}</title>`)
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*/g, (_, a: string) => a + d)
    .replace(/(<meta property="og:title" content=")[^"]*/, (_, a: string) => a + t)
    .replace(/(<meta property="og:url" content=")[^"]*/, (_, a: string) => a + url)
    .replace(/(<link rel="canonical" href=")[^"]*/, (_, a: string) => a + url)
    .replace("</head>", () => `${article}</head>`);
  if (p) html = html.replace('property="og:type" content="website"', 'property="og:type" content="article"');
  // A post with its own picture names that one, with its size and words.
  const h = p?.hero;
  if (h) {
    for (const [tag, value] of [["og:image", `${HOST}${h.src}`], ["og:image:width", `${h.width}`], ["og:image:height", `${h.height}`], ["og:image:alt", escapeHtml(h.alt)]]) {
      html = html.replace(new RegExp(`(<meta property="${tag}" content=")[^"]*`), (_, a: string) => a + value);
    }
  }
  return html;
}

export function feed(kind: "rss" | "atom", posts: readonly BuiltPost[]): string {
  const e = escapeHtml;
  const top = posts.slice(0, 20);
  const self = `${HOST}/blog/${kind === "rss" ? "feed.xml" : "atom.xml"}`;
  const stamp = (d: string) => `${d}T12:00:00Z`;
  const by = (p: BuiltPost) => e(p.authors.map((a) => AUTHORS[a]!.name).join(", "));
  if (kind === "rss") {
    const items = top.map((p) => `<item><title>${e(p.title)}</title><link>${HOST}${postPath(p.slug)}</link><guid>${HOST}${postPath(p.slug)}</guid><pubDate>${new Date(stamp(p.date)).toUTCString()}</pubDate><category>${p.type}</category><dc:creator>${by(p)}</dc:creator><description>${e(p.dek)}</description></item>`).join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>OpenDiag blog</title><link>${HOST}/blog/</link><description>${e(LEDE)}</description><atom:link href="${self}" rel="self" type="application/rss+xml"/>\n${items}\n</channel></rss>\n`;
  }
  const entries = top.map((p) => `<entry><title>${e(p.title)}</title><link href="${HOST}${postPath(p.slug)}"/><id>${HOST}${postPath(p.slug)}</id><published>${stamp(p.date)}</published><updated>${stamp(p.updated ?? p.date)}</updated><author><name>${by(p)}</name></author><summary>${e(p.dek)}</summary></entry>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title>OpenDiag blog</title><id>${HOST}/blog/</id><link href="${HOST}/blog/"/><link href="${self}" rel="self"/><updated>${stamp(top[0]?.date ?? "2026-12-13")}</updated>\n${entries}\n</feed>\n`;
}
