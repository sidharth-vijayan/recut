import { beforeEach, describe, expect, it, vi } from "vitest";

/** Chat, cover letters and tailoring against a fake model that records what it was sent. */
const model = vi.fn<(o: { prompt: string; userId: string | null }) => Promise<{ text: string }>>(async () => ({
  text: "An answer.",
}));
const draft = vi.fn();
const saveAnalysis = vi.fn();
let isDemo = false;
let vault: object[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/ai-provider", () => ({
  AIError: class extends Error {},
  generateAIContent: model,
  generateAIObject: draft,
}));
vi.mock("@/lib/quota", () => ({ QuotaError: class extends Error {} }));
vi.mock("@/lib/auth", () => ({
  AuthError: class extends Error {},
  DemoError: class extends Error {},
  requireSyncedUserId: async () => "u1",
  requireWritableUserId: async () => "u1",
  requireUserProfile: async () => ({ id: "u1", isDemo }),
}));
vi.mock("@/lib/prisma", () => ({
  default: {
    resume: { findFirst: async () => ({ id: "r1", parsedText: "Asha Rao, backend developer" }) },
    jobAnalysis: { create: saveAnalysis },
    vaultItem: { findMany: async () => vault },
    user: { findUnique: async () => ({ name: "Asha Rao" }) },
    tailoredResume: { create: async () => ({ id: "t1" }) },
    coverLetter: {
      create: async ({ data }: { data: object }) => ({ id: "l1", createdAt: new Date(0), ...data }),
    },
  },
}));

const { analyzeResumeWithAI } = await import("./analyze");
const { askCareerQuestion } = await import("./chat");
const { generateCoverLetter } = await import("./cover-letter");
const { tailorVaultWithAI } = await import("./vault");
const jd = "Build and test payment APIs in Node.js with a small backend team in Pune.";

beforeEach(() => {
  model.mockClear();
  vault = [{ type: "project", title: "Attendance app", bulletPoints: ["Built it in Flask"] }];
});

describe("job analysis", () => {
  it("is saved for a person, but not in the demo, where the next visitor would see it", async () => {
    for (isDemo of [false, true]) {
      draft.mockResolvedValueOnce({ data: { jobTitle: "SDE", company: "Acme", matchScore: 70 } });
      expect(await analyzeResumeWithAI("r1", jd)).toMatchObject({ success: true });
      expect(saveAnalysis).toHaveBeenCalledTimes(1);
    }
  });
});

describe("chat", () => {
  it("still answers the 12th question, and after a long paste, sending only recent turns", async () => {
    const history: { role: "user" | "assistant"; content: string }[] = [
      { role: "user", content: "a pasted job post ".repeat(500) },
    ];
    for (let n = 1; n <= 13; n++) {
      const res = await askCareerQuestion(`Question number ${n}?`, history);
      expect(res).toMatchObject({ success: true });
      history.push({ role: "user", content: `Question number ${n}?` });
      history.push({ role: "assistant", content: `Reply number ${n}.` });
    }
    const last = model.mock.calls.at(-1)![0].prompt;
    expect(last).toContain("Reply number 12.");
    expect(last).not.toContain("Question number 8?");
    expect(model.mock.calls.every(([call]) => call.userId === "u1")).toBe(true);
  });
});

describe("cover letters", () => {
  const intern = { id: "a", type: "experience", title: "Intern, Acme (2025)" };

  it("are signed with the real name, which the model never sees", async () => {
    draft.mockResolvedValueOnce({
      data: { facts: [{ lines: [1], sentence: "In a project called Attendance app, I built it in Flask." }], toLearn: [] },
    });
    expect(await generateCoverLetter("SDE", "Zeta", jd)).toMatchObject({
      data: {
        content: [
          "Dear Zeta Hiring Team,",
          "I am applying for the SDE position.",
          "In a project called Attendance app, I built it in Flask.",
          "Thank you for considering my application.",
          "Sincerely,\nAsha Rao",
        ].join("\n\n"),
      },
    });
    const call = draft.mock.calls.at(-1)![0];
    expect(call.prompt).not.toContain("Asha Rao");
    expect(call.userId).toBe("u1");
  });

  it("leave out what the Vault does not say", async () => {
    vault = [
      { ...intern, bulletPoints: ["Helped run 3 club workshops", "Technologies: Python, Pandas, Streamlit"] },
      { id: "b", type: "project", title: "Attendance app", bulletPoints: ["Built it in Flask", "Used daily by 40 students"] },
      { id: "c", type: "project", title: "Quiz bot", bulletPoints: ["Built it with LLMs"] },
      { id: "d", type: "skill", title: "Tools", bulletPoints: ["Docker", "Tailwind CSS"] },
    ];
    const say = async (...facts: [number[], string][]) => {
      draft.mockResolvedValueOnce({
        data: {
          facts: facts.map(([lines, sentence]) => ({ lines, sentence })),
          toLearn: ["Docker", "Tailwind", "Kafka", "Rust"],
        },
      });
      const res = await generateCoverLetter("SDE", "Zeta", `${jd} Docker, Tailwind and Kafka.`);
      return res.data?.content.split("\n\n").slice(2, -2);
    };

    const app = "In a project called Attendance app, I built a Flask app that 40 students use daily";
    expect(
      await say(
        [[1], "As an intern at Acme, I helped run 3 club workshops with Docker."], // a listed skill, not used there
        [[1], "As an intern at Acme, I ran 3 club workshops."], // the whole credit
        [[2, 3], `${app}, demonstrating strong teamwork.`],
        [[2], "In a project called Attendance app, I built it in Flask."], // told already
        [[4], "In a project called Quiz bot, I built an LLM bot for 500 people."], // a new number
        [[1, 4], "As an intern at Acme, I built it with LLMs."], // two places in one
        [[9], "I led a team at Google."] // no such line
      )
    ).toEqual([`${app}.`, "I am eager to learn Kafka."]);

    // Nothing true to say is an error, not a letter with a hole in it.
    expect(await say([[1], "As an intern at Acme, I analysed sales in Pandas."])).toBeUndefined();
  });

  it("are refused when the Vault has nothing to tell, before anything is sent or charged", async () => {
    draft.mockClear();
    for (vault of [[], [{ id: "d", type: "skill", title: "Tools", bulletPoints: ["Docker"] }]]) {
      expect(await generateCoverLetter("SDE", "Acme", jd)).toMatchObject({ success: false });
    }
    expect(draft).not.toHaveBeenCalled();
  });
});

describe("tailoring", () => {
  const job = { id: "a", type: "experience", title: "Intern, Acme (2025)" };

  it("never turns shared work into sole credit, or adds a number", async () => {
    const originalBullets = ["Helped maintain the website", "Assisted staff with bugs", "Fixed bugs", "Cut load time"];
    vault = [{ ...job, bulletPoints: originalBullets }];
    const tailoredBullets = ["Maintained website", "Supported staff by fixing bugs", "Resolved bugs", "Cut load time by 40%"];
    draft.mockResolvedValueOnce({
      data: { experiences: [{ vaultItemId: "a", title: "", originalBullets, tailoredBullets }], projects: [], skills: [] },
    });
    expect((await tailorVaultWithAI(jd)).data?.experiences[0].tailoredBullets).toEqual([
      "Helped maintain the website",
      "Supported staff by fixing bugs",
      "Resolved bugs",
      "Cut load time",
    ]);
  });

  it("shows the Vault's own titles, bullets and skills, never the model's version of them", async () => {
    vault = [
      { ...job, bulletPoints: ["Cut load time by 40%", "Built it in Django"] },
      { id: "b", type: "project", title: "Attendance app", bulletPoints: ["Won a prize", "Used daily"] },
      { id: "c", type: "skill", title: "Languages", bulletPoints: ["Python, Node.js, C++, CI/CD, REST APIs"] },
    ];
    draft.mockResolvedValueOnce({
      data: {
        experiences: [
          {
            vaultItemId: "a",
            title: "Senior Engineer, Acme (2021 - 2025)",
            originalBullets: ["Cut load time by 90%", "Built it  in Django."],
            tailoredBullets: ["Cut load time by 90%", "Built a Django app"],
          },
          { vaultItemId: "z", title: "CTO, Google", originalBullets: ["Ran it"], tailoredBullets: ["Ran it"] },
          // Filed under the wrong heading, id lost, and lists that cannot be paired up.
          { vaultItemId: "", title: "attendance app", originalBullets: ["Won a prize", "Used daily"], tailoredBullets: ["Won a prize", "Used by 900 people", "Grew"] },
        ],
        // The same entry again, under its own heading.
        projects: [
          { vaultItemId: "b", title: "Attendance app", originalBullets: ["Won a prize", "Used daily"], tailoredBullets: ["Won a prize", "In daily use"] },
          { vaultItemId: "b", title: "Attendance app", originalBullets: ["Used daily"], tailoredBullets: ["Used every day"] },
        ],
        skills: [
          { category: "Languages", items: ["Python", "Node JS", "C++", "CI/CD", "REST API", "Go", "Java", "Kubernetes"] },
          { category: "Cloud", items: ["AWS"] },
        ],
      },
    });
    const { data } = await tailorVaultWithAI(jd);
    expect(data?.experiences).toEqual([
      {
        vaultItemId: "a",
        title: "Intern, Acme (2025)",
        originalBullets: ["Built it in Django"],
        tailoredBullets: ["Built a Django app"],
      },
    ]);
    expect(data?.projects).toEqual([
      {
        vaultItemId: "b",
        title: "Attendance app",
        originalBullets: ["", "", "Used daily"],
        tailoredBullets: ["Won a prize", "Grew", "In daily use"],
      },
    ]);
    expect(data?.skills).toEqual([
      { category: "Languages", items: ["Python", "Node JS", "C++", "CI/CD", "REST API"] },
    ]);
  });

  it("keeps a real skill the model spelled the job's way, in the Vault's words", async () => {
    vault = [{ id: "c", type: "skill", title: "Skills", bulletPoints: ["React.js, Tailwind, Postgres, CI/CD, R&D", "HTML", "CSS"] }];
    const items = ["React", "Tailwind CSS", "PostgreSQL", "CI/CD pipelines", "R&D", "HTML and CSS", "Vue.js", "C"];
    draft.mockResolvedValueOnce({ data: { experiences: [], projects: [], skills: [{ category: "Web", items }] } });
    expect((await tailorVaultWithAI(jd)).data?.skills).toEqual([
      { category: "Web", items: ["React.js", "Tailwind", "Postgres", "CI/CD", "R&D", "HTML and CSS"] },
    ]);
  });
});
