import { BLOB, REPO } from "../data/content.ts";

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <ul className="foot-links">
          <li><a href={REPO}>GitHub</a></li>
          <li><a href={`${REPO}/tree/main/docs`}>Docs</a></li>
          <li><a href={`${BLOB}/LICENSE`}>Apache-2.0 licence</a></li>
          <li><a href={`${BLOB}/THIRD_PARTY_NOTICES.md`}>Third-party notices</a></li>
          <li><a href={`${BLOB}/CONTRIBUTING.md`}>Contribute</a></li>
        </ul>
        <p>Not affiliated with or endorsed by BMW, Mercedes-Benz, Toyota or Lexus. Those names belong to their owners. Use at your own risk.</p>
      </div>
    </footer>
  );
}
