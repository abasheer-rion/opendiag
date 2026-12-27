import { SiteFooter } from "@opendiag/ui";
import { BLOB, REPO } from "../data/content.ts";

export function SiteBottom() {
  return (
    <SiteFooter>
      <ul className="foot-links">
        <li><a href={REPO}>GitHub</a></li>
        <li><a href="/#cars">Cars</a></li>
        <li><a href="/#faq">FAQ</a></li>
        <li><a href="/blog/">Blog</a></li>
        <li><a href="/download/">Mac app</a></li>
        <li><a href="/roadmap/">Roadmap</a></li>
        <li><a href="/why/">Why</a></li>
        <li><a href="/changelog/">Patch notes</a></li>
        <li><a href="/support/">Support</a></li>
        <li><a href={`${BLOB}/LICENSE`}>Licence</a></li>
        <li><a href="/credits/">Photo credits</a></li>
        <li><a href="/THIRD_PARTY_NOTICES.txt">Notices</a></li>
        <li><a href="/privacy/">Privacy</a></li>
        <li><a href="/terms/">Terms</a></li>
        <li><a href="/accessibility/">Accessibility</a></li>
      </ul>
      <p>Not affiliated with BMW, Mercedes-Benz, Toyota or Lexus. Use at your own risk.</p>
    </SiteFooter>
  );
}
