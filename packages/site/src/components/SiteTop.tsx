import { useLayoutEffect } from "react";
import { Button, SiteHeader, type NavNode } from "@opendiag/ui";
import { startTextReveal } from "../lib/reveal.ts";
import { useSignedIn } from "../lib/signedin.ts";
import { AccountButton } from "./AccountButton.tsx";

const LINKS: NavNode[] = [
  { id: "coder", label: "Web app", href: "/coder/" },
  { id: "download", label: "Mac app", href: "/download/" },
  { id: "roadmap", label: "Roadmap", href: "/roadmap/" },
  { id: "why", label: "Why", href: "/why/" },
  { id: "blog", label: "Blog", href: "/blog/" },
];

export function SiteTop() {
  const email = useSignedIn();
  // Every public page has this header, so the text fade-in starts here, before the first paint.
  useLayoutEffect(() => startTextReveal(), []);
  return (
    <SiteHeader
      brand={{ name: "OpenDiag", href: "/" }}
      links={LINKS}
      actions={
        <>
          {email === null && <Button variant="quiet" size="sm" href="/coder/#account">Sign in</Button>}
          <Button variant="cta" size="sm" href="/coder/#demo">Try the web app</Button>
        </>
      }
      end={email === null ? undefined : <AccountButton email={email} />}
    />
  );
}
