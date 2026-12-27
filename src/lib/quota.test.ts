import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** One user row, with the few Prisma filters quota.ts uses applied literally. */
type Row = { aiCallsDate: Date | null; aiCallsCount: number };
type Where = {
  OR?: unknown;
  aiCallsDate?: Date;
  aiCallsCount?: { lt?: number; gt?: number };
};
let row: Row;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  default: {
    user: {
      findUnique: async () => row,
      updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
        const today = new Date(new Date().setUTCHours(0, 0, 0, 0)).getTime();
        const hit = where.OR
          ? row.aiCallsDate?.getTime() !== today
          : row.aiCallsDate?.getTime() === where.aiCallsDate?.getTime() &&
            row.aiCallsCount < (where.aiCallsCount?.lt ?? Infinity) &&
            row.aiCallsCount > (where.aiCallsCount?.gt ?? -1);
        if (!hit) return { count: 0 };
        const change = data.aiCallsCount as number | { increment?: number; decrement?: number };
        row = {
          aiCallsDate: (data.aiCallsDate as Date) ?? row.aiCallsDate,
          aiCallsCount:
            typeof change === "number"
              ? change
              : row.aiCallsCount + (change.increment ?? 0) - (change.decrement ?? 0),
        };
        return { count: 1 };
      },
    },
  },
}));

const { DAILY_AI_LIMIT, consumeAiCredit, getQuota, refundAiCredit } = await import("./quota");

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-27T20:00:00Z") });
  row = { aiCallsDate: null, aiCallsCount: 0 };
});
afterEach(() => vi.useRealTimers());

it("stops at the daily limit, and starts again the next day", async () => {
  for (let n = 0; n < DAILY_AI_LIMIT; n++) await consumeAiCredit("u1");
  await expect(consumeAiCredit("u1")).rejects.toThrow("used up");
  expect((await getQuota("u1")).remaining).toBe(0);

  vi.setSystemTime(new Date("2026-12-28T00:00:01Z"));
  expect((await getQuota("u1")).remaining).toBe(DAILY_AI_LIMIT);
  await consumeAiCredit("u1");
  expect((await getQuota("u1")).used).toBe(1);
});

it("gives a credit back, but never more than were taken", async () => {
  await consumeAiCredit("u1");
  await refundAiCredit("u1");
  await refundAiCredit("u1");
  expect((await getQuota("u1")).used).toBe(0);
});
