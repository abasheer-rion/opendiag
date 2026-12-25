import { useLayoutEffect } from "react";
import { Button, SiteHeader, type NavNode } from "@opendiag/ui";
import { REPO } from "../data/content.ts";
import { startTextReveal } from "../lib/reveal.ts";
import { useSignedIn } from "../lib/signedin.ts";
import { AccountButton } from "./AccountButton.tsx";

const LINKS: NavNode[] = [
  { id: "coder", label: "Web app", href: "/coder/" },
  { id: "cars", label: "Cars", href: "/#cars" },
  { id: "download", label: "Mac app", href: "/download/" },
  { id: "blog", label: "Blog", href: "/blog/" },
  { id: "faq", label: "FAQ", href: "/#faq" },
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
          <Button variant="tertiary" size="sm" href={REPO}>GitHub</Button>
          {email === null && <Button variant="tertiary" size="sm" href="/coder/#account">Sign in</Button>}
          <Button variant="primary" size="sm" href="/coder/#demo">Try demo</Button>
        </>
      }
      end={email === null ? undefined : <AccountButton email={email} />}
    />
  );
}
