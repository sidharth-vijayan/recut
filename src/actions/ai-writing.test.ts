import { beforeEach, describe, expect, it, vi } from "vitest";

/** Chat, cover letters and tailoring against a fake model that records what it was sent. */
const model = vi.fn<(o: { prompt: string; userId: string | null }) => Promise<{ text: string }>>(async () => ({
  text: "An answer.",
}));
const draft = vi.fn();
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
}));
vi.mock("@/lib/prisma", () => ({
  default: {
    resume: { findFirst: async () => null },
    vaultItem: { findMany: async () => vault },
    user: { findUnique: async () => ({ name: "Asha Rao" }) },
    tailoredResume: { create: async () => ({ id: "t1" }) },
    coverLetter: {
      create: async ({ data }: { data: object }) => ({ id: "l1", createdAt: new Date(0), ...data }),
    },
  },
}));

const { askCareerQuestion } = await import("./chat");
const { generateCoverLetter } = await import("./cover-letter");
const { tailorVaultWithAI } = await import("./vault");
const jd = "Build and test payment APIs in Node.js with a small backend team in Pune.";

beforeEach(() => {
  model.mockClear();
  vault = [{ type: "project", title: "Attendance app", bulletPoints: ["Built it in Flask"] }];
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
  it("are signed with the real name, which the model never sees", async () => {
    for (const ending of ["", "\n\nSincerely,\n[Your Name]", "\n\nBest regards,  \nCandidate\n"]) {
      model.mockResolvedValueOnce({ text: `Dear Acme,\n\nI send my regards.${ending}` });
      expect(await generateCoverLetter("SDE", "Acme", jd)).toMatchObject({
        data: { content: "Dear Acme,\n\nI send my regards.\n\nSincerely,\nAsha Rao" },
      });
    }
    expect(model.mock.calls[0][0].prompt).not.toContain("Asha Rao");
    expect(model.mock.calls[0][0].userId).toBe("u1");
  });

  it("are refused for an empty Vault, before anything is sent or charged", async () => {
    vault = [];
    expect(await generateCoverLetter("SDE", "Acme", jd)).toMatchObject({ success: false });
    expect(model).not.toHaveBeenCalled();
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
          { vaultItemId: "", title: "attendance app", originalBullets: ["Won a prize", "Used daily"], tailoredBullets: ["Won a prize"] },
        ],
        projects: [],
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
        originalBullets: ["", "Built it in Django"],
        tailoredBullets: ["Cut load time by 90%", "Built a Django app"],
      },
    ]);
    expect(data?.projects).toEqual([
      { vaultItemId: "b", title: "Attendance app", originalBullets: [], tailoredBullets: ["Won a prize"] },
    ]);
    expect(data?.skills).toEqual([
      { category: "Languages", items: ["Python", "Node JS", "C++", "CI/CD", "REST API"] },
    ]);
  });
});
