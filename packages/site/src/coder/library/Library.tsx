import { useEffect, useMemo, useState } from "react";
import { Badge, Bubble, Button, Icon, KeyValues, Panel, SearchInput, Select } from "@opendiag/ui";
import { chassis } from "virtual:opendiag-data";
import { glossaryWords } from "../coding/glossary.ts";
import { LIBRARY_TABS, type LibraryTab } from "../shell/route.ts";
import { GUIDES } from "./guides.ts";
import {
  MAKE_LABEL, MAKE_OPTIONS, CONFIDENCE_WORD, bulletinLink, brandsOf, byLetter, carRows, searchCars, searchIssues, searchWords, sourceLabel,
  type Issue, type MakeFilter,
} from "./library.ts";
import "./library.css";

/** Rows drawn at once on the long lists. */
const PAGE = 50;

/** The demo has no Connect or demo page, so links to them are left out there. */
export function Library({ part = "cars", demo = false }: { part?: string; demo?: boolean }) {
  const tab = (LIBRARY_TABS.find(([id]) => id === part)?.[0] ?? "cars") as LibraryTab;
  return (
    <div className="lib">
      <nav className="lib-tabs" aria-label="Library pages">
        {LIBRARY_TABS.map(([id, name]) => (
          <a key={id} href={`#library/${id}`} aria-current={id === tab ? "page" : undefined}>{name}</a>
        ))}
      </nav>
      <div className="lib-body" key={tab}>
        {tab === "cars" && <Cars demo={demo} />}
        {tab === "issues" && <Issues />}
        {tab === "words" && <Words />}
        {tab === "guides" && <Guides demo={demo} />}
      </div>
    </div>
  );
}

function Cars({ demo }: { demo: boolean }) {
  const rows = useMemo(() => carRows(chassis), []);
  const brands = useMemo(() => brandsOf(rows), []);
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const list = searchCars(rows, query, brand);
  return (
    <>
      <div className="coder-tools">
        <SearchInput value={query} onChange={(v) => { setQuery(v); setShown(PAGE); }} placeholder="Search a code, model or engine, such as F30 or 320i" />
        <Select label="Brand" value={brand} onChange={(v) => { setBrand(v); setShown(PAGE); }} options={[["all", "All brands"], ...brands.map((b) => [b, b] as const)]} />
      </div>
      <p className="lib-count" aria-live="polite">{list.length} {list.length === 1 ? "car family" : "car families"}</p>
      <p className="lib-note">BMW and MINI only for now. For Mercedes-Benz and Toyota we only have fault code meanings, under Common issues. Years and models come from public lists that sometimes disagree, so most rows are low confidence.</p>
      {list.length === 0 && <Panel>Nothing matches.</Panel>}
      <ul className="lib-list">
        {list.slice(0, shown).map((c) => (
          <li key={c.code} className="lib-item">
            <Bubble icon="car" />
            <div className="lib-main">
              <h2><span className="lib-code">{c.code}</span> {c.models.join(", ")}</h2>
              <p className="lib-meta">{c.brand} · {c.years}{c.engineFamilies.length > 0 && ` · ${c.engineFamilies.join(", ")}`}</p>
              <p>{c.support}</p>
            </div>
            <div className="lib-side">
              <Badge tone={c.confidence === "low" ? "warn" : "neutral"}>{CONFIDENCE_WORD[c.confidence as keyof typeof CONFIDENCE_WORD] ?? "Unknown"}</Badge>
              <span className="lib-meta">Link: {c.link}</span>
              {c.page && !(demo && c.page === "#demo") && <Button size="sm" href={c.page}>{c.page === "#demo" ? "Try the demo" : "Open coding"}</Button>}
            </div>
          </li>
        ))}
      </ul>
      {list.length > shown && <Button onClick={() => setShown(shown + PAGE)}>Show more</Button>}
    </>
  );
}

function Issues() {
  const [issues, setIssues] = useState<Issue[] | undefined>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [make, setMake] = useState<MakeFilter>("all");
  const [shown, setShown] = useState(PAGE);
  // The rows are a file of their own, fetched only when this page opens.
  useEffect(() => {
    let live = true;
    import("virtual:opendiag-library").then((m) => live && setIssues(m.issues), () => live && setFailed(true));
    return () => { live = false; };
  }, []);
  const list = useMemo(() => (issues ? searchIssues(issues, query, make) : []), [issues, query, make]);
  if (failed) return <Panel icon="alert" title="Could not load the list">Reload the page and try again.</Panel>;
  return (
    <>
      <div className="coder-tools">
        <SearchInput value={query} onChange={(v) => { setQuery(v); setShown(PAGE); }} placeholder="Search a code or a few words, such as P0301 or camera" />
        <Select label="Make" value={make} onChange={(v) => { setMake(v); setShown(PAGE); }} options={MAKE_OPTIONS} />
      </div>
      <p className="lib-note">Every line comes from a data file we keep, and shows where it came from. Most are low confidence: they are hints from public lists and none has been checked on a real car.</p>
      <p className="lib-count" aria-live="polite">{issues ? `${list.length} ${list.length === 1 ? "code" : "codes"}` : "Loading"}</p>
      {issues && list.length === 0 && <Panel>Nothing matches.</Panel>}
      <ul className="lib-list">
        {list.slice(0, shown).map((i) => (
          <li key={i.id} className="lib-item">
            <Bubble icon="engine" />
            <div className="lib-main">
              <h2><span className="lib-code">{i.code}</span> {i.text}</h2>
              <p className="lib-meta">{MAKE_LABEL[i.make]}{i.address && ` · control unit ${i.address}`}</p>
              {i.note && <p>{i.note}</p>}
              <KeyValues cols={2} items={[
                ["Source", sourceLabel(i.source)],
                ...(i.refs.length > 0 ? [["Based on", <span key="r" className="lib-refs">{i.refs.map((r) => { const b = bulletinLink(r); return b.href ? <a key={r} href={b.href} target="_blank" rel="noreferrer noopener">{b.label}</a> : <span key={r}>{b.label}</span>; })}</span>] as const] : []),
              ]} />
            </div>
            <div className="lib-side"><Badge tone={i.confidence === "low" ? "warn" : "neutral"}>{CONFIDENCE_WORD[i.confidence]}</Badge></div>
          </li>
        ))}
      </ul>
      {list.length > shown && <Button onClick={() => setShown(shown + PAGE)}>Show more</Button>}
    </>
  );
}

function Words() {
  const all = useMemo(() => glossaryWords(), []);
  const [query, setQuery] = useState("");
  const groups = byLetter(searchWords(all, query));
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <>
      <div className="coder-tools"><SearchInput value={query} onChange={setQuery} placeholder="Search a word" /></div>
      <p className="lib-count" aria-live="polite">{count} {count === 1 ? "word" : "words"}</p>
      {groups.length > 0 && (
        <nav className="lib-letters" aria-label="Jump to a letter">
          {groups.map((g) => <a key={g.letter} href={`#library/words`} onClick={(e) => { e.preventDefault(); document.getElementById(`lib-${g.letter}`)?.scrollIntoView({ block: "start" }); }}>{g.letter}</a>)}
        </nav>
      )}
      {groups.length === 0 && <Panel>Nothing matches.</Panel>}
      {groups.map((g) => (
        <section key={g.letter} className="lib-group" aria-labelledby={`lib-${g.letter}`}>
          <h2 id={`lib-${g.letter}`}>{g.letter}</h2>
          <ul className="lib-list">
            {g.items.map((w) => (
              <li key={w.id} className="lib-item">
                <Bubble icon="book" size="sm" />
                <div className="lib-main">
                  <h3>{w.title}</h3>
                  <p>{w.text}</p>
                </div>
                <div className="lib-side">
                  <span className="lib-meta">{w.kind}</span>
                  {w.href && <Button size="sm" href={w.href}>Open</Button>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Guides({ demo }: { demo: boolean }) {
  return (
    <ul className="lib-guides">
      {GUIDES.map((g) => (
        <li key={g.id} id={`guide-${g.id}`}>
          <Panel icon={g.icon} title={g.title}>
            <p className="lib-about">{g.about}</p>
            <ol className="lib-steps">{g.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            {g.note && <p className="lib-warn"><Icon name="info" size={16} /><span>{g.note}</span></p>}
            {g.link && !(demo && g.link[1] === "#connect") && <Button size="sm" href={g.link[1]}>{g.link[0]}</Button>}
          </Panel>
        </li>
      ))}
    </ul>
  );
}
