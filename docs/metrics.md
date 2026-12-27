# Recut — measured engineering metrics

Every number here comes from a file in `scripts/bench-results/` (raw output of
`npm run bench:ai`) or from the repo itself. Re-run before quoting anything new.

Measured 21 and 27 Dec 2026, on the real `generateAIObject` pipeline with the real
analysis prompt, fictional resume and job descriptions. Every run before
"Groq first" below used the old order: Gemini, then Groq.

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
3. **Outage alerting added.** An every-other-day GitHub Actions job sends each model a
   1-token request and fails (emailing the owner) on 404. A metadata-only check
   was tried first and rejected: Google still returned 200 for the retired
   model's metadata.

## Numbers: Gemini out of quota (21 Dec)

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

## Numbers: Gemini overloaded (27 Dec)

Every Gemini call failed: 6 hung until the 20s deadline added in `b1d6a01`, 3
were refused with 503 "high demand". Raw requests without that deadline, sent
minutes earlier, were still unanswered after 50s (checked by hand, no file).

| File | Requests | Succeeded | Provider calls / request | p50 | Max |
|---|---|---|---|---|---|
| `2026-12-26-gemini-overloaded.json` (UTC date) | 9 | **9 (100%)** | 2.00 | 19.8s | **20.4s** |

- The deadline works, but the wait is nearly all Gemini: Groq answers in about
  1-2s. While Gemini hung, every user waited about 20s.

## Numbers: Groq first (27 Dec, same night)

The order was swapped because of the run above: Groq first, Gemini as backup.

| File | Requests | First-try success | Provider calls / request | p50 | Max |
|---|---|---|---|---|---|
| `2026-12-26-groq-first.json` (UTC date) | 15 | **15 (100%)** | **1.00** | **1.3s** | **1.8s** |

- Median 19.8s → 1.3s, but that compares against an *overloaded* Gemini. Don't
  claim it as a general speed-up: a healthy Gemini was never measured.
- No response needed a repair, so the repair-retry rate is still unmeasured.
- Speed and valid JSON were measured; answer quality of Groq vs Gemini was not.
- Groq's free tier reported 100 requests a day and 8,000 tokens a minute
  (response headers, 27 Dec), shared by all users. Gemini's allowance had run
  out by request 19 of a run on 21 Dec. Keep a run to about 15
  (`BENCH_RUNS=15 BENCH_GAP_MS=8000 npm run bench:ai`).

## Repo facts (27 Dec 2026)

140+ commits since May 2026 · ~13.6k lines of TypeScript · 68 tests (incl. a
cross-account isolation suite covering 13 write paths) · CI gate: lint,
typecheck, test, build · 40 server actions.

## Resume bullets (only measured claims)

- Built a schema-validated LLM pipeline (Zod) with repair-retry and automatic
  failover between two providers (Groq, Gemini); served **100% of normally paced
  requests (24/24)** across two real primary-provider outages.
- Used benchmark data to reorder those providers, cutting median response time
  during a real outage from **19.8s to 1.3s**.
- Cut wasted provider calls per request by **37% (3.17 → 2.0)** by failing over
  immediately on provider errors, verified by a benchmark harness and unit
  tests that fail against the old logic.
- Caught a silent production outage (both LLM models retired upstream) with
  that harness, and added a scheduled CI probe that alerts on model retirement.
- Shipped with **68 automated tests**, including a cross-account isolation
  suite, behind a lint/typecheck/test/build CI gate.
