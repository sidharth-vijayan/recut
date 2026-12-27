<div align="center">

# 👨🏻‍💻 Recut

### Write your experience once. Tailor it to every job.

[![CI](https://github.com/sidharth-vijayan/recut/actions/workflows/ci.yml/badge.svg)](https://github.com/sidharth-vijayan/recut/actions/workflows/ci.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-Auth%20%26%20DB-3ECF8E?style=flat-square&logo=supabase)](https://supabase.com/)
[![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?style=flat-square&logo=prisma)](https://www.prisma.io/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38BDF8?style=flat-square&logo=tailwindcss)](https://tailwindcss.com/)

**[Live demo](https://recutcv.vercel.app)** · no signup required

</div>

---

## The problem

Tailoring a resume per application is the advice everyone gives and nobody
follows, because it means rewriting the same six bullet points from scratch for
every posting. So people send the same generic resume to forty companies and get
filtered out by keyword-matching ATS software before a human reads it.

## The approach

Keep the experience, not the document.

You fill a **Vault** once — every role, project and skill, with all the bullet
points, including the ones that would never fit on a one-page resume. Then for
each job you paste the description, and Recut selects the relevant
subset, rewords each bullet for that job, and gives you a document to send.

```
   Vault (write once)          Job description          Tailored resume
  ┌──────────────────┐        ┌──────────────┐        ┌────────────────┐
  │ 4 roles          │        │              │        │ 2 roles        │
  │ 6 projects       │───────▶│  relevance   │───────▶│ 1 project      │
  │ 40 bullets       │        │  + rewrite   │        │ 9 bullets,     │
  │ 30 skills        │        │              │        │ reworded       │
  └──────────────────┘        └──────────────┘        └────────────────┘
                                                       PDF · DOCX · link
```

Cover letters and the career chat read from that same Vault, so they're grounded
in your actual experience rather than generic advice. Match analysis, the
improver and interview prep work on the resume you upload.

---

## Features

| | |
|---|---|
| **The Vault** | Your experience bank — roles, projects and skills, stored once. |
| **Instant Tailor** | Picks the relevant Vault items for a posting and rewords the bullets for it. Every draft is saved, with a side-by-side view of what changed. |
| **Job match analysis** | ATS-style match score, matching vs missing skills, and specific fixes. |
| **AI Improver** | Scores a resume, flags problems by severity, and rewrites any bullet in four styles. |
| **Interview Prep** | Generates questions this posting is likely to ask *you*, from your resume, then grades your answers and rewrites them. |
| **Cover letters** | Drafted from the Vault and saved. |
| **Ask AI** | Career questions answered against your own resume and Vault. |
| **Application tracker** | Pipeline by status, with notes and match scores. |
| **Analytics** | Funnel, application cadence, match-score distribution, and the skill gaps that keep recurring. |
| **Export & share** | ATS-safe PDF and DOCX, or a public read-only link at `/r/<id>`. |

---

## Engineering notes

The parts that were more interesting than CRUD.

### Two AI providers, one interface

A single-provider AI feature is down whenever that provider is. Every AI call in
the app goes through [`src/lib/ai-provider.ts`](src/lib/ai-provider.ts), which
tries Groq (`openai/gpt-oss-120b`) first and falls back to Gemini
(`gemini-3.8-flash`) on failure. Groq is reached over its OpenAI-compatible
REST endpoint, so the second provider costs zero extra dependencies.

### Treating model output as untrusted input

LLMs return JSON wrapped in markdown fences, prefixed with "Sure! Here's...",
or shaped subtly wrong — a score as `"82"`, a severity of `"critical"` when the
schema says `high`. A bare `JSON.parse` turns each of these into a 500.

`generateAIObject` runs a four-stage ladder before giving up:

```
provider A → parse + validate
   ↓ fails
provider A + repair prompt (the validation errors are fed back to the model)
   ↓ fails
provider B → parse + validate
   ↓ fails
provider B + repair prompt        → typed AIError, handled by the caller
```

A provider that refuses outright (overloaded, rate-limited, retired model) skips
the repair step, since there is no output to repair.

Extraction ([`extract-json.ts`](src/lib/extract-json.ts)) strips fences and
falls back to outermost-brace matching; validation
([`schemas.ts`](src/lib/schemas.ts)) uses Zod schemas that are deliberately
**lenient on AI output** — coercing `"82"` to `82`, clamping `140` to `100`,
mapping unknown severities to `medium` — because rejecting a whole response over
a coercible field just burns a retry. The same file's **user-input** schemas are
strict, because that's the trust boundary.

### Not letting the model rewrite your history

Valid JSON can still hold a job you never had. Told to rewrite "helped maintain
X", a model writes "maintained X", or adds a percentage. So each resume line
and letter sentence is checked against the Vault
([`vault-check.ts`](src/lib/vault-check.ts)) before anyone sees it. In a tailored
resume, job titles and the "original" lines come from the Vault, never from the
model's copy; an entry or skill the Vault doesn't have is dropped; and a rewrite
that adds a number or a tool, drops a limit such as "in staging", or turns shared
work into solo work, falls back to your own line. A cover letter is held tighter:
the model retells numbered Vault lines, the job or project is named from your own
title, and a sentence with any word of substance that isn't in its lines is
replaced by your own line. The check compares words, not meaning, so it can't
catch every overstatement: the resume screen shows each rewrite next to its
original.

### Rate limiting on someone else's dime

The deployment runs on my own API keys, so an open signup is an open invitation
to drain them. [`quota.ts`](src/lib/quota.ts) enforces a per-user daily cap with
two guarded `UPDATE`s — the increment is conditional on `count < limit`, so
Postgres evaluates the check and the cap can't be exceeded by concurrent
requests. A credit is taken *before* the provider call, so a request over the cap
never reaches a provider, and given back if no provider answers.

### Not fetching arbitrary URLs, carelessly

The "import from a link" feature makes the server fetch a user-supplied URL,
which is a textbook SSRF primitive. [`jd-import.ts`](src/actions/jd-import.ts)
resolves each hostname and rejects private, loopback, link-local and
carrier-grade-NAT ranges — including IPv4-mapped IPv6 — and follows redirects
manually so every hop is re-validated rather than letting a public URL bounce to
`169.254.169.254`.

### Charts that survive their readers

Every chart on the analytics page is single-series, so identity comes from axis
labels rather than colour. Pipeline stages use an ordinal ramp of one hue,
validated for monotone lightness and step separation in both themes. Status
colours (green/red) are deliberately *not* used for the stage bars — that pair
is near-indistinguishable with deuteranopia — so they appear only on tiles where
a word carries the meaning. A table view is one click away.

---

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router, Server Actions) + React 19 |
| Language | TypeScript 5, strict |
| Styling | Tailwind CSS v4 + shadcn/ui |
| Auth | Supabase Auth (SSR cookies via `@supabase/ssr`) |
| Database | Supabase Postgres via Prisma 7 |
| AI | Groq → Google Gemini failover |
| Docs | `pdf-parse`, `mammoth` (in), `jspdf`, `docx` (out) |
| Charts | Recharts |
| Testing | Vitest |
| CI/CD | GitHub Actions → Vercel |

---

## Running locally

**Prerequisites:** Node 22+, a Supabase project, and at least one AI API key
([Gemini](https://aistudio.google.com/apikey) or
[Groq](https://console.groq.com/keys) — both have free tiers).

```bash
git clone https://github.com/sidharth-vijayan/recut.git
cd recut
npm install
cp .env.example .env.local     # then fill it in
npx prisma db push                                 # tables
npx prisma db execute --file prisma/supabase.sql   # storage and access rules
npm run dev
```

[`prisma/supabase.sql`](prisma/supabase.sql) does what Prisma can't: it creates
the private `resumes` bucket (uploads fail without it), limits each person to
their own folder in it, and closes the tables to the browser, because this app
only reaches them from the server.

### Optional: seed the read-only demo account

```bash
npm run seed:demo
```

Adds the sample account behind the "Try the live demo" button to the database in
`DATABASE_URL`. It has no password: the button sets a cookie that opens it
read-only.

### Commands

```bash
npm run dev        # dev server
npm run build      # production build
npm test           # unit tests
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
npm run seed:demo  # seed the demo account
```

### Docker

```bash
docker compose up --build -d
# first run only, from the project folder, to create the tables:
DIRECT_URL=postgresql://recut:<POSTGRES_PASSWORD>@127.0.0.1:5432/recut npx prisma db push
```

Runs the app against a local Postgres; auth and storage still use your hosted
Supabase project. Compose reads `.env`, not `.env.local`, and `POSTGRES_PASSWORD`
has no default — set it there, so no database credential is ever committed. The
database is published on loopback only.

---

## Architecture

```
src/
├── actions/         # Server Actions — one file per domain
│   ├── analyze.ts       resume ↔ JD match analysis
│   ├── vault.ts         Vault CRUD + the tailoring engine
│   ├── interview.ts     question generation + answer grading
│   ├── jd-import.ts     SSRF-guarded URL importer
│   └── …
├── lib/
│   ├── ai-provider.ts   failover, repair-retry, schema validation
│   ├── vault-check.ts   keeps AI writing to the Vault's facts
│   ├── schemas.ts       Zod schemas (lenient out, strict in)
│   ├── quota.ts         per-user daily AI cap
│   ├── auth.ts          shared session/authorization helpers
│   └── resume-document.ts  one layout → PDF and DOCX
├── app/
│   ├── (auth)/          login, signup
│   ├── (dashboard)/     the product
│   ├── r/[shareId]/     public read-only resume
│   └── api/export/      PDF / DOCX download
└── components/
```

Authorization lives in `lib/auth.ts` and is applied per action:
`requireSyncedUserId` for reads, `requireWritableUserId` for writes (which also
rejects the demo account). Every mutation is scoped by `userId` in the `WHERE`
clause rather than checked after the fact, so a request for someone else's row
affects zero rows instead of leaking one.

---

## Status & roadmap

Working and deployed. Not yet built:

- [ ] Email notifications for follow-up reminders (needs a transactional email provider)
- [ ] Multiple resume templates — one today, in the style of Jake's resume
- [ ] Persisted chat history — conversations are per-session
- [ ] Pagination — drafts and letters show the latest 50, interview sessions the latest 25
- [ ] Password reset — for now, the login page says who to write to

---

<div align="center">

Built by [Sidharth Vijayan](https://github.com/sidharth-vijayan)

</div>
