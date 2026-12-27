import { expect, it } from "vitest";

import { sentencesFromVault } from "./vault-check";

it("knows one tool spelled two ways from two different tools", () => {
  const item = { id: "a", type: "experience", title: "Intern, Sparkline (2025)", bulletPoints: [] };
  const kept = (text: string, told: string) =>
    sentencesFromVault([{ lines: [1], sentence: `As an intern at Sparkline, I ${told}.` }], [{ item, text }]).length;

  expect(kept("Built it in React.js, Node.js and Postgres", "built it in React, Node and PostgreSQL")).toBe(1);
  expect(kept("Wrote REST APIs", "wrote a REST API")).toBe(1);
  expect(kept("Built it in JavaScript", "built it in Java")).toBe(0);
  expect(kept("Built dashboards", "built Spark dashboards")).toBe(0);
  expect(kept("Wrote C++ tools", "wrote C tools")).toBe(0);
});
