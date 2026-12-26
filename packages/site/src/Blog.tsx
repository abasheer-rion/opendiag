import { useEffect, useRef, useState } from "react";
import { Button, SearchInput } from "@opendiag/ui";
import { POSTS } from "virtual:opendiag-blog";
import { followHash } from "./lib/focus.ts";
import { AUTHORS, BLOG_LEDE, DISCLOSURE, HOST, PAGE_SIZE, STANCE_NOTES, TYPES, fmtDate, pages, postPath, route, typeSlug, type BuiltPost, type Route } from "./lib/newsroom.ts";
import { SiteBottom } from "./components/SiteBottom.tsx";
import { SiteTop } from "./components/SiteTop.tsx";
import { Crumbs } from "./components/Crumbs.tsx";
import "./reading.css";
import "./blog.css";

const names = (p: BuiltPost) => p.authors.map((a) => AUTHORS[a]!.name).join(" and ");

function Stance({ post }: { post: BuiltPost }) {
  return <span className="nr-stance" data-stance={post.stance}>{post.stance}</span>;
}

function Meta({ post }: { post: BuiltPost }) {
  return (
    <span className="nr-meta">
      <Stance post={post} />
      {post.type !== post.stance && <span>{post.type}</span>}
      <span>{names(post)}</span>
      <time dateTime={post.date}>{fmtDate(post.date)}</time>
      <span>{post.minutes} min read</span>
      {post.status !== "published" && <span>Draft</span>}
    </span>
  );
}

function Thumb({ post }: { post: BuiltPost }) {
  return (
    <span className="nr-thumb">
      {post.hero ? <img src={post.hero.src} alt="" width={post.hero.width} height={post.hero.height} loading="lazy" decoding="async" /> : <span>{post.type}</span>}
    </span>
  );
}

function Card({ post, level = 2 }: { post: BuiltPost; level?: 2 | 3 }) {
  const H = `h${level}` as const;
  return (
    <li className="nr-card rv">
      <a href={postPath(post.slug)}>
        <Thumb post={post} />
        <H>{post.title}</H>
        <p>{post.dek}</p>
        <Meta post={post} />
      </a>
    </li>
  );
}

function List({ at }: { at: Extract<Route, { kind: "list" }> }) {
  const [query, setQuery] = useState("");
  const author = at.author ? AUTHORS[at.author] : undefined;
  const posts = POSTS.filter((p) => (!at.type || p.type === at.type) && (!at.tag || p.tags.includes(at.tag)) && (!at.author || p.authors.includes(at.author)));
  const q = query.trim().toLowerCase();
  const hits = q ? POSTS.filter((p) => `${p.title} ${p.dek} ${p.type} ${p.tags.join(" ")} ${names(p)}`.toLowerCase().includes(q)) : null;
  const feature = !at.type && !at.tag && !at.author ? posts[0] : undefined;
  const rest = feature ? posts.slice(1) : posts;
  // Only the unfiltered list has page addresses; a filtered one shows everything.
  const size = at.type || at.tag || at.author ? rest.length || 1 : PAGE_SIZE;
  const count = Math.max(1, Math.ceil(rest.length / size));
  const chunk = rest.slice((at.page - 1) * size, at.page * size);
  const pageHref = (n: number) => (n === 1 ? "/blog/" : `/blog/page/${n}/`);
  return (
    <>
      <Crumbs trail={[{ label: "Home", href: "/" }, { label: "Blog", href: author || at.tag ? "/blog/" : undefined }, ...(author ? [{ label: author.name }] : at.tag ? [{ label: `Tagged ${at.tag}` }] : [])]} />
      <h1>{author ? author.name : at.tag ? `Tagged ${at.tag}` : "Blog"}</h1>
      <p className="nr-lede">{author ? `${author.role}. Posts by ${author.name}.` : BLOG_LEDE}</p>
      <nav className="nr-filters" aria-label="Blog categories">
        <a href="/blog/" aria-current={!at.type && !at.tag && !at.author ? "page" : undefined}>All</a>
        {TYPES.filter((t) => POSTS.some((p) => p.type === t)).map((t) => <a key={t} href={`/blog/category/${typeSlug(t)}/`} aria-current={at.type === t ? "page" : undefined}>{t}</a>)}
      </nav>
      <div className="nr-search" role="search"><SearchInput value={query} onChange={setQuery} placeholder="Search the blog" /></div>
      <p className="nr-count" role="status">{hits ? `${hits.length} ${hits.length === 1 ? "post matches" : "posts match"}` : ""}</p>
      {hits ? (
        <ul className="nr-grid">{hits.map((p) => <Card key={p.slug} post={p} />)}</ul>
      ) : (
        <>
          {feature && at.page === 1 && (
            <a className="nr-feature rv" href={postPath(feature.slug)}>
              <Thumb post={feature} />
              <span><h2>{feature.title}</h2><p>{feature.dek}</p><Meta post={feature} /></span>
            </a>
          )}
          {chunk.length > 0 ? <ul className="nr-grid">{chunk.map((p) => <Card key={p.slug} post={p} />)}</ul> : !feature && <p>No posts here yet.</p>}
          {count > 1 && (
            <nav className="nr-pager" aria-label="Pages">
              {at.page > 1 ? <a href={pageHref(at.page - 1)}>Newer posts</a> : <span />}
              <span>Page {at.page} of {count}</span>
              {at.page < count ? <a href={pageHref(at.page + 1)}>Older posts</a> : <span />}
            </nav>
          )}
        </>
      )}
      <p className="nr-feeds">Follow the blog: <a href="/blog/feed.xml">RSS</a> <a href="/blog/atom.xml">Atom</a> <a href="/authors/">Authors</a> <a href="/tags/">Tags</a></p>
    </>
  );
}

function Article({ post }: { post: BuiltPost }) {
  const [copied, setCopied] = useState("Copy link");
  const bar = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLElement>(null);
  useEffect(() => {
    const move = () => {
      const r = body.current!.getBoundingClientRect();
      const room = r.height - window.innerHeight;
      bar.current!.style.setProperty("--read", String(room > 0 ? Math.min(1, Math.max(0, -r.top / room)) : 1));
    };
    move();
    window.addEventListener("scroll", move, { passive: true });
    window.addEventListener("resize", move);
    return () => {
      window.removeEventListener("scroll", move);
      window.removeEventListener("resize", move);
    };
  }, []);
  const url = `${HOST}${postPath(post.slug)}`;
  const u = encodeURIComponent(url);
  const title = encodeURIComponent(post.title);
  const copy = () => {
    void navigator.clipboard.writeText(url).then(() => setCopied("Link copied"), () => setCopied("Not copied"));
  };
  const shared = (p: BuiltPost) => p.tags.filter((t) => post.tags.includes(t)).length;
  const related = [...POSTS.filter((p) => p.slug !== post.slug)]
    .sort((a, b) => Number(post.related.includes(b.slug)) - Number(post.related.includes(a.slug)) || shared(b) - shared(a))
    .slice(0, 3);
  const idx = POSTS.findIndex((p) => p.slug === post.slug);
  const newer = idx > 0 ? POSTS[idx - 1] : undefined;
  const older = idx >= 0 ? POSTS[idx + 1] : undefined;
  return (
    <>
      <div className="nr-progress" ref={bar} aria-hidden="true" />
      <Crumbs trail={[{ label: "Home", href: "/" }, { label: "Blog", href: "/blog/" }, { label: post.title }]} />
      <article ref={body}>
        {post.status !== "published" && <p className="nr-banner">Draft, not public. It shows on this computer only.</p>}
        <header className="nr-head">
          <h1>{post.title}</h1>
          <p className="nr-dek">{post.dek}</p>
          <p className="nr-label"><Stance post={post} /><a href={`/blog/category/${typeSlug(post.type)}/`}>{post.type}</a><span>{STANCE_NOTES[post.stance]}</span></p>
          <p className="nr-byline">
            By {post.authors.map((a) => <a key={a} href={`/authors/${a}/`}>{AUTHORS[a]!.name}</a>)} &middot; <time dateTime={post.date}>{fmtDate(post.date)}</time>
            {post.updated && post.updated !== post.date && <> &middot; Updated <time dateTime={post.updated}>{fmtDate(post.updated)}</time></>} &middot; {post.minutes} min read
          </p>
        </header>
        {post.hero && (
          <figure className="nr-hero">
            <img src={post.hero.src} alt={post.hero.alt} width={post.hero.width} height={post.hero.height} fetchPriority="high" />
            <figcaption>{post.hero.caption} {post.hero.credit}</figcaption>
          </figure>
        )}
        {/* Our own files, escaped by renderMarkdown. */}
        <div className="nr-body" dangerouslySetInnerHTML={{ __html: post.html }} />
        <footer className="nr-end">
          {post.sources.length > 0 && (
            <>
              <h2 id="sources">Sources</h2>
              <ol>{post.sources.map((s, i) => <li key={s.id} id={`source-${i + 1}`}><a href={s.url}>{s.title}</a>{s.publisher && `. ${s.publisher}`}</li>)}</ol>
            </>
          )}
          {post.corrections.length > 0 && (
            <>
              <h2 id="corrections">Corrections</h2>
              <ul>{post.corrections.map((c) => <li key={c.text}><time dateTime={c.date}>{fmtDate(c.date)}</time>: {c.text}</li>)}</ul>
            </>
          )}
          <p className="nr-disclosure">{DISCLOSURE}</p>
          {post.tags.length > 0 && <ul className="nr-tags" aria-label="Tags">{post.tags.map((t) => <li key={t}><a href={`/tags/${t}/`}>{t.replace(/-/g, " ")}</a></li>)}</ul>}
          <div className="nr-share">
            <span>Share</span>
            <Button size="sm" href={`https://x.com/intent/post?url=${u}&text=${title}`}>X</Button>
            <Button size="sm" href={`https://www.linkedin.com/sharing/share-offsite/?url=${u}`}>LinkedIn</Button>
            <Button size="sm" href={`mailto:?subject=${title}&body=${u}`}>Email</Button>
            <Button size="sm" className={copied === "Link copied" ? "nr-copy done" : "nr-copy"} onClick={copy}>{copied}</Button>
          </div>
        </footer>
      </article>
      {(newer || older) && (
        <nav className="nr-adjacent rv" aria-label="More posts">
          {newer ? <a href={postPath(newer.slug)} rel="prev"><small>Newer post</small><strong>{newer.title}</strong></a> : <span />}
          {older && <a href={postPath(older.slug)} rel="next"><small>Older post</small><strong>{older.title}</strong></a>}
        </nav>
      )}
      {related.length > 0 && (
        <section className="nr-related rv" aria-labelledby="more">
          <h2 id="more">Related posts</h2>
          <ul className="nr-grid">{related.map((p) => <Card key={p.slug} post={p} level={3} />)}</ul>
        </section>
      )}
    </>
  );
}

export function Blog() {
  const at = route(window.location.pathname);
  const post = at.kind === "post" ? POSTS.find((p) => p.slug === at.slug) : undefined;
  useEffect(() => {
    // Posts used to live at /blog/#<slug>. Those links still arrive.
    const old = POSTS.find((p) => p.slug === window.location.hash.slice(1));
    if (old && at.kind === "list") window.location.replace(postPath(old.slug));
    const here = pages(POSTS).find((p) => p.path === window.location.pathname);
    if (here) document.title = here.title;
    return followHash();
  }, [at.kind]);
  const tags = [...new Set(POSTS.flatMap((p) => p.tags))].sort();
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteTop />
      <main id="main" tabIndex={-1} className="wrap nr">
        {at.kind === "list" && <List at={at} />}
        {post && <Article post={post} />}
        {at.kind === "tags" && <><h1>Tags</h1><ul className="nr-tags">{tags.map((t) => <li key={t}><a href={`/tags/${t}/`}>{t.replace(/-/g, " ")}</a></li>)}</ul></>}
        {at.kind === "authors" && <><h1>Authors</h1><ul>{Object.entries(AUTHORS).map(([id, a]) => <li key={id}><a href={`/authors/${id}/`}>{a.name}</a>, {a.role}</li>)}</ul></>}
        {(at.kind === "missing" || (at.kind === "post" && !post)) && <><h1>No such post</h1><p><a href="/blog/">Back to the blog</a></p></>}
      </main>
      <SiteBottom />
    </>
  );
}
