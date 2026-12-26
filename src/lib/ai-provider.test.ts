import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * The pipeline's three recovery paths, with fake providers: which calls are
 * made, in what order, and how many. No network, no quota.
 */

const gemini = vi.fn<(timeout?: number) => Promise<{ text: string }>>();
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    constructor(private opts: { httpOptions?: { timeout?: number } }) {}
    models = { generateContent: () => gemini(this.opts.httpOptions?.timeout) };
  },
}));
vi.mock("@/lib/quota", () => ({ consumeAiCredit: async () => {} }));

const groq = vi.fn<() => Promise<Response>>();
vi.stubGlobal("fetch", () => groq());
const groqSays = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }));

process.env.GEMINI_API_KEY = "test";
process.env.GROQ_API_KEY = "test";
vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

const { generateAIObject, AIError } = await import("./ai-provider");
const schema = z.object({ score: z.number() });
const run = () => generateAIObject({ prompt: "p", schema, label: "test" });

beforeEach(() => {
  gemini.mockReset();
  groq.mockReset();
});

describe("generateAIObject", () => {
  it("answers from the first provider when its output is valid", async () => {
    gemini.mockResolvedValueOnce({ text: '{"score": 80}' });
    expect(await run()).toEqual({ data: { score: 80 }, provider: "gemini" });
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(groq).not.toHaveBeenCalled();
  });

  it("repairs invalid output on the same provider before failing over", async () => {
    gemini
      .mockResolvedValueOnce({ text: '{"score": "high"}' })
      .mockResolvedValueOnce({ text: '{"score": 75}' });
    expect(await run()).toEqual({ data: { score: 75 }, provider: "gemini" });
    expect(gemini).toHaveBeenCalledTimes(2);
    expect(groq).not.toHaveBeenCalled();
  });

  it("fails over at once when a provider errors — no pointless repair call", async () => {
    gemini.mockRejectedValue(new Error("503 high demand"));
    groq.mockResolvedValueOnce(groqSays('{"score": 60}'));
    expect(await run()).toEqual({ data: { score: 60 }, provider: "groq" });
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(groq).toHaveBeenCalledTimes(1);
  });

  it("fails over when Gemini hangs instead of answering", async () => {
    vi.useFakeTimers();
    try {
      // Like the real SDK: aborts at the configured timeout, or never settles.
      gemini.mockImplementation(
        (timeout) =>
          new Promise((_, reject) => {
            if (timeout) setTimeout(() => reject(new Error("aborted")), timeout);
          })
      );
      groq.mockResolvedValueOnce(groqSays('{"score": 60}'));
      const result = run();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(groq).toHaveBeenCalledTimes(1);
      expect(await result).toEqual({ data: { score: 60 }, provider: "groq" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("throws AIError once every provider has failed", async () => {
    gemini.mockRejectedValue(new Error("404 model retired"));
    groq.mockResolvedValue(new Response("gone", { status: 404 }));
    await expect(run()).rejects.toBeInstanceOf(AIError);
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(groq).toHaveBeenCalledTimes(1);
  });
});
