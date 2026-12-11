import { BLOB } from "../data/content.ts";

export function Safety() {
  return (
    <section id="safety" className="sec" aria-labelledby="safety-h">
      <div className="wrap narrow">
        <h2 id="safety-h">What it can and cannot change</h2>
        <ul className="plain">
          <li>The app cannot write coding to a car.</li>
          <li>The command-line tool can clear fault codes, only when you ask.</li>
          <li>Nothing has run on a real car yet, so treat every result as unproven.</li>
        </ul>
        <p>
          <a href={`${BLOB}/SAFETY.md`}>Read the safety notes</a>
        </p>
      </div>
    </section>
  );
}
