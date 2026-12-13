import { useEffect } from "react";
import { followHash } from "./lib/focus.ts";
import { POSTS } from "./data/posts.ts";
import { SiteBottom } from "./components/SiteBottom.tsx";
import { SiteTop } from "./components/SiteTop.tsx";

export function Blog() {
  useEffect(followHash, []);
  return (
    <>
      <SiteTop />
      <main className="wrap narrow blog">
        <h1>Blog</h1>
        {POSTS.map((p) => (
          <article key={p.id} id={p.id}>
            <time dateTime={p.date}>{new Date(`${p.date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</time>
            <h2><a href={`#${p.id}`}>{p.title}</a></h2>
            {p.body.map((t) => <p key={t}>{t}</p>)}
          </article>
        ))}
      </main>
      <SiteBottom />
    </>
  );
}
