import { beforeEach, expect, it, vi } from "vitest";

/** Who the app thinks is asking, for a real login, a demo visitor, and nobody. */

const REAL = { id: "real", email: "me@example.com", isDemo: false };
const DEMO = { id: "demo", email: "demo@example.com", isDemo: true };
let session: typeof REAL | null;
let demoCookie: boolean;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ has: () => demoCookie }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: session } }) } }),
}));
vi.mock("@/lib/prisma", () => ({
  default: {
    user: {
      findFirst: async () => DEMO,
      findUnique: async ({ where }: { where: { id: string } }) =>
        [REAL, DEMO].find((u) => u.id === where.id),
      upsert: async () => {},
    },
  },
}));

const { DemoError, AuthError, requireSyncedUserId, requireWritableUserId } = await import("./auth");

beforeEach(() => {
  session = null;
  demoCookie = false;
});

it("turns away someone with neither a login nor the demo cookie", async () => {
  await expect(requireSyncedUserId()).rejects.toThrow(AuthError);
});

it("lets a demo visitor read the demo account but never write", async () => {
  demoCookie = true;
  expect(await requireSyncedUserId()).toBe("demo");
  await expect(requireWritableUserId()).rejects.toThrow(DemoError);
});

it("keeps a signed-in person in their own account even with the demo cookie", async () => {
  session = REAL;
  demoCookie = true;
  expect(await requireWritableUserId()).toBe("real");
});
