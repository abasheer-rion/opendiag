import { useEffect } from "react";
import { Button, Icon } from "@opendiag/ui";
import { followHash } from "./lib/focus.ts";
import { startReveal } from "./lib/reveal.ts";
import { BLOB, BRANDS, DOES, HELP, REPO, SHOTS } from "./data/content.ts";
import { Faq } from "./components/Faq.tsx";
import { SiteBottom } from "./components/SiteBottom.tsx";
import { SiteTop } from "./components/SiteTop.tsx";

export function App() {
  useEffect(() => startReveal(), []);
  useEffect(followHash, []);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteTop />
      <main id="main" tabIndex={-1}>
        <section className="home-hero wrap">
          <h1>Open-source car diagnostics and coding</h1>
          <p>Read faults and live data from your own car. Free, and built in the open.</p>
          <div className="home-actions">
            <Button variant="primary" size="lg" href="/coder/#demo" icon="eye">Try the demo</Button>
            <Button variant="secondary" size="lg" href="/coder/#account">Create an account</Button>
          </div>
          <img className="home-hero-shot" src="/shots/logs.jpg" alt="OpenDiag recording live engine data (demo)" width={1280} height={800} />
          <p className="home-note">Early: not yet tried on a real car. Coding is not available yet.</p>
        </section>

        <section className="home-sec wrap" aria-label="What it does">
          <ul className="home-cards">
            {DOES.map((d) => (
              <li key={d.title} className="rv">
                <Icon name={d.icon} size={22} />
                <h3>{d.title}</h3>
                <p>{d.say}</p>
              </li>
            ))}
          </ul>
          {SHOTS.map((s) => (
            <figure key={s.file} className="home-shot rv">
              <img src={`/shots/${s.file}.jpg`} alt={s.alt} width={1280} height={800} loading="lazy" />
              <figcaption>{s.say}</figcaption>
            </figure>
          ))}
          <div className="home-actions">
            <Button variant="primary" size="lg" href="/coder/#demo" icon="eye">Try the demo</Button>
            <Button variant="tertiary" size="lg" href="/coder/">Add your own car</Button>
          </div>
        </section>

        <section id="cars" className="home-sec wrap" aria-labelledby="cars-h">
          <h2 id="cars-h">Cars</h2>
          <ul className="home-cards">
            {BRANDS.map((b) => (
              <li key={b.name} className="rv">
                <span className="home-tag">{b.status}</span>
                <h3>{b.name}</h3>
                <p>{b.say}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="help" className="home-sec wrap" aria-labelledby="help-h">
          <h2 id="help-h">Help build it</h2>
          <p className="home-lead">The goal is free diagnostic access for everyone. It needs more than one person.</p>
          <ul className="home-cards">
            {HELP.map((h) => (
              <li key={h.title} className="rv">
                <h3>{h.title}</h3>
                <p>{h.say}</p>
              </li>
            ))}
          </ul>
          <div className="home-actions">
            <Button variant="primary" href={`${BLOB}/CONTRIBUTING.md`}>How to contribute</Button>
            <Button variant="tertiary" href={`${REPO}/issues`}>Open issues</Button>
          </div>
        </section>

        <Faq />
      </main>
      <SiteBottom />
    </>
  );
}
