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
const charge = vi.fn(async () => {});
const refund = vi.fn(async () => {});
vi.mock("@/lib/quota", () => ({ consumeAiCredit: charge, refundAiCredit: refund }));

const groq = vi.fn<(init: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", (_url: string, init: RequestInit) => groq(init));
const groqSays = (content: string, finish_reason = "stop") =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason }] }));

process.env.GEMINI_API_KEY = "test";
process.env.GROQ_API_KEY = "test";
vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "warn").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

const { generateAIContent, generateAIObject, AIError } = await import("./ai-provider");
const schema = z.object({ score: z.number() });
const run = (prompt = "p") => generateAIObject({ prompt, schema, label: "test", userId: "u1" });

beforeEach(() => {
  gemini.mockReset();
  groq.mockReset();
  charge.mockClear();
  refund.mockClear();
});

describe("generateAIObject", () => {
  it("answers from the first provider when its output is valid", async () => {
    groq.mockResolvedValueOnce(groqSays('{"score": 80}'));
    expect(await run()).toEqual({ data: { score: 80 }, provider: "groq" });
    expect(groq).toHaveBeenCalledTimes(1);
    expect(gemini).not.toHaveBeenCalled();
  });

  it("repairs invalid output on the same provider before failing over", async () => {
    groq
      .mockResolvedValueOnce(groqSays('{"score": "high"}'))
      .mockResolvedValueOnce(groqSays('{"score": 75}'));
    expect(await run()).toEqual({ data: { score: 75 }, provider: "groq" });
    expect(groq).toHaveBeenCalledTimes(2);
    expect(gemini).not.toHaveBeenCalled();
  });

  it("fails over at once when a provider errors — no pointless repair call", async () => {
    groq.mockResolvedValue(new Response("rate limited", { status: 429 }));
    gemini.mockResolvedValueOnce({ text: '{"score": 60}' });
    expect(await run()).toEqual({ data: { score: 60 }, provider: "gemini" });
    expect(groq).toHaveBeenCalledTimes(1);
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("fails over when Groq hangs instead of answering", async () => {
    // Like real fetch: rejects once its signal aborts, or never settles.
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    groq.mockImplementation(
      ({ signal }) =>
        new Promise((_, reject) => {
          if (signal?.aborted) reject(signal.reason);
        })
    );
    gemini.mockResolvedValueOnce({ text: '{"score": 60}' });
    expect(await run()).toEqual({ data: { score: 60 }, provider: "gemini" });
    timeout.mockRestore();
  });

  it("gives up on a hanging Gemini too, rather than waiting forever", async () => {
    vi.useFakeTimers();
    try {
      groq.mockResolvedValue(new Response("rate limited", { status: 429 }));
      // Like the real SDK: aborts at the configured timeout, or never settles.
      gemini.mockImplementation(
        (timeout) =>
          new Promise((_, reject) => {
            if (timeout) setTimeout(() => reject(new Error("aborted")), timeout);
          })
      );
      const result = expect(run()).rejects.toBeInstanceOf(AIError);
      await vi.advanceTimersByTimeAsync(30_000);
      await result;
    } finally {
      vi.useRealTimers();
    }
  });

  it("throws AIError once every provider has failed", async () => {
    groq.mockResolvedValue(new Response("gone", { status: 404 }));
    gemini.mockRejectedValue(new Error("404 model retired"));
    await expect(run()).rejects.toBeInstanceOf(AIError);
    expect(groq).toHaveBeenCalledTimes(1);
    expect(gemini).toHaveBeenCalledTimes(1);
  });
});

describe("credits", () => {
  const prose = (prompt = "p") => generateAIContent({ prompt, jsonMode: false, userId: "u1" });

  it("are given back when no provider answered", async () => {
    groq.mockImplementation(async () => new Response("rate limited", { status: 429 }));
    gemini.mockRejectedValue(new Error("503 overloaded"));
    await expect(run()).rejects.toThrow(/unavailable/);
    await expect(prose()).rejects.toThrow(/unavailable/);
    expect(charge).toHaveBeenCalledTimes(2);
    expect(refund).toHaveBeenCalledTimes(2);
  });

  it("are kept when a provider answered, even with something unusable", async () => {
    groq.mockImplementation(async () => groqSays("not json"));
    gemini.mockResolvedValue({ text: "not json" });
    await expect(run()).rejects.toThrow(/unusable/);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(refund).not.toHaveBeenCalled();
  });

  it("are not taken for a prompt that is too long to send", async () => {
    const long = "x".repeat(100_001);
    await expect(run(long)).rejects.toThrow(/too much text/);
    await expect(prose(long)).rejects.toThrow(/too much text/);
    expect(charge).not.toHaveBeenCalled();
    expect(groq).not.toHaveBeenCalled();
  });
});

describe("Groq responses", () => {
  const prose = () => generateAIContent({ prompt: "p", jsonMode: false, userId: null });

  it("removes **bold** marks from prose but leaves code alone", async () => {
    groq.mockResolvedValueOnce(groqSays("* **Gap:** know **kwargs, x**2 and **Go**"));
    expect((await prose()).text).toBe("* Gap: know **kwargs, x**2 and Go");
  });

  it("never shows a provider's raw error to the reader", async () => {
    groq.mockResolvedValue(new Response("rate limited", { status: 429 }));
    gemini.mockRejectedValue(new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}'));
    await expect(prose()).rejects.toThrow(/^The AI is unavailable right now/);
  });

  it("asks for JSON on object calls and never on prose calls", async () => {
    groq.mockImplementation(async () => groqSays('{"score": 1}'));
    await run();
    await prose();
    const [object, text] = groq.mock.calls.map(([init]) => String(init.body));
    expect(object).toContain("json_object");
    expect(object).toContain("valid JSON");
    expect(text).not.toMatch(/json/i);
  });

  it("asks a long prompt for no more output than the free tier has left", async () => {
    groq.mockImplementation(async () => groqSays('{"score": 1}'));
    await run();
    await generateAIObject({ prompt: "x".repeat(18_000), schema, label: "test", userId: "u1", thinkLess: true });
    const [short, long] = groq.mock.calls.map(([init]) => JSON.parse(String(init.body)));
    expect(short.max_tokens).toBe(4096);
    expect(short.reasoning_effort).toBeUndefined();
    expect(long.max_tokens).toBeLessThan(8000 - 18_000 / 4);
    expect(long.max_tokens).toBeGreaterThan(2500);
    expect(long.reasoning_effort).toBe("low");
  });

  it("replaces the hyphens and spaces that ATS and PDF fonts can't read", async () => {
    groq.mockResolvedValueOnce(groqSays("PCI\u2011DSS in 4.1\u202fs, 99.9\u202f% of 3\u202fservers — it’s done"));
    expect((await prose()).text).toBe("PCI-DSS in 4.1s, 99.9% of 3 servers — it’s done");
  });

  it("fails over instead of returning a letter that was cut off", async () => {
    groq.mockResolvedValueOnce(groqSays("Dear hiring team, I am", "length"));
    gemini.mockResolvedValueOnce({ text: "Dear hiring team, hello." });
    expect(await prose()).toEqual({ text: "Dear hiring team, hello.", provider: "gemini" });
  });
});
