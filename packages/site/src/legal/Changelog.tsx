import { BUILD } from "../components/build.ts";
import { CHANGES } from "./changelog.ts";

export function Changelog() {
  return (
    <>
      <h1>Patch notes</h1>
      <p>This is version {BUILD.version}, build {BUILD.build}. Nothing has been tried on a real adapter or car.</p>
      {CHANGES.map((r) => (
        <section key={r.date}>
          <h2>{r.date}</h2>
          <ul>{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </section>
      ))}
    </>
  );
}
