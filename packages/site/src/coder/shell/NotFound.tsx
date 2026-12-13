import { PageHeader, Panel } from "@opendiag/ui";

export function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <Panel>There is no page at this address. <a href="#overview">Go to overview</a></Panel>
    </>
  );
}
