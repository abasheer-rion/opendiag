import { Button, Icon } from "@opendiag/ui";
import { BLOB, CARS, FIRST_ISSUES, GOOD_FIRST, HELP, HOW, NEVER, REPO, REPO_TREE, WHY } from "../data/content.ts";
import { useDrawOnce } from "./Draw.tsx";

/* Own line drawings. Not pictures of real models and no maker's marks. */
const SHAPES = {
  saloon: { body: "M10 52 V45 Q10 41 16 40 L44 36 L64 19 Q67 16 72 16 H122 Q128 16 132 20 L152 36 L182 40 Q190 42 190 47 V52", glass: "M70 21 L58 35 H94 V21 Z M100 21 V35 H140 L126 21 Z" },
  touring: { body: "M10 52 V45 Q10 41 16 40 L42 36 L62 19 Q65 16 70 16 H156 Q162 16 165 21 L184 38 Q190 41 190 47 V52", glass: "M68 21 L57 35 H92 V21 Z M98 21 V35 H128 V21 Z M134 21 V35 H172 L160 21 Z" },
  coupe: { body: "M10 52 V46 Q10 42 16 41 L48 37 L72 22 Q76 19 82 19 H112 Q120 19 126 24 L150 37 L184 41 Q190 43 190 48 V52", glass: "M82 24 L66 36 H112 V24 Z M118 24 Q124 26 136 36 H118 Z" },
  suv: { body: "M10 52 V42 Q10 38 16 37 L38 34 L58 15 Q61 12 66 12 H146 Q152 12 156 17 L170 34 L184 37 Q190 39 190 44 V52", glass: "M64 18 L52 33 H92 V18 Z M98 18 V33 H132 V18 Z M138 18 H146 L162 33 H138 Z" },
} as const;
export type Shape = keyof typeof SHAPES;

export function CarLine({ shape, planned }: { shape: Shape; planned: boolean }) {
  const s = SHAPES[shape];
  return (
    <svg className="car-line" data-planned={planned || undefined} viewBox="0 0 200 70" role="img" aria-label="Line drawing of a car body shape. Not a picture of the real model." focusable="false">
      <path className="cl-body" d={s.body} />
      <path className="cl-body" d="M10 52 H37 M63 52 H137 M163 52 H190 M37 52 A13 13 0 0 1 63 52 M137 52 A13 13 0 0 1 163 52" />
      <path className="cl-glass" d={s.glass} />
      {[50, 150].map((x) => (
        <g key={x} className="cl-wheel">
          <circle cx={x} cy="53" r="11" />
          <circle cx={x} cy="53" r="3.5" />
          <path d={`M${x} 42 V64 M${x - 11} 53 H${x + 11}`} />
        </g>
      ))}
    </svg>
  );
}

export function Why() {
  const [pull, ...rest] = WHY;
  return (
    <section id="why" className="home-sec wrap why-sec" aria-labelledby="why-h">
      <h2 id="why-h">Why we are building this</h2>
      <div className="why-grid">
        <p className="why-pull rv">{pull}</p>
        <div className="why">
          {rest.map((t) => <p key={t}>{t}</p>)}
        </div>
      </div>
    </section>
  );
}

function Visual({ kind }: { kind: (typeof HOW)[number]["visual"] }) {
  const common = { className: "mv", viewBox: "0 0 88 52", "aria-hidden": true, focusable: false } as const;
  if (kind === "demo") return (
    <svg {...common}>
      <rect className="mv-frame" x="8" y="5" width="72" height="42" rx="6" />
      <path className="mv-frame" d="M8 15 H80" />
      <rect className="mv-fill mv-a mv-a1" x="16" y="30" width="9" height="10" rx="2" />
      <rect className="mv-fill mv-a mv-a2" x="30" y="24" width="9" height="16" rx="2" />
      <rect className="mv-fill mv-a mv-a3" x="44" y="27" width="9" height="13" rx="2" />
      <path className="mv-ok mv-a mv-a4" d="M60 31 L65 36 L73 24" />
    </svg>
  );
  if (kind === "plug") return (
    <svg {...common}>
      <rect className="mv-frame" x="54" y="14" width="24" height="24" rx="5" />
      <path className="mv-frame" d="M60 22 H72 M60 30 H72" />
      <g className="mv-a mv-plug">
        <path className="mv-frame" d="M2 26 H14" />
        <rect className="mv-solid" x="14" y="16" width="26" height="20" rx="4" />
        <path className="mv-frame" d="M40 22 H54 M40 30 H54" />
      </g>
      <circle className="mv-led mv-a mv-a4" cx="66" cy="9" r="3" />
    </svg>
  );
  if (kind === "scan") return (
    <svg {...common}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <rect key={i} className={`mv-chip mv-a mv-a${(i % 4) + 1}${i === 4 ? " mv-warn" : ""}`} x={8 + (i % 3) * 25} y={8 + Math.floor(i / 3) * 18} width="22" height="13" rx="3" />
      ))}
      <rect className="mv-bar mv-a mv-a4" x="8" y="44" width="72" height="3" rx="1.5" />
    </svg>
  );
  return (
    <svg {...common}>
      <rect className="mv-frame" x="10" y="8" width="32" height="34" rx="4" />
      <rect className="mv-solid mv-a mv-copy" x="30" y="14" width="32" height="34" rx="4" />
      <g className="mv-a mv-a4 mv-badge">
        <circle className="mv-okfill" cx="66" cy="36" r="10" />
        <path className="mv-tick" d="M61 36 L65 40 L72 31" />
      </g>
    </svg>
  );
}

export function HowFlow() {
  const ref = useDrawOnce<HTMLOListElement>();
  return (
    <section id="how" className="home-sec wrap" aria-labelledby="how-h">
      <h2 id="how-h">How it works</h2>
      <p className="home-lead">Four steps, and the first needs nothing but a browser.</p>
      <ol className="flow" ref={ref}>
        {HOW.map((h, i) => (
          <li key={h.title} className="flow-step">
            <span className="flow-tile" aria-hidden="true"><Icon name={h.icon} size={20} /><span className="flow-n">{i + 1}</span></span>
            <div className="flow-body">
              <h3>{h.title}</h3>
              <p>{h.say}</p>
              <Visual kind={h.visual} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Cars() {
  return (
    <section id="cars" className="home-sec wrap" aria-labelledby="cars-h">
      <h2 id="cars-h">Cars</h2>
      <p className="home-lead">One car first, on purpose. The rest are plans, and marked that way.</p>
      <ul className="cars">
        {CARS.map((c) => {
          const planned = c.status === "Planned";
          return (
            <li key={c.name} className="car-card rv" data-status={c.status}>
              <div className="car-art"><CarLine shape={c.shape} planned={planned} /></div>
              <div className="car-top">
                <span className={`car-chip ${planned ? "plan" : "yes"}`}><Icon name={planned ? "clock" : "checkCircle"} size={12} />{c.status}</span>
                <span className="car-kind">{c.kind}</span>
              </div>
              <h3>{c.name}</h3>
              <p>{c.say}</p>
              <div className="car-works">
                <span className="car-works-h">What works today</span>
                <ul>{c.works.map((w) => <li key={w}><Icon name="check" size={12} />{w}</li>)}</ul>
                <span className="car-note">{c.note}</span>
              </div>
              <a className="car-link" href={c.link}>{c.linkText}<Icon name="arrowRight" size={14} /></a>
            </li>
          );
        })}
      </ul>
      <p className="home-note">The drawings are generic body shapes made for this page, not pictures of the real models.</p>
    </section>
  );
}

export function Never() {
  return (
    <section id="never" className="home-sec wrap" aria-labelledby="never-h">
      <div className="never">
        <h2 id="never-h">What we will never do</h2>
        <ul className="never-list">
          {NEVER.map((n) => (
            <li key={n.big} className="rv">
              <span className="never-tile"><Icon name={n.icon} size={22} /></span>
              <span className="never-text"><span className="never-no">Never</span><span className="never-big">{n.big}</span><span className="never-say">{n.say}</span></span>
            </li>
          ))}
        </ul>
        <p className="never-foot">Read the rules in <a href={`${BLOB}/SAFETY.md`}>SAFETY.md</a> and what the checks cannot prove in <a href={`${BLOB}/docs/safety/LIMITS.md`}>LIMITS.md</a>.</p>
      </div>
    </section>
  );
}

export function Help() {
  return (
    <section id="help" className="home-sec wrap" aria-labelledby="help-h">
      <h2 id="help-h">Help build it</h2>
      <p className="home-lead">The goal is free diagnostic access for everyone. It needs more than one person. Pick whatever suits you.</p>
      <ul className="help">
        {HELP.map((h) => (
          <li key={h.title} className="help-card rv">
            <span className="help-tile"><Icon name={h.icon} size={20} /></span>
            <h3>{h.title}</h3>
            <p>{h.say}</p>
            <Button variant="secondary" size="sm" href={h.link} iconRight="arrowRight">{h.linkText}</Button>
          </li>
        ))}
      </ul>
      <div className="first rv">
        <div className="first-head">
          <h3>Small first jobs</h3>
          <p>No need to know the whole project. These are the kinds of thing labelled for a first visit.</p>
          <div className="home-actions">
            <Button variant="primary" href={`${BLOB}/CONTRIBUTING.md`}>How to contribute</Button>
            <Button variant="tertiary" href={`${REPO}/issues`}>Open issues</Button>
          </div>
        </div>
        <ul className="first-list">
          {FIRST_ISSUES.map((f) => (
            <li key={f.title}>
              <a href={GOOD_FIRST}><span className="first-tag">{f.tag}</span><span className="first-t">{f.title}</span><Icon name="arrowUpRight" size={14} /></a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function OpenSource() {
  return (
    <section id="open" className="home-sec wrap" aria-labelledby="open-h">
      <div className="open">
        <div className="open-copy">
          <h2 id="open-h">Open source. Read the code.</h2>
          <p>OpenDiag is licensed Apache-2.0. The code behind the checks described on this page is in the repository, so you do not have to take our word for it.</p>
          <div className="home-actions">
            <Button variant="primary" href={REPO} iconRight="arrowUpRight">Read the code</Button>
            <Button variant="tertiary" href={`${BLOB}/LICENSE`}>Licence</Button>
          </div>
        </div>
        <ul className="open-tree" aria-label="Folders in the repository">
          {REPO_TREE.map((t) => (
            <li key={t.dir}><a href={`${BLOB}/${t.dir}`}><code>{t.dir}</code><span>{t.what}</span></a></li>
          ))}
        </ul>
      </div>
    </section>
  );
}
