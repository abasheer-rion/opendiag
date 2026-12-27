import { useEffect, type JSX } from "react";
import { followHash } from "../lib/focus.ts";
import { SiteBottom } from "../components/SiteBottom.tsx";
import { Crumbs } from "../components/Crumbs.tsx";
import { SiteTop } from "../components/SiteTop.tsx";
import "../reading.css";
import { BLOB, REPO } from "../data/content.ts";
import { Accessibility } from "./Accessibility.tsx";
import { Changelog } from "./Changelog.tsx";
import { Download } from "./Download.tsx";
import { Privacy } from "./Privacy.tsx";
import { Roadmap } from "./Roadmap.tsx";
import { Support } from "./Support.tsx";
import { Terms } from "./Terms.tsx";
import { Why } from "./Why.tsx";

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

export const TITLES: Record<string, string> = { privacy: "Privacy policy", terms: "Terms", accessibility: "Accessibility", changelog: "Patch notes", support: "Support", download: "Download", roadmap: "Roadmap", why: "Why" };

const PAGES: Record<string, () => JSX.Element> = { privacy: Privacy, terms: Terms, accessibility: Accessibility, changelog: Changelog, support: Support, download: Download, roadmap: Roadmap, why: Why };

export function Legal({ page }: { page: string | undefined }) {
  const Body = PAGES[page ?? ""] ?? Missing;
  useEffect(followHash, []);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SiteTop />
      <main id="main" tabIndex={-1} className={page === "download" ? "wrap dl-page" : "wrap narrow legal"}>
        <Crumbs trail={[{ label: "Home", href: "/" }, { label: TITLES[page ?? ""] ?? "Page not found" }]} />
        <Body />
      </main>
      <SiteBottom />
    </>
  );
}
