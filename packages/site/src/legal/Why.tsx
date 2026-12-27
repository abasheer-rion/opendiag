import { Button } from "@opendiag/ui";
import "../pages.css";

export function Why() {
  return (
    <>
      <h1>Why we are starting</h1>
      <p>We like working on BMWs. That is where this began.</p>
      <p>But we kept running into the same walls: trouble with other platforms, paywalls and software that is hard to get.</p>
      <p>AI is now easy to get. We want to use it with our own car&rsquo;s data, to understand how to repair things ourselves as the world gets more expensive.</p>

      <h2>What we are aiming for</h2>
      <p>A tool everyone could use, or connect to their own AI tools through MCP, a common way to plug AI into other software. We also want it to help people work out what is wrong with other people&rsquo;s cars.</p>

      <h2>Where we are</h2>
      <p>We are early. Nothing has been tried on a real car, and there is no MCP connection yet.</p>
      <p>AI can help you understand a problem, but it can be wrong. Where it matters, check with a mechanic.</p>

      <div className="page-actions">
        <Button variant="cta" href="/roadmap/">See the roadmap</Button>
        <Button variant="ghost" href="/coder/#demo">Try the web app</Button>
      </div>
    </>
  );
}
