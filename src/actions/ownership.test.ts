import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Cross-account isolation: a signed-in user must never be able to change or
 * delete another user's rows, even with the row's real id.
 *
 * Every write action runs against an in-memory fake that applies `where`
 * literally. Actions scope by `{ id, userId }`, so the attacker's call matches
 * nothing. Drop `userId` from any of those WHERE clauses and the fake will
 * happily mutate the victim's row — and the matching test fails.
 */

const VICTIM = "victim-user";
const ATTACKER = "attacker-user";
let currentUser = ATTACKER;

type Row = Record<string, unknown> & { id: string };
const tables: Record<string, Row[]> = {};

/** Prisma ignores `undefined` fields in `data`; so does the fake. */
const defined = (data: object) =>
  Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));

const matches = (where: Record<string, unknown> = {}, row: Row) =>
  Object.entries(where).every(([k, v]) => row[k] === v);

function table(name: string) {
  const rows = () => (tables[name] ??= []);
  return {
    count: async ({ where }: { where?: Record<string, unknown> } = {}) =>
      rows().filter((r) => matches(where, r)).length,
    findFirst: async ({ where }: { where?: Record<string, unknown> } = {}) =>
      rows().find((r) => matches(where, r)) ?? null,
    findMany: async ({ where }: { where?: Record<string, unknown> } = {}) =>
      rows().filter((r) => matches(where, r)),
    findUniqueOrThrow: async ({ where }: { where: Record<string, unknown> }) => {
      const row = rows().find((r) => matches(where, r));
      if (!row) throw new Error("No record found.");
      return row;
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: crypto.randomUUID(), ...data } as Row;
      rows().push(row);
      return row;
    },
    update: async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
      const row = rows().find((r) => matches(where, r));
      if (!row) throw new Error("Record to update not found.");
      return Object.assign(row, defined(data));
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
      const hit = rows().filter((r) => matches(where, r));
      hit.forEach((r) => Object.assign(r, defined(data)));
      return { count: hit.length };
    },
    delete: async ({ where }: { where: Record<string, unknown> }) => {
      const i = rows().findIndex((r) => matches(where, r));
      if (i < 0) throw new Error("Record to delete does not exist.");
      return rows().splice(i, 1)[0];
    },
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      const before = rows().length;
      tables[name] = rows().filter((r) => !matches(where, r));
      return { count: before - tables[name].length };
    },
  };
}

vi.mock("@/lib/prisma", () => ({
  default: {
    vaultItem: table("vaultItem"),
    application: table("application"),
    coverLetter: table("coverLetter"),
    interviewSession: table("interviewSession"),
    tailoredResume: table("tailoredResume"),
    resume: table("resume"),
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  },
}));

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requireUserId: async () => currentUser,
  requireSyncedUserId: async () => currentUser,
  requireWritableUserId: async () => currentUser,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ storage: { from: () => ({ remove: async () => ({}) }) } }),
}));
// Reaching a model at all would mean the ownership check was skipped.
vi.mock("@/lib/ai-provider", () => ({
  AIError: class AIError extends Error {},
  generateAIObject: async () => {
    throw new Error("AI must not be called for another user's data");
  },
  generateAIContent: async () => {
    throw new Error("AI must not be called for another user's data");
  },
}));
vi.mock("pdf-parse", () => ({ PDFParse: class {} }));
vi.mock("mammoth", () => ({ default: {} }));

const { saveVaultItem, deleteVaultItem } = await import("./vault");
const {
  createApplication,
  updateApplicationStatus,
  updateApplicationDetails,
  deleteApplication,
} = await import("./application");
const { deleteCoverLetter } = await import("./cover-letter");
const { answerInterviewQuestion, deleteInterviewSession } = await import("./interview");
const { deleteTailoredResume, setTailoredResumeShared } = await import("./tailored");
const { setDefaultResume, deleteResume } = await import("./resumes");
const { updateResumeText } = await import("./resume");

const ID = "11111111-1111-4111-8111-111111111111";

/** One victim-owned row in every table, snapshotted so we can diff after. */
function seed() {
  for (const k of Object.keys(tables)) delete tables[k];
  const own = { id: ID, userId: VICTIM };
  tables.vaultItem = [{ ...own, type: "experience", title: "Real job", bulletPoints: ["x"] }];
  tables.application = [
    { ...own, jobTitle: "SWE", company: "Acme", status: "applied", appliedAt: new Date("2026-12-02") },
  ];
  tables.coverLetter = [{ ...own, content: "Dear..." }];
  tables.interviewSession = [
    { ...own, jobTitle: "SWE", company: "Acme", questions: [{ id: "q1", category: "technical", question: "Why?" }] },
  ];
  tables.tailoredResume = [
    {
      ...own,
      jobTitle: "SWE",
      company: "Acme",
      shareId: null,
      createdAt: new Date("2026-12-01"),
      tailoredData: { jobTitle: "SWE", company: "Acme", experiences: [] },
    },
  ];
  tables.resume = [{ ...own, fileUrl: "", parsedText: "My resume", isDefault: false }];
  return structuredClone(tables);
}

describe("another user's rows cannot be modified", () => {
  let snapshot: typeof tables;
  beforeEach(() => {
    currentUser = ATTACKER;
    snapshot = seed();
  });

  const attacks: [string, () => Promise<{ success: boolean }>][] = [
    ["edit a vault item", () => saveVaultItem(ID, "experience", "Hijacked", ["y"])],
    ["delete a vault item", () => deleteVaultItem(ID)],
    ["move an application", () => updateApplicationStatus(ID, "offer")],
    ["edit an application", () => updateApplicationDetails(ID, { company: "Hijacked" })],
    ["delete an application", () => deleteApplication(ID)],
    ["delete a cover letter", () => deleteCoverLetter(ID)],
    ["answer an interview question", () =>
      answerInterviewQuestion(ID, "q1", "A long enough answer to pass the length check, honestly.")],
    ["delete an interview session", () => deleteInterviewSession(ID)],
    ["delete a tailored resume", () => deleteTailoredResume(ID)],
    ["publish a tailored resume", () => setTailoredResumeShared(ID, true)],
    ["set a default resume", () => setDefaultResume(ID)],
    ["edit resume text", () => updateResumeText(ID, "Hijacked")],
    ["delete a resume", () => deleteResume(ID)],
  ];

  it.each(attacks)("cannot %s", async (_, attack) => {
    const result = await attack();
    expect(result.success).toBe(false);
    expect(tables).toEqual(snapshot);
  });

  it("cannot copy someone else's tailored resume onto their own application", async () => {
    const result = await createApplication({
      jobTitle: "SWE",
      company: "Acme",
      status: "applied",
      appliedAt: "2026-12-18",
      tailoredResumeId: ID,
    });
    expect(result.success).toBe(false);
    expect(tables).toEqual(snapshot);
  });
});

describe("the resume sent with an application", () => {
  beforeEach(() => {
    currentUser = VICTIM;
    seed();
  });

  it("is kept as a copy that survives deleting the tailored draft", async () => {
    const appId = tables.application[0].id;
    expect((await updateApplicationDetails(appId, { tailoredResumeId: ID })).success).toBe(true);
    expect((await deleteTailoredResume(ID)).success).toBe(true);
    expect(tables.tailoredResume).toHaveLength(0);

    // Re-saving the application with the same (now dangling) id keeps the copy.
    expect((await updateApplicationDetails(appId, { tailoredResumeId: ID, notes: "Round 2" })).success).toBe(true);
    expect(tables.application[0].resumeSnapshot).toMatchObject({ company: "Acme" });
    expect(tables.application[0].resumeLabel).toBe("SWE at Acme · 1 Dec 2026");
  });

  it("saves a typed resume file name, and an emptied field clears it", async () => {
    const appId = tables.application[0].id;
    await updateApplicationDetails(appId, { resumeName: "SDE resume", notes: "Referral" });
    expect(tables.application[0]).toMatchObject({ resumeName: "SDE resume", notes: "Referral" });

    await updateApplicationDetails(appId, { resumeName: null, notes: null });
    expect(tables.application[0]).toMatchObject({ resumeName: null, notes: null });
  });
});

describe("the owner still can (proves the fake isn't rejecting everything)", () => {
  beforeEach(() => {
    currentUser = VICTIM;
    seed();
  });

  it("edits and deletes their own vault item", async () => {
    expect((await saveVaultItem(ID, "experience", "Renamed", ["y"])).success).toBe(true);
    expect(tables.vaultItem[0].title).toBe("Renamed");
    expect((await deleteVaultItem(ID)).success).toBe(true);
    expect(tables.vaultItem).toHaveLength(0);
  });

  it("publishes and deletes their own tailored resume", async () => {
    expect((await setTailoredResumeShared(ID, true)).success).toBe(true);
    expect(tables.tailoredResume[0].shareId).toMatch(/^[a-f0-9]{32}$/);
    expect((await deleteTailoredResume(ID)).success).toBe(true);
  });
});
