# Recut — Future Scope

Working list for weekend sessions. **Temporary file — delete before the project
is called done.** Add items as they come up; tick them off as they land.

Long-standing deliberate scope cuts live in `CLAUDE.md` → *Known gaps / future
improvements*. This file is the active queue, not a duplicate of that.

---

## 1. Edit Application opens a blank form

- [x] **Bug.** Clicking the pencil on an application opens "Edit Application"
      with every field empty, so it behaves like a new entry.

**Root cause (traced 16 Sep 2026):**
`src/components/dashboard/add-application-modal.tsx` seeds all its fields from
`useState(editData?.… ?? "")` initializers, on the stated assumption that
"callers mount this only while it is open". That assumption is false —
`src/components/dashboard/applications-client.tsx:323` renders the modal
unconditionally and passes `isOpen={showModal || !!editingApp}`; the modal
mounts once with `editData === undefined` and the initializers never run again.
`src/components/dashboard/job-analyzer.tsx:186` is the second caller, create-only,
so it is unaffected either way.

**Fix:** force a remount per record rather than re-seeding from an effect (an
effect would trip the `react-hooks/set-state-in-effect` lint rule that gates CI):
`key={editingApp?.id ?? "new"}` on the `<AddApplicationModal>` in
`applications-client.tsx`. One line.

**Check:** open edit on an existing row → fields populated; close, open Add →
fields blank; edit row A, cancel, edit row B → shows B, not A.

---

## 2. Font is broken

- [x] **Bug, not a preference.** The site renders in the browser's default
      **serif** — no font change has ever actually taken effect.

**Root cause (found 14 Sep 2026, still unfixed):**
`src/app/layout.tsx` loads `Geist_Mono`, `Outfit` and `Plus_Jakarta_Sans` but
only puts `jakarta.variable` and `outfit.variable` on `<body>`;
`geistMono.variable` is never applied. `src/app/globals.css` then sets
`html { font-family: var(--font-sans) }`, and `--font-sans` (via `@theme inline`)
resolves to `var(--font-jakarta)`, which is undefined at the `html` level — the
declaration is invalid and falls back to serif.

So: **swapping which Google font is imported changes nothing.** Fix the
`--font-*` variable scope first (move the variables to `<html>`, or move the
`font-family` rule to `body`), *then* pick the family.

**Check:** in devtools, computed `font-family` on `<body>` is the sans, not a
serif fallback. Verify in the browser, not just in the CSS.

---

## 3. "View password" toggle on login

- [x] Let the user reveal what they typed. `src/components/auth/auth-form.tsx:135`
      is a plain `type="password"`.

An eye button inside the field that flips `type` between `password` and `text`.
Applies to signup too (same form component, `isSignup` branch). Keep it a real
`<button type="button">` with an `aria-label` and `aria-pressed` so it does not
submit the form and is reachable by keyboard.

---

## 4. Which resume version went to which company

- [x] **Feature — requested 18 Dec 2026, built 18 Dec 2026** (copy kept on the application, per Sidharth: deleting the draft must never lose it). On each application,
      record exactly which resume was sent, and be able to open/re-download
      that exact version later (e.g. before an interview).

**Today there is no link:** `Application` (prisma/schema.prisma) has no
reference to a `TailoredResume` or `Resume`, so the version sent is lost.

**Likely shape:** optional `tailoredResumeId` (and/or `resumeId` for an
uploaded file) on `Application`, picked in the add/edit modal and shown on the
application card with a download link. Things to decide first:
- Deleting a tailored draft must not silently erase the record of what was
  sent: `onDelete: SetNull` loses it, so either block deleting a draft that is
  linked, or snapshot the draft's content onto the application.
- Drafts are never edited after creation today, which is what makes a link a
  reliable record. If editing drafts is ever added, this needs a snapshot.
- Needs `npx prisma db push` (new nullable column — safe, no data loss).

---

## Carried over from earlier sessions

- [x] **Frontend do-over / glass restyle.** First pass done 14 Dec 2026 (tokens, glass cards, glow, headings). Font family still to be chosen by Sidharth — swap is two lines: the import in `src/app/layout.tsx` and `--font-sans` in `globals.css`. Sidharth calls the current UI "just
      the starter version" and does not want its look carried forward — glassy,
      clean-SaaS direction. The architecture rules in `CLAUDE.md` (auth helpers,
      `userId`-scoped mutations, `ActionResponse`) are the part worth keeping;
      the styling is disposable. Item 2 above is a prerequisite, not a separate job.
- [x] **Resume metrics — built 21 Dec 2026, shipped 25 Dec.** Vercel/Supabase dashboard numbers dropped 27 Dec: free plans keep 12-24h and Vercel hides latency. Groq now goes first (1.3s median). Still to measure: Groq vs Gemini answer quality. Results + bullets in `docs/metrics.md`. Also fixed: both AI models retired; AI model health check added to `.github/workflows/keepalive.yml` (needs repo secrets GEMINI_API_KEY + GROQ_API_KEY). Original plan: Sidharth wants to be guided through it,
      either tomorrow (19 Dec 2026) or in the last internship week, 27-31 Dec.
      Engineering metrics, **not** user counts (Recut has ~no users). Steps:
      1. write `scripts/bench-ai.mjs` (~20 lines): ~50 real prompts locally →
         p50/p95 latency, repair-retry recovery rate, Gemini→Groq failover rate
         (uses real AI quota; reads the `[ai]` log line in
         `src/lib/ai-provider.ts`, committed in `42ea54c`);
      2. free numbers: Vercel Observability, Supabase Reports;
      3. recount repo facts fresh (48 tests on 18 Dec 2026, CI gates);
      4. draft 2-3 resume bullets from measured numbers only.
