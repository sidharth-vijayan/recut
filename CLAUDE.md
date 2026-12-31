@AGENTS.md

# Recut — Project Context

AI career platform by Sidharth Vijayan. Built as a portfolio piece **and** a tool
he actually uses during job hunting. Both audiences matter: it has to look
credible to a hiring manager reading the code, and be pleasant to use daily.

## The product idea

The differentiator is the **Vault → Tailor loop**, not the individual AI tools:
write your experience once (every role, project, skill, with all the bullets),
then re-cut it per job description. Cover letters and chat read from that same
Vault; match analysis, the improver and interview prep read the uploaded resume.
Keep the loop front and centre; it's what separates this from every other resume
checker.

---

## Stack

Next.js 16 (App Router, Server Actions) · React 19 · TypeScript 5 (strict) ·
Tailwind v4 + shadcn/ui · Supabase (auth + storage) · Prisma 7 on Supabase
Postgres · Groq → Gemini AI failover · Recharts · Vitest · GitHub Actions → Vercel

**Next.js 16 note:** middleware is `src/proxy.ts` (renamed upstream). Read
`node_modules/next/dist/docs/` before assuming any API matches older Next.

---

## Architecture rules

These are load-bearing — breaking them reintroduces bugs that were already fixed.

### Authorization
All in `src/lib/auth.ts`. Never re-implement a Supabase client in an action.

- `getSessionUser()` — who is asking: the signed-in user, else the demo row
- `requireSyncedUserId()` — **reads**; guarantees the `User` row exists
- `requireWritableUserId()` — **writes**; also rejects demo accounts
- `requireUserProfile()` — full profile row

Supabase Auth and our `User` table are separate stores; signup creates the former
only. Any insert with a `userId` FK must go through a `*Synced*` helper.

The demo has no login. "Try the live demo" sets the `recut-demo` cookie, which
opens the `isDemo` row read-only. Don't give it a Supabase account again: every
visitor would hold a real session that can reach Supabase directly.

**Every mutation is scoped by `userId` in the WHERE clause** — `updateMany` /
`deleteMany` with `{ id, userId }`, checking `count === 0` for not-found. Never
fetch-then-check; never `update({ where: { id } })` alone.

### AI calls
Only through `src/lib/ai-provider.ts`, never a raw provider call:
`generateAIObject` for structured output (never bare `JSON.parse`),
`generateAIContent` for prose (chat). Both fail over and both
require `userId`: a credit is taken before the call and given back if no provider
answers. Never call `consumeAiCredit` yourself. A prompt over 100,000 characters
is refused with a reason, never cut.

Tailored resumes and cover letters are checked against the Vault before they are
saved (`src/lib/vault-check.ts`). Titles and "original" lines are always the
Vault's own text, never the model's copy of it, and a line that adds a number, a
name, sole credit or a lead, or drops a limit ("in staging"), is replaced by the
candidate's own. What a letter's sentence says after "I" may not use any word of
substance its Vault lines lack; the rest of the letter is written by our code.
Chat has only its prompt to keep it honest.

### Validation (`src/lib/schemas.ts`)
Two different postures, deliberately:
- **AI output — lenient.** Coerce `"82"`→`82`, clamp `140`→`100`, map unknown
  severities to `medium`. Rejecting over a coercible field just burns a retry.
- **User input — strict.** This is the trust boundary; the app is public and
  runs on the owner's API keys.

Groq's `json_object` mode **rejects top-level arrays** — always wrap list
responses in an object (`{ "rewrites": [...] }`).

### Errors
Actions return `ActionResponse<T>` and catch with
`toActionError(error, fallback)`. Typed errors (Auth/Demo/Quota/AI/Zod) pass
their message through; anything else is logged server-side and replaced with a
generic line so DB internals never reach the browser.

In the browser, call actions as `await orError(action(...))` (`src/lib/utils.ts`).
The call itself fails when the connection drops or after a deploy, and without
it the screen waits forever.

### Data fetching
Pages are **server components** that fetch and pass data down; clients receive
`initialItems`-style props. A failed load throws, so `error.tsx` shows; an empty
list would tell people their work is gone. Don't fetch on mount in an effect — the
lint rule
`react-hooks/set-state-in-effect` will fail CI. After an AI call, call
`router.refresh()` so the header's quota chip updates.

### Charts
Single-series, one hue, identity from axis labels. Ordinal ramps for ordered
stages. **Never** green/red status pairs as adjacent series — indistinguishable
with deuteranopia. Keep the table view.

---

## Schema (Prisma)

`User` (+ `isDemo`, `aiCallsDate`/`aiCallsCount` quota, contact fields for
resume export) · `Resume` · `JobAnalysis` · `Application` · `VaultItem` ·
`TailoredResume` (+ `shareId` for public links) · `CoverLetter` ·
`InterviewSession`

All child tables index `userId` and cascade on user delete.

---

## Environment

See `.env.example`. `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY`, `DATABASE_URL`,
`DIRECT_URL`, one of `GEMINI_API_KEY`/`GROQ_API_KEY`, optional
`DAILY_AI_LIMIT` (default 20), and
`SUPABASE_SERVICE_ROLE_KEY` (`deleteAccount` only — deleting the
Supabase Auth record needs admin rights; without the key the row survives and
erasure is incomplete). Server-side only, never `NEXT_PUBLIC_`.

### Legal pages
`/privacy`, `/terms` (refunds at `#refunds`) and `/cookies` live in the
`(legal)` route group and describe what the code actually does. Change the code
and the policy stops being true — update both, and bump `policyUpdated` in
`src/lib/site.ts`, which also holds the published contact address.

### Supabase setup
`prisma/supabase.sql` holds what Prisma can't create: the private `resumes`
bucket, its own-folder rule, and no table access from the browser. Run it on every
new project. The bucket stays **private**: uploads and deletes run as the
signed-in user under RLS, and the file is never read back (parsed text is stored
on `Resume`).

## Commands

```bash
npm run dev / build / lint / typecheck / test
npm run seed:demo      # seed the read-only demo account
npx prisma db push     # apply schema changes
npx prisma db execute --file prisma/supabase.sql   # new Supabase project: bucket + access
```

---

## Known gaps / future improvements

Deliberate scope cuts, not broken code. Add when the pain is real, not before.

1. **Export templates** — one layout in `src/lib/resume-document.ts`, modelled on
   "Jake's resume", the LaTeX template the owner's own resumes use, in the same
   font (Computer Modern: `src/lib/fonts`, embedded in both files). It does not copy the look of an uploaded file. Vault titles are
   split into its places by `entryFrom`; "GitHub: https://..." lines print beside
   the title. Education, publications and leadership are printed as written.
2. **Chat history** — per-session only. Needs a `ChatMessage` model + migration +
   load/save wiring. ~2h. Do it if chat gets heavy use.
3. **Pagination** — drafts and letters cap at 50 rows, interview sessions at 25;
   the tracker, resumes and Vault load everything. Cursor pagination. Defer until
   a real list actually gets that long.
4. **`sample-report`** — static/hardcoded landing showcase. Fine as-is; only wire
   it to real demo data if the hardcoding ever misleads.
5. **Email notifications** — none. No compelling trigger for a synchronous
   web app the owner opens directly; treat as YAGNI unless a real need appears.
6. **Password reset** — none. The login page gives the contact address instead.
   Needs a request page, a new-password page and Supabase email delivery. Build it
   before anyone but the owner depends on an account.

## History worth knowing

- The original Supabase project was **deleted** (free-tier purge after ~90 days
  idle), taking all data with it. The current project is a fresh one.
- The old DOCX export hardcoded fake employment details ("TechCorp Solutions",
  "Jan 2022 - Present") onto real resumes. Replaced by
  `src/lib/resume-document.ts`, which omits fields it doesn't have. Never
  reintroduce placeholder employment data into an export.
- The writing prompts used to ask for "quantified impact" and "target job
  keywords", and the model invented a number, tool or result in almost every
  bullet (found 27 Dec 2026). They now allow only facts from the bullet being
  rewritten. Never ask a writing prompt for something the Vault may not have.
