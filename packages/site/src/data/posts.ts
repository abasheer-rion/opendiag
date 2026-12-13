// The blog. Newest first. Plain facts, written by the project.
export interface Post {
  id: string;
  date: string;
  title: string;
  body: readonly string[];
}

export const POSTS: readonly Post[] = [
  {
    id: "what-works-today",
    date: "2026-12-13",
    title: "What works today, and what does not",
    body: [
      "OpenDiag is early. The Mac app reads fault codes and live data, and records logs. The website has a demo, a car list and optional accounts.",
      "Everything so far was tested against a simulator and fake adapters. Nothing has been tried on a real car.",
      "Coding is not available. Changing a car's settings needs exact, checked data for each module, and we will only use data people have worked out themselves.",
    ],
  },
  {
    id: "why-open-source",
    date: "2026-12-13",
    title: "Why an open-source car diagnostic tool",
    body: [
      "A warning light tells you very little. Tools that tell you more are often paid, closed or made for one brand.",
      "OpenDiag is free under the Apache-2.0 licence. Anyone can read how it talks to a car, check it and improve it.",
      "If you have a car, an adapter or an afternoon, you can help. Start with the GitHub page.",
    ],
  },
];
