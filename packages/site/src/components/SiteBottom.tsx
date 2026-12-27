import { Logo, SiteFooter } from "@opendiag/ui";
import { BLOB, REPO } from "../data/content.ts";

const COLUMNS = [
  { title: "Product", links: [["Mac app", "/download/"], ["Cars", "/#cars"], ["FAQ", "/#faq"], ["Roadmap", "/roadmap/"], ["Patch notes", "/changelog/"]] },
  { title: "Project", links: [["Why", "/why/"], ["Blog", "/blog/"], ["Support", "/support/"], ["GitHub", REPO], ["Licence", `${BLOB}/LICENSE`]] },
  { title: "Legal", links: [["Privacy", "/privacy/"], ["Terms", "/terms/"], ["Accessibility", "/accessibility/"], ["Photo credits", "/credits/"], ["Notices", "/THIRD_PARTY_NOTICES.txt"]] },
];

export function SiteBottom() {
  return (
    <SiteFooter>
      <div className="foot-top">
        <div className="foot-brand">
          <a href="/"><span className="ui-org-mark" aria-hidden="true"><Logo size={18} /></span>OpenDiag</a>
          <p>EST. 2026</p>
        </div>
        <nav className="foot-cols" aria-label="Footer">
          {COLUMNS.map((c) => (
            <div key={c.title}>
              <h2>{c.title}</h2>
              <ul className="foot-links">{c.links.map(([label, href]) => <li key={label}><a href={href}>{label}</a></li>)}</ul>
            </div>
          ))}
        </nav>
      </div>
      <p className="foot-fine">Not affiliated with BMW, Mercedes-Benz, Toyota or Lexus. Use at your own risk.</p>
    </SiteFooter>
  );
}
