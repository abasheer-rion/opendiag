import { PhoneMock } from "./PhoneMock.tsx";
import { REPO } from "../data/content.ts";

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-h">
      <div className="wrap hero-in">
        <div className="hero-text">
          <h1 id="hero-h">See what your car is telling you.</h1>
          <p className="lead">Free, open-source diagnostics. Plug in an adapter and read faults, live data and a health report.</p>
          <div className="cta">
            <a className="btn primary" href="#get">
              Get the app
            </a>
            <a className="btn ghost" href={REPO}>
              View on GitHub
            </a>
          </div>
          <p className="honest">
            <strong>The app is read-only (it cannot write coding).</strong> The command-line tool can clear fault codes. Early build, run on a simulator only. Not yet tried on a real car or adapter.
          </p>
        </div>
        <PhoneMock />
      </div>
    </section>
  );
}
