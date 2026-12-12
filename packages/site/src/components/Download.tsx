import { CopyBlock } from "./CopyBlock.tsx";
import { BUILD_STEPS, PLATFORMS, REPO } from "../data/content.ts";

export function Download() {
  return (
    <section id="get" className="sec" aria-labelledby="get-h">
      <div className="wrap">
        <h2 id="get-h">Get the app</h2>
        <p className="sec-sub">There is no download yet. You can build it from source today.</p>
        <ul className="rows plat">
          {PLATFORMS.map((p) => (
            <li key={p.name}>
              <h3>{p.name}</h3>
              <p>{p.state}</p>
            </li>
          ))}
        </ul>
        <h3 className="sub-h">Build from source</h3>
        <p className="sec-sub">Needs Node 22.18 or newer and pnpm.</p>
        <CopyBlock text={BUILD_STEPS} label="Build commands" />
        <p>
          <a className="btn ghost" href={REPO}>
            Source on GitHub
          </a>
        </p>
      </div>
    </section>
  );
}
