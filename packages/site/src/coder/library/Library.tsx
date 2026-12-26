import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, Panel, SearchInput, Select } from "@opendiag/ui";
import { chassis } from "virtual:opendiag-data";
import { MAKE_OPTIONS, allWords, baseEntries, byMake, carRows, entryHref, featuredEntries, issueEntries, parseEntryPart, searchEntries, sections, type Entry, type Issue, type MakeFilter } from "./library.ts";
import "./library.css";

/** Cards drawn at first in a long list of cars or issues. The words and guides are always drawn whole. */
const FIRST = 9;

/** The issue rows are a file of their own, fetched once and kept. */
let loading: Promise<Issue[]> | undefined;
const loadIssues = (): Promise<Issue[]> => (loading ??= import("virtual:opendiag-library").then((m) => m.issues, (e) => { loading = undefined; throw e; }));

function useIssues(wanted: boolean): { issues?: Issue[]; failed: boolean } {
  const [issues, setIssues] = useState<Issue[] | undefined>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted || issues) return;
    let live = true;
    loadIssues().then((rows) => live && setIssues(rows), () => live && setFailed(true));
    return () => { live = false; };
  }, [wanted, issues]);
  return { issues, failed };
}

/** The demo has no Connect or demo page, and none of the real app's extras, so entries leave them out there. */
export function Library({ part, demo = false, actions }: { part?: string; demo?: boolean; actions?: ReactNode }) {
  const at = parseEntryPart(part);
  const { issues, failed } = useIssues(!at || at.kind === "issue");
  const base = useMemo(() => baseEntries(allWords(), carRows(chassis), demo), [demo]);
  const all = useMemo(() => (issues ? [...base, ...issueEntries(issues)] : base), [base, issues]);
  const waiting = (!at || at.kind === "issue") && !issues && !failed;

  if (failed && (!at || at.kind === "issue")) {
    return <div className="lib"><Crumbs trail={at ? "Entry" : undefined} actions={actions} /><Panel icon="alert" title="Could not load the list">Reload the page and try again.</Panel></div>;
  }
  if (at) {
    const entry = all.find((e) => e.kind === at.kind && e.slug === at.slug);
    if (waiting) return <div className="lib"><Crumbs trail="Entry" actions={actions} /><div className="lib-wait" aria-busy="true" /></div>;
    return entry ? <EntryPage entry={entry} all={all} actions={actions} /> : <NotFound actions={actions} />;
  }
  return <Index all={all} waiting={waiting} actions={actions} />;
}

/** Home / Library / Entry. The last item is the page you are on. */
function Crumbs({ trail, actions }: { trail?: string; actions?: ReactNode }) {
  return (
    <div className="lib-top">
      <nav className="lib-crumbs" aria-label="Breadcrumb">
        <ol>
          <li><a href="#overview">Home</a></li>
          <li>{trail ? <a href="#library">Library</a> : <span aria-current="page">Library</span>}</li>
          {trail && <li><span aria-current="page">{trail}</span></li>}
        </ol>
      </nav>
      {actions && <div className="lib-actions">{actions}</div>}
    </div>
  );
}

function Card({ e, big = false }: { e: Entry; big?: boolean }) {
  return (
    <li>
      <a className={big ? "lib-card big" : "lib-card"} href={entryHref(e)}>
        <h3>{e.title}</h3>
        <p>{e.excerpt}</p>
      </a>
    </li>
  );
}

function Index({ all, waiting, actions }: { all: Entry[]; waiting: boolean; actions?: ReactNode }) {
  const [query, setQuery] = useState("");
  const [make, setMake] = useState<MakeFilter>("all");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const searching = query.trim() !== "";
  const list = useMemo(() => searchEntries(byMake(all, make), query), [all, make, query]);
  const parts = useMemo(() => sections(list), [list]);
  const featured = useMemo(() => featuredEntries(all), [all]);
  return (
    <div className="lib">
      <Crumbs actions={actions} />
      <h1 className="lib-title">Learn the words and cars of OpenDiag</h1>
      {waiting ? <div className="lib-wait" aria-busy="true" /> : (
        <div className="lib-body">
          <p className="lib-sub">{all.length} entries. Each has a simple explanation, an everyday comparison and a precise definition.</p>
          <div className="lib-tools">
            <SearchInput value={query} onChange={setQuery} placeholder="Search words, codes and cars" />
            <Select label="Make" value={make} onChange={(v) => setMake(v)} options={MAKE_OPTIONS} />
          </div>
          {searching && <p className="lib-count" aria-live="polite">{list.length} {list.length === 1 ? "match" : "matches"}</p>}
          {!searching && featured.length > 0 && (
            <section aria-labelledby="lib-featured">
              <h2 id="lib-featured" className="sr-only">Start with these guides</h2>
              <ul className="lib-grid lib-featured">{featured.map((e) => <Card key={e.key} e={e} big />)}</ul>
            </section>
          )}
          {list.length === 0 && <Panel>Nothing matches.</Panel>}
          {parts.map((s) => {
            const id = `${s.kind}-${s.group}`;
            const more = (s.kind === "car" || s.kind === "issue") && s.items.length > FIRST && !open.has(id);
            return (
              <section key={id} className="lib-section" aria-labelledby={`lib-${id.replace(/[^a-z0-9]+/gi, "-")}`}>
                <h2 id={`lib-${id.replace(/[^a-z0-9]+/gi, "-")}`}>{s.group}</h2>
                <ul className="lib-grid">{(more ? s.items.slice(0, FIRST) : s.items).map((e) => <Card key={e.key} e={e} />)}</ul>
                {more && <Button size="sm" onClick={() => setOpen(new Set([...open, id]))}>Show all {s.items.length}</Button>}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EntryPage({ entry: e, all, actions }: { entry: Entry; all: Entry[]; actions?: ReactNode }) {
  const related = e.related.flatMap((k) => all.filter((x) => x.key === k));
  return (
    <article className="lib">
      <Crumbs trail="Entry" actions={actions} />
      <h1 className="lib-title">{e.heading}</h1>
      <p className="lib-tags"><span className="lib-pill">{e.topic}</span></p>
      <div className="lib-body entry">
        <section className="lib-sec"><h2>In simple words</h2><p>{e.simple}</p></section>
        {e.like && <section className="lib-sec"><h2>Think of it like this</h2><p>{e.like}</p></section>}
        <section className="lib-sec">
          <h2>The precise version</h2>
          {e.precise.map((p) => <p key={p}>{p}</p>)}
          {e.steps && <ol className="lib-steps">{e.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
          {e.parts?.map((p) => (
            <div key={p.heading} className="lib-part">
              <h3>{p.heading}</h3>
              <ul className="lib-list">{p.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
          ))}
          {e.note && <p>{e.note}</p>}
          {e.sources.length > 0 && (
            <ul className="lib-sources" aria-label="Sources">
              {e.sources.map((s) => <li key={`${s.label}${s.href ?? ""}`}>{s.href ? <a href={s.href} target="_blank" rel="noreferrer noopener">{s.label}</a> : s.label}</li>)}
            </ul>
          )}
        </section>
        {related.length > 0 && (
          <section className="lib-related" aria-labelledby="lib-related">
            <h2 id="lib-related">Related terms</h2>
            <ul>{related.map((r) => <li key={r.key}><a className="lib-pill link" href={entryHref(r)}>{r.title}</a></li>)}</ul>
          </section>
        )}
        <aside className="lib-cta">
          <div>
            <p className="lib-cta-title">{e.cta.title}</p>
            <p className="lib-cta-text">{e.cta.text}</p>
          </div>
          <Button href={e.cta.href}>{e.cta.label}</Button>
        </aside>
      </div>
    </article>
  );
}

function NotFound({ actions }: { actions?: ReactNode }) {
  return (
    <div className="lib">
      <Crumbs trail="Entry" actions={actions} />
      <h1 className="lib-title">Entry not found</h1>
      <div className="lib-body">
        <p className="lib-sub">There is no entry at this address. It may have been renamed.</p>
        <div><Button href="#library">Back to the Library</Button></div>
      </div>
    </div>
  );
}
