import { useEffect, type JSX } from "react";
import { followHash } from "../lib/focus.ts";
import { SiteBottom } from "../components/SiteBottom.tsx";
import { SiteTop } from "../components/SiteTop.tsx";
import { BLOB, REPO } from "../data/content.ts";
import { Accessibility } from "./Accessibility.tsx";
import { Changelog } from "./Changelog.tsx";
import { Download } from "./Download.tsx";
import { Privacy } from "./Privacy.tsx";
import { Support } from "./Support.tsx";
import { Terms } from "./Terms.tsx";

export const UPDATED = "13 December 2026";
export const ISSUES = `${REPO}/issues`;
export const REPORT = `${REPO}/security/advisories/new`;
export const LICENSE = `${BLOB}/LICENSE`;

function Missing() {
  return (
    <>
      <h1>Page not found</h1>
      <p>There is no page at this address.</p>
      <p className="legal-go"><a href="/">Home</a><a href="/coder/">Web app</a><a href="/blog/">Blog</a></p>
    </>
  );
}

const PAGES: Record<string, () => JSX.Element> = { privacy: Privacy, terms: Terms, accessibility: Accessibility, changelog: Changelog, support: Support, download: Download };

export function Legal({ page }: { page: string | undefined }) {
  const Body = PAGES[page ?? ""] ?? Missing;
  useEffect(followHash, []);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteTop />
      <main id="main" tabIndex={-1} className="wrap narrow legal">
        <Body />
      </main>
      <SiteBottom />
    </>
  );
}
