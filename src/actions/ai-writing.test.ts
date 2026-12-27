import { beforeEach, describe, expect, it, vi } from "vitest";

/** Chat, cover letters and tailoring against a fake model that records what it was sent. */
const model = vi.fn<(o: { prompt: string }) => Promise<{ text: string }>>(async () => ({ text: "An answer." }));
const draft = vi.fn();
const charge = vi.fn(async () => {});
let vault: object[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/ai-provider", () => ({
  AIError: class extends Error {},
  generateAIContent: model,
  generateAIObject: draft,
}));
vi.mock("@/lib/quota", () => ({ QuotaError: class extends Error {}, consumeAiCredit: charge }));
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
  charge.mockClear();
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
  });

  it("are refused for an empty Vault, before anything is charged", async () => {
    vault = [];
    expect(await generateCoverLetter("SDE", "Acme", jd)).toMatchObject({ success: false });
    expect(charge).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });
});

describe("tailoring", () => {
  it("never turns shared work into sole credit", async () => {
    const entry = {
      originalBullets: ["Helped maintain the website", "Assisted staff with bugs", "Fixed bugs"],
      tailoredBullets: ["Maintained website", "Supported staff by fixing bugs", "Resolved bugs"],
    };
    const uneven = {
      originalBullets: ["Helped maintain the website", "Built an attendance app"],
      tailoredBullets: ["Built a Flask attendance app"],
    };
    draft.mockResolvedValueOnce({ data: { experiences: [entry], projects: [uneven], skills: [] } });
    const res = await tailorVaultWithAI(jd);
    expect(res.data?.projects[0].tailoredBullets).toEqual(["Built a Flask attendance app"]);
    expect(res.data?.experiences[0].tailoredBullets).toEqual([
      "Helped maintain the website",
      "Supported staff by fixing bugs",
      "Resolved bugs",
    ]);
  });
});
