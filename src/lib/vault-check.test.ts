import { describe, expect, it } from "vitest";

import { fromVault, letterSources, sentencesFromVault } from "./vault-check";

describe("a cover letter sentence", () => {
  const item = { id: "a", type: "experience", title: "Intern, Acme (2025)", bulletPoints: [] };
  const skills = ["Docker", "scikit-learn", "HTML and CSS"];
  const tell = (text: string, said: string) =>
    sentencesFromVault([{ lines: [1], sentence: `As an intern at Acme, I ${said}.` }], [{ item, text }], skills);

  it.each([
    ["Built it in React.js, Node.js and Postgres", "built it in React, Node and PostgreSQL"],
    ["Wrote REST APIs", "developed a REST API"],
    ["Full-stack app in Next.js", "built a full-stack app in Next.js"],
    ["Cut p95 latency 40% by adding Redis", "added Redis, cutting p95 latency by 40%"],
    ["Set up a pipeline that cut deploy time from 25 minutes to 4", "set up a pipeline, cutting deployment from 25 minutes to 4"],
    ["Helped a team of 4 run club workshops", "helped run club workshops with a team of 4"],
    ["Built the API, hosted on Render", "built the API and hosted it on Render"],
    ["Co-ordinated events, e.g. hackathons", "coordinated events such as hackathons"],
    ["Grew the list to 1,200+ readers", "grew the list to over 1200 readers"],
    ["Lead a team of 5", "led a team of 5"],
    ["Wrote SQL queries", "wrote a SQL query"],
    ["Built a dashboard for the support team", "built a support dashboard"],
  ])("is kept when it only rewords: %s", (text, said) => {
    expect(tell(text, said)).toEqual([`As Intern at Acme, I ${said}.`]);
  });

  it.each([
    ["Built it in JavaScript", "built it in Java"],
    ["Built dashboards", "built Spark dashboards"],
    ["Wrote C++ tools", "wrote C tools"],
    ["Built the API", "built the API with docker"],
    ["Built the API", "built the API. Docker was used to deploy it"],
    ["Built the API", "built the API, improving reliability"],
    ["Built the API", "built the API, which customers loved"],
    ["Built the product page", "built the production page"],
    ["Built the API", "built the API for hundreds of users"],
    ["Built the API for 40 users", "built the API for 400 users"],
    ["Built the API for 40 users", "built the API for over 40 users"],
    ["Reached 96–98% accuracy", "reached 98% accuracy"],
    ["Served 100% of paced requests", "served 100% of requests"],
    ["Cut errors in staging", "cut errors"],
    ["Cut the image size by about half", "cut the image size by half"],
    ["Won second place at a hackathon", "won a hackathon"],
    ["Ran the API work", "led the API work"],
    ["Tested the API", "built the API"],
    ["Worked on the API", "tested the API"],
    ["Learned Docker basics", "used Docker basics"],
    ["Helped build the API for the support desk", "built the API for the support desk"],
    ["Built the API with two classmates", "built the API"],
    ["Built the dashboard with two teammates", "built the dashboard for the team"],
    ["Built the API in a group", "built the API"],
    ["Used daily by 40 students", "built an app used daily by 40 students"],
  ])("goes back to the Vault's words when it says more: %s / %s", (text, said) => {
    expect(tell(text, said)).toEqual([`As Intern at Acme: ${text}.`]);
  });

  it("says truly where it happened, keeps one place together, and stops at four", () => {
    const club = { ...item, title: "Head, AI Club (2024 - Present)" };
    const app = { ...item, type: "project", title: "Recut — Resume App (2026)" };
    const job = { ...item, title: "Acme — Engineer" };
    const lines = [
      { item: club, text: "Ran 3 workshops" },
      { item: club, text: "Grew the club to 700 followers" },
      { item: app, text: "Built it in Next.js" },
      { item: job, text: "Wrote 105 tests" },
    ];
    const facts = [
      { lines: [9], sentence: "I led a team at Google." }, // no such line
      { lines: [1, 3], sentence: "As head of the AI Club, I ran 3 workshops in Next.js." }, // two places
      { lines: [2], sentence: "In a project called AI Club, I grew the club to 700 followers." },
      { lines: [3], sentence: "As a lead at Google, I built it in Next.js." },
      { lines: [2], sentence: "As head of the AI Club, I grew the club to 700 followers." }, // told already
      { lines: [1], sentence: "As head of the AI Club, I ran 3 workshops." },
      { lines: [4], sentence: "At Acme, I wrote 105 tests." },
    ];
    const told = [
      "As Head at AI Club, I grew the club to 700 followers.",
      "I also ran 3 workshops.",
      "In a project called Recut, I built it in Next.js.",
      "In one role (Acme — Engineer), I wrote 105 tests.",
    ];
    expect(sentencesFromVault([...facts, { lines: [5], sentence: "I won." }], [...lines, { item: job, text: "Won" }], [])).toEqual(told);

    facts[5].sentence = "As head of the AI Club, I ran 300 workshops.";
    told[1] = "Also: Ran 3 workshops.";
    expect(sentencesFromVault(facts, lines, [])).toEqual(told);
  });
});

describe("what a cover letter can draw on", () => {
  it("takes pasted bullets one by one, and tool lists as names", () => {
    const bulletPoints = ["- Built the API\n- Fixed 40 bugs", "Tech stack: Go, Redis, Docker", "Speed: Cut page load by 40%, halved the bundle, added caching", "Cut costs by a third with: caching, a CDN, smaller images", " - "];
    const { lines, names } = letterSources([{ id: "a", type: "project", title: "Shop", bulletPoints }]);
    expect(lines.map((l) => l.text)).toEqual(["Built the API", "Fixed 40 bugs", bulletPoints[2], bulletPoints[3]]);
    expect(names).toEqual(["Go, Redis, Docker"]);
  });
});

it("keeps links and the tools line as the Vault has them, picked or not, and out of letters", () => {
  const link = "GitHub: https://github.com/a/b";
  const tools = "Technologies: Python, SQL, React";
  const item = { id: "p1", type: "project", title: "App", bulletPoints: ["Built a booking app", link, tools] };
  const line = (text: string) => ({ vaultItemId: "p1", title: "App", originalBullets: [text], tailoredBullets: [text] });
  const reworded = { ...line(tools), tailoredBullets: ["Technologies: Python, SQL, Go"] };

  expect(fromVault([line("Built a booking app"), reworded], "project", [item])[0].tailoredBullets).toEqual([
    "Built a booking app",
    link,
    tools,
  ]);
  expect(letterSources([item]).lines.map((l) => l.text)).toEqual(["Built a booking app"]);
});
