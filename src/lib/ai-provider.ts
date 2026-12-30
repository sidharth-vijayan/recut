/**
 * Centralized AI provider with schema validation, repair-retry and failover.
 *
 * Every AI call in this app goes through here, which buys three things a bare
 * `fetch` to a model API does not:
 *
 *   1. **Failover** — Groq (openai/gpt-oss-120b) is tried first; if it is down,
 *      hanging, rate-limited or misconfigured, Gemini (gemini-3.8-flash)
 *      serves the same prompt. One provider having a bad day is not an outage.
 *      Groq leads because it answers in 1-2s and its free daily allowance is
 *      larger; see docs/metrics.md.
 *   2. **Schema validation** — `generateAIObject` parses the response against a
 *      Zod schema. LLMs return malformed or half-shaped JSON often enough that
 *      trusting `JSON.parse` alone means shipping crashes to users.
 *   3. **Repair-retry** — a response that parses but fails validation is sent
 *      back to the model once with its own errors attached, so a small slip does
 *      not need the other provider.
 *
 * One credit is taken per logical call before any provider is contacted, and
 * given back if no provider answered, so a request that gets nothing is free.
 */

import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";

import { consumeAiCredit, refundAiCredit } from "@/lib/quota";
import { extractJson } from "@/lib/extract-json";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AIProviderName = "gemini" | "groq";

interface AIGenerateOptions {
  /** The full prompt to send to the model */
  prompt: string;
  /** Whether to request JSON output (default: true) */
  jsonMode?: boolean;
  /** See GenerateObjectOptions */
  thinkLess?: boolean;
}

interface Metered {
  /** Whose daily credit pays for the call. Required, so nothing runs unmetered by accident. */
  userId: string | null;
}

interface AIGenerateResult {
  /** The raw text response from the model */
  text: string;
  /** Which provider actually fulfilled the request */
  provider: AIProviderName;
}

const UNAVAILABLE = "The AI is unavailable right now. Please try again later.";

/** Raised when every provider and retry has been exhausted. */
export class AIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AIError";
  }
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

// An overloaded provider can hold a request open for minutes before refusing
// it (seen on Gemini). Past this, give up on it and move on.
// ponytail: one limit for both. Groq's measured p95 is 6.6s; healthy Gemini is
// unmeasured. Raise it if the logs show good answers being cut off; Google
// rejects anything under 10s.
const PROVIDER_TIMEOUT_MS = 20_000;

async function generateWithGemini(opts: AIGenerateOptions): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");

  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: PROVIDER_TIMEOUT_MS } });

  const response = await ai.models.generateContent({
    model: "gemini-3.8-flash",
    contents: opts.prompt,
    config:
      opts.jsonMode !== false
        ? { responseMimeType: "application/json" }
        : undefined,
  });

  if (!response.text) throw new Error("Gemini returned an empty response.");
  return response.text;
}

/**
 * Groq's free tier refuses a request whose prompt plus max_tokens passes 8,000,
 * however short the answer turns out. A full Vault and a long job post are
 * about 5,000, so ask for what is left. English runs near 4 characters a token.
 */
const groqOutputRoom = (prompt: string) =>
  Math.min(4096, Math.max(2000, 7900 - Math.ceil(prompt.length / 3.7)));

/** Groq via its OpenAI-compatible REST endpoint — no extra dependency needed. */
async function generateWithGroq(opts: AIGenerateOptions): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set");

  const body: Record<string, unknown> = {
    model: "openai/gpt-oss-120b",
    messages: [{ role: "user", content: opts.prompt }],
    temperature: 0.3,
    max_tokens: groqOutputRoom(opts.prompt),
    // Its hidden thinking comes out of max_tokens too.
    ...(opts.thinkLess && { reasoning_effort: "low" }),
  };

  // JSON calls only: on a prose call this instruction wins over the prompt, and
  // chat answers reach the user as raw `{"answer": ...}`.
  if (opts.jsonMode !== false) {
    body.messages = [
      {
        role: "system",
        content:
          "You are a precise AI assistant. Always respond ONLY with valid JSON — no markdown fences, no commentary, no trailing text.",
      },
      { role: "user", content: opts.prompt },
    ];
    body.response_format = { type: "json_object" };
  }

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });

  if (!res.ok) {
    // Only the reason. The rest can repeat what the model wrote about someone's
    // resume, and this error goes to the server log.
    const body = await res.json().catch(() => null);
    throw new Error(`Groq API error ${res.status}: ${body?.error?.message ?? "no reason given"}`);
  }

  const data = await res.json();
  const choice = data?.choices?.[0];
  const text: string | undefined = choice?.message?.content;
  if (!text) throw new Error("Groq returned an empty response.");
  // Cut off mid-sentence: a prose caller would save it as if it were complete.
  if (choice.finish_reason === "length") throw new Error("Groq ran out of output tokens.");

  // This model writes "PCI‑DSS" with a non-breaking hyphen, and "4.1 s" or "99.9 %"
  // with a narrow space. ATS keyword matching misses both and the PDF font has neither.
  return text
    .replace(/[\u2010\u2011]/g, "-")
    .replace(/(\d)[\u00a0\u2009\u202f](?=%|(?:[kKMB]|ms|s|[KMGT]B)\b)/g, "$1")
    .replace(/[\u00a0\u2009\u202f]/g, " ");
}

const PROVIDERS: Record<
  AIProviderName,
  { envKey: string; run: (o: AIGenerateOptions) => Promise<string> }
> = {
  gemini: { envKey: "GEMINI_API_KEY", run: generateWithGemini },
  groq: { envKey: "GROQ_API_KEY", run: generateWithGroq },
};

/** Providers that actually have a key configured, in preference order. */
export function availableProviders(): AIProviderName[] {
  return (["groq", "gemini"] as const).filter((p) => !!process.env[PROVIDERS[p].envKey]);
}

/**
 * About 25,000 tokens. The Vault has no size limit of its own, so without this
 * one credit could buy a prompt of any length. Refused rather than cut: a cut
 * prompt gives a confident answer that ignores half of what the person wrote.
 */
const MAX_PROMPT_CHARS = 100_000;

/** Turn away what cannot work, then charge, so being turned away is free. */
async function startCall({ prompt, userId }: { prompt: string } & Metered) {
  const providers = availableProviders();
  if (providers.length === 0) {
    throw new AIError(
      "No AI provider is configured. Set GEMINI_API_KEY or GROQ_API_KEY."
    );
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new AIError(
      "That is too much text for one request. Shorten the job description, your resume or your Vault."
    );
  }
  if (userId) await consumeAiCredit(userId);
  return providers;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generate plain text with automatic Groq → Gemini failover.
 * Prefer `generateAIObject` when you expect structured output.
 *
 * @throws QuotaError if the user's daily allowance is spent.
 * @throws AIError if every configured provider fails.
 */
export async function generateAIContent(
  opts: AIGenerateOptions & Metered
): Promise<AIGenerateResult> {
  const providers = await startCall(opts);

  for (const name of providers) {
    try {
      const text = await PROVIDERS[name].run(opts);
      // Shown and copied as plain text, and models write **bold** even when told
      // not to. Code such as **kwargs or x**2 is left alone.
      return {
        text: text.replace(/\B\*\*([^\s*][^*\n]*)\*\*\B/g, "$1"),
        provider: name,
      };
    } catch (error) {
      console.warn(
        `[ai] ${name} failed: ${(error as Error)?.message ?? error}`
      );
    }
  }

  if (opts.userId) await refundAiCredit(opts.userId);
  // The reason is logged above; a provider's raw error is no use to the reader.
  throw new AIError(UNAVAILABLE);
}

interface GenerateObjectOptions<T> extends Metered {
  prompt: string;
  /** Zod schema the response must satisfy. */
  schema: z.ZodType<T>;
  /** Short name used in logs, e.g. "analyze" or "cover-letter". */
  label: string;
  /**
   * For prompts that carry the whole Vault: with full thinking a fuller Vault
   * used 3,300 of the 4,096 output tokens and the answer was cut off.
   */
  thinkLess?: boolean;
}

/**
 * Generate a schema-validated object.
 *
 * Attempts, in order, until one yields a value satisfying `schema`:
 *   provider A → provider A with repair prompt → provider B → provider B repair
 *
 * The repair step only follows a response that failed validation. A provider
 * error (overloaded, rate-limited, retired model) moves straight to the next
 * provider, since there is no output to repair.
 *
 * @throws QuotaError if the user's daily allowance is spent.
 * @throws AIError    if no attempt produced a valid object.
 */
export async function generateAIObject<T>(
  opts: GenerateObjectOptions<T>
): Promise<{ data: T; provider: AIProviderName }> {
  const providers = await startCall(opts);
  const startedAt = Date.now();

  let lastError: unknown;
  let calls = 0;
  let answered = false;

  for (const name of providers) {
    for (let attempt = 0; attempt < 2; attempt++) {
      calls++;
      const prompt =
        attempt === 0
          ? opts.prompt
          : `${opts.prompt}\n\n--- CORRECTION ---\nYour previous response was rejected: ${
              (lastError as Error)?.message ?? lastError
            }\nReturn ONLY the corrected JSON object. No prose, no markdown fences.`;

      // A provider that refuses (503 overloaded, 404 retired model, 429) gets
      // no repair attempt — "fix your JSON" cannot help a request that never
      // produced any. Fail over at once; repair is only for bad output.
      let text: string;
      try {
        text = await PROVIDERS[name].run({ prompt, jsonMode: true, thinkLess: opts.thinkLess });
        answered = true;
      } catch (error) {
        lastError = error;
        console.warn(
          `[ai] ${opts.label} attempt ${attempt + 1} on ${name} failed: ${
            (error as Error)?.message ?? error
          }`
        );
        break;
      }

      try {
        const parsed = opts.schema.parse(extractJson(text));
        console.log(
          `[ai] ${JSON.stringify({
            ok: true,
            label: opts.label,
            provider: name,
            repaired: attempt > 0,
            failedOver: name !== providers[0],
            ms: Date.now() - startedAt,
          })}`
        );
        return { data: parsed, provider: name };
      } catch (error) {
        lastError = error;
        console.warn(
          `[ai] ${opts.label} attempt ${attempt + 1} on ${name} failed: ${
            (error as Error)?.message ?? error
          }`
        );
      }
    }
  }

  // Same shape as the success record, so one log query over `[ai]` lines
  // yields a success rate and a failover rate rather than only the calls that
  // worked. Without this the exhausted case is invisible to counting.
  console.error(
    `[ai] ${JSON.stringify({
      ok: false,
      label: opts.label,
      attempts: calls,
      ms: Date.now() - startedAt,
      lastError: (lastError as Error)?.message ?? String(lastError),
    })}`
  );

  if (opts.userId && !answered) await refundAiCredit(opts.userId);
  throw new AIError(
    answered ? "The AI's answer came back unusable. Please try again." : UNAVAILABLE
  );
}
