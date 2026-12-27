# Writing a blog post

The blog is at `/blog/`. Posts are Markdown files in `packages/site/content/blog/`.

## Steps

1. Copy `templates/post.md` to `drafts/<date>-<slug>.md`.
2. Fill in the fields between the `+++` lines and write the text below them.
3. Run `pnpm site:dev` and open `/blog/<slug>/`. Drafts show on your computer only.
4. When someone has read it, move it to `posts/` and set `status = "published"`.
5. Add its addresses to `packages/site/public/sitemap.xml`. `pnpm test` names any that are missing.

The build stops if a post breaks a rule, and says which.

## Type and label

| Type | Label it must carry | Sources required |
| --- | --- | --- |
| Research | Fact-based reporting or Analysis | Yes |
| Analysis | Analysis | Yes |
| Opinion | Opinion | No, but cite what you argue from |
| Explainer | Fact-based reporting or Analysis | No |
| Project update | Fact-based reporting | No |

An opinion piece also says in its first line that it is one.

## Rules

- Only facts you can point to in this repository or a linked source. Say what is untested. No real car or adapter has been tried.
- Real names only. Authors are listed in `packages/site/src/lib/newsroom.ts`.
- No long dashes, curly quotes or ellipsis characters.
- Every published post has a picture: our own screenshot or drawing, with alt text and a credit. Put it in `packages/site/public/`. Drawing sources are in `content/blog/art/`.
- The type and label are not shown as badges. An opinion piece says so in its own words.

## Text

`##` and `###` headings, lists, tables, bold, italic, code and links. `[^id]` cites a source. `> [!pull]` makes a pull quote and `> [!note]` a note. HTML shows as text.

## Fixing a published post

Fix the text, set `updated = <date>`, and add a `[[corrections]]` entry. Corrections stay on the post.
