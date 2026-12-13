import { Component, type ReactNode } from "react";
import { REPO } from "../data/content.ts";

/** Shown instead of a blank page when drawing it fails. Plain elements: the library may be what broke. */
export class Crash extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="crash" role="alert">
        <h1>Something went wrong</h1>
        <p>Reload the page. If it happens again, report it.</p>
        <p className="crash-go">
          <button type="button" className="ui-btn ui-btn-primary ui-btn-md" onClick={() => window.location.reload()}>Reload</button>
          <a className="ui-btn ui-btn-secondary ui-btn-md" href={`${REPO}/issues/new?template=bug.md`}>Report a problem</a>
        </p>
      </main>
    );
  }
}
