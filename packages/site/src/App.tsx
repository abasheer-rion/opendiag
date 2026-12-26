import { useEffect } from "react";
import { Button, Icon } from "@opendiag/ui";
import { followHash } from "./lib/focus.ts";
import { BLOB, BRANDS, CANNOT, CAN, HELP, HOW, REPO, WHY } from "./data/content.ts";
import { Showcase } from "./components/Showcase.tsx";
import { HeroDash } from "./components/HeroDash.tsx";
import { Faq } from "./components/Faq.tsx";
import { SiteBottom } from "./components/SiteBottom.tsx";
import { SiteTop } from "./components/SiteTop.tsx";

const DOCS = { protocol: `${BLOB}/docs/design/pro-first-car-protocol.md`, safety: `${BLOB}/SAFETY.md`, limits: `${BLOB}/docs/safety/LIMITS.md` };

export function App() {
  useEffect(followHash, []);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteTop />
      <main id="main" className="home" tabIndex={-1}>
        <section className="home-hero" aria-labelledby="hero-h">
          <div className="wrap home-hero-grid">
            <div className="home-hero-copy">
              <h1 id="hero-h">Read and code your own car. Free, and in the open.</h1>
              <p>OpenDiag reads fault codes and live data, and guards every coding change, starting with the BMW F30. It is open source, with a web app and a Mac beta.</p>
              <div className="home-actions">
                <Button variant="cta" size="lg" href="/coder/#demo" iconRight="arrowRight">Try the web app</Button>
                <Button variant="ghost" size="lg" href="/download/">Get the Mac app (beta)</Button>
              </div>
              <p className="home-note">Free and open source. The Mac app is an unsigned beta and has not been tried on a real car yet.</p>
            </div>
            <div className="hd-edge"><HeroDash /></div>
          </div>
        </section>

        <section id="look" className="home-sec wrap" aria-labelledby="look-h">
          <h2 id="look-h">What it looks like</h2>
          <p className="home-lead">Redrawn from the Pro window and the web app. Every number is a demo value, not a reading from a car.</p>
          <Showcase />
        </section>

        <section id="limits" className="home-sec wrap" aria-labelledby="limits-h">
          <h2 id="limits-h">What it can and cannot do</h2>
          <p className="home-lead">Written plainly, so you know before you plug anything in.</p>
          <div className="can-grid">
            <div className="can-col">
              <h3>It can</h3>
              <ul className="can-list">
                {CAN.map((c) => (
                  <li key={c.title}>
                    <span className="can-tile"><Icon name={c.icon} size={18} /></span>
                    <span><strong>{c.title}</strong><span className="can-say">{c.say}</span></span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="can-col">
              <h3>It cannot, or will not</h3>
              <ul className="can-list">
                {CANNOT.map((c) => (
                  <li key={c.title}>
                    <span className={`can-tile ${"warn" in c ? "can-warn" : "can-no"}`}><Icon name={c.icon} size={18} /></span>
                    <span><strong>{c.title}</strong><span className="can-say">{c.say}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <p className="home-note">
            Read the <a href={DOCS.protocol}>first-car protocol</a>, the <a href={DOCS.safety}>safety page</a> and <a href={DOCS.limits}>what the checks cannot prove</a>.
          </p>
        </section>

        <section id="why" className="home-sec wrap" aria-labelledby="why-h">
          <h2 id="why-h">Why we are building this</h2>
          <div className="why">
            {WHY.map((t) => <p key={t}>{t}</p>)}
          </div>
        </section>

        <section id="how" className="home-sec wrap" aria-labelledby="how-h">
          <h2 id="how-h">How it works</h2>
          <ol className="home-cards home-steps">
            {HOW.map((h, i) => (
              <li key={h.title} className="rv">
                <span className="home-step" aria-hidden="true">{i + 1}</span>
                <h3>{h.title}</h3>
                <p>{h.say}</p>
              </li>
            ))}
          </ol>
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
            <Button variant="cta" href={`${BLOB}/CONTRIBUTING.md`}>How to contribute</Button>
            <Button variant="ghost" href={`${REPO}/issues`}>Open issues</Button>
          </div>
        </section>

        <Faq />
      </main>
      <SiteBottom />
    </>
  );
}
