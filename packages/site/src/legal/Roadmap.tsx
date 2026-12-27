import { Icon } from "@opendiag/ui";
import { GOAL, ROADMAP, STAGES } from "../data/roadmap.ts";
import "../pages.css";

export function Roadmap() {
  return (
    <>
      <h1>Roadmap</h1>
      <p>{GOAL}</p>
      <p>Nothing has been tried on a real car yet. There are no dates, because we would only be guessing.</p>

      <nav aria-label="Stages">
        <ol className="road-strip">
          {STAGES.map((s) => (
            <li key={s.id} className={`road-${s.id}`}>
              <a href={`#${s.id}`}><b>{ROADMAP.filter((i) => i.stage === s.id).length}</b><span>{s.title}</span></a>
            </li>
          ))}
        </ol>
      </nav>

      {STAGES.map((s) => (
        <section key={s.id} id={s.id} className={`road-stage road-${s.id}`} aria-labelledby={`${s.id}-h`}>
          <div className="road-head">
            <span className="road-ico" aria-hidden><Icon name={s.icon} size={18} /></span>
            <h2 id={`${s.id}-h`}>{s.title}</h2>
            <p>{s.say}</p>
          </div>
          <ul className="road-list">
            {ROADMAP.filter((i) => i.stage === s.id).map((i) => (
              <li key={i.title}><span className="road-area">{i.area}</span><h3>{i.title}</h3><p>{i.say}</p></li>
            ))}
          </ul>
        </section>
      ))}

      <p><a href="/why/">Why we started</a>. <a href="/changelog/">What has changed so far</a>.</p>
    </>
  );
}
