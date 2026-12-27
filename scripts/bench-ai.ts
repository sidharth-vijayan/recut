/**
 * AI pipeline benchmark: `npm run bench:ai`
 *
 * Sends real resume↔JD analyses through the same `generateAIObject` pipeline
 * users hit (failover, schema validation, repair-retry), then reports latency
 * percentiles and how often each recovery path fired. It reads the `[ai]`
 * record that pipeline already logs, so it measures the app, not a copy.
 *
 * COSTS REAL PROVIDER QUOTA. userId is null, so the app's own daily limit is
 * untouched, but every run is a real Gemini/Groq request.
 *
 *   BENCH_RUNS=50     number of calls (default 50)
 *   BENCH_GAP_MS=4000 pause between calls, to stay under free-tier rate limits
 *   BENCH_TAG=before  optional suffix for the results file name
 *
 * Results are printed and saved to scripts/bench-results/<date>.json — keep
 * that file: it is the evidence behind any number quoted from it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { test, vi } from "vitest";

// The pipeline is server-only; this script is a server context too.
vi.mock("server-only", () => ({}));

process.loadEnvFile(".env.local");

const RUNS = Number(process.env.BENCH_RUNS ?? 50);
const GAP_MS = Number(process.env.BENCH_GAP_MS ?? 4000);

// Fictional candidate and postings — no real person's data leaves the machine.
const RESUME = `ALEX SAMPLE — Software Engineer
SKILLS: TypeScript, React, Next.js, Node.js, PostgreSQL, Prisma, Python, Docker, AWS, Git
EXPERIENCE
Software Engineering Intern, Brightlane Analytics (Jun 2026 – Dec 2026)
- Built an internal reporting dashboard in Next.js used daily by a 20-person ops team
- Cut p95 dashboard load from 4.1s to 1.3s with Postgres indexes and query batching
- Added Zod validation to 12 REST endpoints, ending a recurring class of 500s
PROJECTS
Resume tailoring app — Next.js, Prisma, Supabase; LLM output validated with Zod and repaired on failure
Kaggle medical imaging — PyTorch classifier, pseudo-labelling, top-10% finish
EDUCATION
B.Tech, Computer Science (AI), 2023–2027, CGPA 8.6/10`;

const JDS = [
  `Backend Engineer, New Grad — Ledgerly (Bengaluru). Build payment APIs in Node.js and TypeScript on PostgreSQL. You will design REST services, write tests, and own features end to end. Nice to have: Kafka, Redis, AWS. 0-1 years experience.`,
  `Machine Learning Engineer Intern — Clinica AI. Train and evaluate PyTorch models for medical imaging, build data pipelines in Python, and ship models behind a FastAPI service. Familiarity with Docker and experiment tracking is a plus.`,
  `Full Stack Developer — Northwind Commerce. React and Next.js frontend, Node.js services, PostgreSQL with Prisma. Strong ownership, writing clean typed code, and collaborating with design. Experience with CI/CD and Vercel preferred.`,
];

type Record = { ok: boolean; provider?: string; repaired?: boolean; failedOver?: boolean; ms: number };

const pct = (sorted: number[], p: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : NaN;

test("AI pipeline benchmark", { timeout: 0 }, async () => {
  const { generateAIObject, availableProviders } = await import("@/lib/ai-provider");
  const { analysisSchema } = await import("@/lib/schemas");
  const { buildAnalysisPrompt } = await import("@/lib/analysis-prompt");

  // Capture the pipeline's own structured `[ai] {...}` records.
  const records: Record[] = [];
  const capture = (orig: (...a: unknown[]) => void) => (...args: unknown[]) => {
    const line = String(args[0] ?? "");
    const m = line.match(/^\[ai\] (\{.*\})$/);
    if (m) records.push(JSON.parse(m[1]));
    orig(...args);
  };
  console.log = capture(console.log.bind(console));
  console.error = capture(console.error.bind(console));
  // Vitest swallows console output; failure reasons must reach the terminal.
  // Each warning is one failed provider call, so they also give calls/request.
  let failedCalls = 0;
  console.warn = (...args: unknown[]) => {
    failedCalls++;
    process.stdout.write(`\n  ${String(args[0]).slice(0, 200)}\n`);
  };

  const providers = availableProviders();
  process.stdout.write(`Providers in order: ${providers.join(" → ")}. Runs: ${RUNS}\n`);

  for (let i = 0; i < RUNS; i++) {
    const jd = JDS[i % JDS.length];
    try {
      await generateAIObject({
        prompt: buildAnalysisPrompt(RESUME, jd),
        schema: analysisSchema,
        label: "bench-analyze",
        userId: null,
      });
    } catch {
      // Exhausted calls are already recorded as ok:false by the pipeline.
    }
    process.stdout.write(`\r${i + 1}/${RUNS}`);
    if (i < RUNS - 1) await new Promise((r) => setTimeout(r, GAP_MS));
  }

  const ok = records.filter((r) => r.ok);
  const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
  const firstTry = ok.filter((r) => !r.repaired && !r.failedOver).length;
  const rescued = records.length - firstTry; // calls whose first attempt failed
  const result = {
    date: new Date().toISOString(),
    providers,
    runs: records.length,
    succeeded: ok.length,
    successRate: ok.length / records.length,
    firstTrySuccess: firstTry,
    repairedOnSameProvider: ok.filter((r) => r.repaired && !r.failedOver).length,
    servedByFallback: ok.filter((r) => r.failedOver).length,
    exhausted: records.length - ok.length,
    // Provider requests made per user request (1 = answered first try).
    providerCallsPerRequest: (failedCalls + ok.length) / records.length,
    // Of calls whose first attempt failed, the share the pipeline still saved.
    recoveryRate: rescued ? (ok.length - firstTry) / rescued : null,
    latencyMs: { p50: pct(ms, 50), p95: pct(ms, 95), max: ms.at(-1) ?? NaN },
    byProvider: Object.fromEntries(
      [...new Set(ok.map((r) => r.provider))].map((p) => [p, ok.filter((r) => r.provider === p).length])
    ),
  };

  mkdirSync("scripts/bench-results", { recursive: true });
  const tag = process.env.BENCH_TAG ? `-${process.env.BENCH_TAG}` : "";
  const file = `scripts/bench-results/${result.date.slice(0, 10)}${tag}.json`;
  writeFileSync(file, JSON.stringify(result, null, 2) + "\n");
  process.stdout.write(`\n\n${JSON.stringify(result, null, 2)}\n\nSaved to ${file}\n`);
});
