import { useEffect } from "react";
import { startReveal } from "./lib/reveal.ts";
import { TopBar } from "./components/TopBar.tsx";
import { Hero } from "./components/Hero.tsx";
import { Features } from "./components/Features.tsx";
import { HowItWorks } from "./components/HowItWorks.tsx";
import { Adapters } from "./components/Adapters.tsx";
import { Cars } from "./components/Cars.tsx";
import { Tested } from "./components/Tested.tsx";
import { Safety } from "./components/Safety.tsx";
import { Download } from "./components/Download.tsx";
import { Faq } from "./components/Faq.tsx";
import { Footer } from "./components/Footer.tsx";

export function App() {
  useEffect(() => startReveal(), []);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopBar />
      <main id="main" tabIndex={-1}>
        <span id="top" />
        <Hero />
        <Features />
        <HowItWorks />
        <Adapters />
        <Cars />
        <Tested />
        <Safety />
        <Download />
        <Faq />
      </main>
      <Footer />
    </>
  );
}
