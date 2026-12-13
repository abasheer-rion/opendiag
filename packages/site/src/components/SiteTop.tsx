import { Button, SiteHeader, type NavNode } from "@opendiag/ui";
import { REPO } from "../data/content.ts";
import { ThemeToggle } from "./ThemeToggle.tsx";

const LINKS: NavNode[] = [
  { id: "coder", label: "Web app", href: "/coder/" },
  { id: "cars", label: "Cars", href: "/#cars" },
  { id: "blog", label: "Blog", href: "/blog/" },
  { id: "faq", label: "FAQ", href: "/#faq" },
];

export function SiteTop() {
  return (
    <SiteHeader
      brand={{ name: "OpenDiag", href: "/" }}
      links={LINKS}
      actions={
        <>
          <ThemeToggle />
          <Button variant="tertiary" size="sm" href={REPO}>GitHub</Button>
          <Button variant="tertiary" size="sm" href="/coder/#account">Sign in</Button>
          <Button variant="primary" size="sm" href="/coder/#demo">Try demo</Button>
        </>
      }
    />
  );
}
