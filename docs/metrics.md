# Recut — measured engineering metrics

Every number here comes from a file in `scripts/bench-results/` (raw output of
`npm run bench:ai`) or from the repo itself. Re-run before quoting anything new.

Measured 21 Dec 2026, on the real `generateAIObject` pipeline with the real
analysis prompt, fictional resume and job descriptions.

## What happened

1. **Silent production outage found.** The first benchmark run failed 100%:
   both configured models had been retired (`gemini-2.0-flash` → 404,
   `llama-3.3-70b-versatile` → 404), so every AI feature on the live site was
   down with no alert. Moved to `gemini-3.8-flash` and `openai/gpt-oss-120b`.
2. **Wasted retries removed.** The pipeline sent a "repair your JSON" retry
   even when the provider had refused outright (429/503/404) — a call that can
   never succeed. It now fails over immediately on provider errors and keeps
   repair-retry for invalid output only. Unit-tested
   (`src/lib/ai-provider.test.ts`); the new tests fail against the old code.
3. **Outage alerting added.** A daily GitHub Actions job sends each model a
   1-token request and fails (emailing the owner) on 404. A metadata-only check
   was tried first and rejected: Google still returned 200 for the retired
   model's metadata.

## Numbers

Conditions for all three runs: Gemini's free daily quota was exhausted (every
call 429), so every request had to fail over to Groq — a real primary-provider
outage.

| Run | File | Requests | Succeeded | Provider calls / request | p50 | p95 |
|---|---|---|---|---|---|---|
| Old retry logic, 2s pacing | `2026-12-21-before.json` | 12 | 10 | **3.17** | 1.7s | 2.2s |
| New logic, 2s pacing | `2026-12-21-after.json` | 12 | 10 | **2.00** | 1.9s | 6.8s |
| New logic, 8s pacing | `2026-12-21-after-paced.json` | 15 | **15 (100%)** | 2.00 | **1.7s** | **6.6s** |

- The 2 failures in each 2s run were Groq's per-minute rate limit, caused by
  the benchmark's own pacing — identical in both runs, so the comparison holds.
- Latency barely changed: the removed call was a fast 429. The win is calls
  (−37%), and with it provider quota, not speed. Don't claim a latency gain.
- Not measured yet: first-try success and repair-retry rate under normal
  conditions — Gemini was out of quota all day. Re-run when it resets
  (`BENCH_RUNS=30 BENCH_GAP_MS=8000 npm run bench:ai`).

## Repo facts (21 Dec 2026)

137 commits since May 2026 · ~13.4k lines of TypeScript · 53 tests (incl. a
cross-account isolation suite covering 13 write paths) · CI gate: lint,
typecheck, test, build · 40 server actions.

## Resume bullets (only measured claims)

- Built a schema-validated LLM pipeline (Zod) with automatic Gemini→Groq
  failover and repair-retry; served **100% of requests (15/15)** during a full
  primary-provider outage at **1.7s median latency**.
- Cut wasted provider calls per request by **37% (3.17 → 2.0)** by failing over
  immediately on provider errors, verified by a benchmark harness and unit
  tests that fail against the old logic.
- Caught a silent production outage (both LLM models retired upstream) with
  that harness, and added a daily CI probe that alerts on model retirement.
- Shipped with **53 automated tests**, including a cross-account isolation
  suite, behind a lint/typecheck/test/build CI gate.
