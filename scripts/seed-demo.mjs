/**
 * Fill the read-only demo account: `npm run seed:demo`.
 *
 * "Try the live demo" shows whichever `User` row is flagged `isDemo`. Nobody signs
 * in to it (see `loginAsDemo` in src/actions/auth.ts), so it has no password.
 * Re-runnable: existing demo data is replaced, not duplicated.
 *
 * The tailored draft, cover letter and interview feedback below are what the app
 * itself wrote for this Vault and DEMO_JD. Regenerate them if either changes,
 * so the demo never shows better writing than the product does.
 */

import { randomUUID } from "node:crypto";

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";

config({ path: ".env.local" });

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing from .env.local");
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg(new Pool({ connectionString: process.env.DATABASE_URL })),
});

const PROFILE = {
  // example.com is reserved, so this can never be somebody's real address.
  email: "siddharth.rao@example.com",
  name: "Siddharth Rao",
  location: "Bengaluru, India",
  linkedinUrl: "linkedin.com/in/demo-candidate",
  githubUrl: "github.com/demo-candidate",
  isDemo: true,
};

const VAULT_ITEMS = [
  {
    type: "experience",
    title: "Software Engineering Intern, Northwind Traders (2025 - Present)",
    bulletPoints: [
      "Built an internal analytics dashboard in Next.js and TypeScript used daily by a 20-person operations team, cutting manual report assembly from ~4 hours to under 10 minutes each week.",
      "Migrated 12 REST endpoints to a typed service layer with Zod validation, eliminating a recurring class of production 500s caused by unvalidated payloads.",
      "Added Postgres indexes and query batching to the reporting path, reducing p95 dashboard load time from 3.1s to 640ms.",
      "Wrote the onboarding runbook now used for every new engineering intern.",
    ],
  },
  {
    type: "experience",
    title: "Freelance Backend Developer, Meridian Logistics (2024 - 2025)",
    bulletPoints: [
      "Designed and shipped a shipment-tracking API in Node.js and Postgres serving ~50k requests/day at 99.9% uptime.",
      "Implemented idempotent webhook processing with a replay queue, removing duplicate-charge incidents entirely.",
      "Containerised the service with Docker and set up a GitHub Actions pipeline that cut deploy time from 25 minutes to 4.",
    ],
  },
  {
    type: "project",
    title: "Recut — AI Career Platform",
    bulletPoints: [
      "Full-stack Next.js 16 application with Supabase auth, Prisma/Postgres, and a dual-provider AI layer (Groq with automatic Gemini failover).",
      "Built a schema-validated AI pipeline that parses, validates and repairs model output.",
      "Implemented per-user rate limiting, ATS-safe PDF/DOCX export, and a public share-link renderer.",
    ],
  },
  {
    type: "project",
    title: "Transit Delay Predictor",
    bulletPoints: [
      "Trained a gradient-boosted model on 2 years of public transit data to predict bus arrival delays within a 3-minute window 87% of the time.",
      "Served predictions through a FastAPI endpoint behind a Redis cache, holding p99 latency under 120ms.",
    ],
  },
  {
    type: "skill",
    title: "Languages & Frameworks",
    bulletPoints: ["TypeScript", "JavaScript", "Python", "SQL", "React", "Next.js", "Node.js", "FastAPI"],
  },
  {
    type: "skill",
    title: "Infrastructure & Tools",
    bulletPoints: ["PostgreSQL", "Prisma", "Docker", "GitHub Actions", "Redis", "Supabase", "Vercel", "Git"],
  },
  {
    type: "education",
    title: "B.E. Computer Science (2022 - 2026)",
    bulletPoints: ["CGPA: 8.6 / 10", "Coursework: Databases, Operating Systems, Distributed Systems"],
  },
];

const APPLICATIONS = [
  { jobTitle: "Backend Engineer, New Grad", company: "Razorpay", status: "interview", matchScore: 82, daysAgo: 6 },
  { jobTitle: "Software Engineer I", company: "Atlassian", status: "applied", matchScore: 74, daysAgo: 11 },
  { jobTitle: "Full Stack Engineer", company: "Zerodha", status: "offer", matchScore: 91, daysAgo: 28 },
  { jobTitle: "Platform Engineer", company: "Freshworks", status: "rejected", matchScore: 58, daysAgo: 34 },
  { jobTitle: "SDE Intern", company: "Swiggy", status: "rejected", matchScore: 63, daysAgo: 47 },
  { jobTitle: "Backend Developer", company: "CRED", status: "applied", matchScore: 78, daysAgo: 3 },
  { jobTitle: "Software Engineer (Data)", company: "Postman", status: "saved", matchScore: null, daysAgo: 1 },
  { jobTitle: "Junior Backend Engineer", company: "Hasura", status: "interview", matchScore: 85, daysAgo: 19 },
];

const ANALYSES = [
  { jobTitle: "Backend Engineer, New Grad", company: "Razorpay", matchScore: 82, missing: ["Kubernetes", "Kafka", "System Design"], matching: ["Node.js", "PostgreSQL", "Docker"], daysAgo: 6 },
  { jobTitle: "Software Engineer I", company: "Atlassian", matchScore: 74, missing: ["Java", "Kubernetes", "Distributed Systems"], matching: ["TypeScript", "React", "Git"], daysAgo: 11 },
  { jobTitle: "Full Stack Engineer", company: "Zerodha", matchScore: 91, missing: ["Kafka"], matching: ["React", "Node.js", "PostgreSQL", "Redis"], daysAgo: 28 },
  { jobTitle: "Platform Engineer", company: "Freshworks", matchScore: 58, missing: ["Kubernetes", "Terraform", "AWS", "Go"], matching: ["Docker", "CI/CD"], daysAgo: 34 },
  { jobTitle: "Backend Developer", company: "CRED", matchScore: 78, missing: ["Kafka", "System Design"], matching: ["Node.js", "PostgreSQL", "Redis"], daysAgo: 3 },
  { jobTitle: "Junior Backend Engineer", company: "Hasura", matchScore: 85, missing: ["GraphQL", "Haskell"], matching: ["TypeScript", "PostgreSQL", "Docker"], daysAgo: 19 },
];

// Written for the demo; not a real posting.
const DEMO_JD = `Backend Engineer, New Grad (Bengaluru)

You will build and run the services that move money for online businesses.

- Build REST APIs and background jobs, and own them in production.
- Keep payment flows correct when requests are retried, time out or arrive twice.
- Find and fix slow queries and endpoints.
- Write tests, review code and ship through CI/CD.

We look for 0 to 1 years of experience (internships count), solid basics in Node.js,
Go or Java, SQL, and some work with PostgreSQL, Docker and Git. Redis, Kafka,
Kubernetes and system design are a bonus.`;

/** One Vault entry with its rewritten bullets, in the same order as the originals. */
const tailored = (index, tailoredBullets) => ({
  vaultItemId: "",
  title: VAULT_ITEMS[index].title,
  originalBullets: VAULT_ITEMS[index].bulletPoints,
  tailoredBullets,
});

const TAILORED = {
  jobTitle: "Backend Engineer, New Grad",
  company: "Razorpay",
  justification:
    "Selected the intern and freelance roles that demonstrate direct experience building Node.js services, REST APIs, and PostgreSQL-backed systems. Highlighted project work that reinforces full-stack backend skills and included matching technical skills from the candidate's vault.",
  experiences: [
    tailored(0, [
      "Built internal analytics dashboard in Next.js and TypeScript used daily by 20-person ops team, reducing manual report assembly from ~4 hours to under 10 minutes weekly.",
      "Migrated 12 REST endpoints to a typed service layer with Zod validation, eliminating recurring production 500 errors from unvalidated payloads.",
      "Added PostgreSQL indexes and query batching to reporting path, reducing p95 dashboard load time from 3.1s to 640ms.",
      "Wrote onboarding runbook now used for every new engineering intern.",
    ]),
    tailored(1, [
      "Designed and shipped shipment-tracking API in Node.js and PostgreSQL serving ~50k requests/day at 99.9% uptime.",
      "Implemented idempotent webhook processing with replay queue, removing duplicate-charge incidents entirely.",
      "Containerised service with Docker and set up GitHub Actions pipeline, cutting deploy time from 25 minutes to 4 minutes.",
    ]),
  ],
  projects: [
    tailored(2, [
      "Built full-stack Next.js 16 application with Supabase auth, Prisma/PostgreSQL, and dual-provider AI layer (Groq with automatic Gemini failover).",
      "Built schema-validated AI pipeline that parses, validates, and repairs model output.",
      "Implemented per-user rate limiting, ATS-safe PDF/DOCX export, and public share-link renderer.",
    ]),
  ],
  skills: [
    { category: "Languages & Frameworks", items: ["Node.js", "SQL", "TypeScript", "JavaScript"] },
    { category: "Infrastructure & Tools", items: ["PostgreSQL", "Docker", "Git", "Redis"] },
  ],
  education: VAULT_ITEMS.filter((item) => item.type === "education").map((item) => ({
    title: item.title,
    details: item.bulletPoints,
  })),
};

const COVER_LETTER = `Dear Razorpay Hiring Team,

I am applying for the Backend Engineer, New Grad position.

As a freelance backend developer at Meridian Logistics, I designed a shipment-tracking API in Node.js with PostgreSQL that handles ~50k requests/day and maintains 99.9% uptime. I implemented idempotent webhook processing with a replay queue, removing duplicate-charge incidents entirely. I containerized the service with Docker and set up a GitHub Actions pipeline that cut deploy time from 25 minutes to 4. As an intern at Northwind Traders, I migrated 12 REST endpoints to a typed service layer with Zod validation, eliminating a recurring class of production 500 errors, and added PostgreSQL indexes and query batching that reduced the p95 dashboard load time from 3.1s to 640ms.

I am eager to learn Go, Kafka, and Kubernetes.

Thank you for considering my application.

Sincerely,
Siddharth Rao`;

const QUESTIONS = [
  {
    category: "technical",
    question: "Can you walk me through how you implemented idempotent webhook processing for the shipment-tracking API, and how you ensured exactly-once semantics under high load?",
    rationale: "Probes the candidate's claim of handling retries and idempotency, a key requirement for payment flows.",
    answer: "A carrier's system sometimes sent us the same webhook twice, and a few customers were billed double because of it. I saved every event's ID in Postgres with a unique constraint, so when a repeat arrived the insert failed and we skipped it. Events that failed halfway went into a replay queue and were retried with the same ID. After that we had no duplicate charges.",
    feedback: {
      score: 45,
      verdict: "The answer is brief and misses key details about concurrency and high-load handling.",
      strengths: [
        "Identified duplicate webhook issue",
        "Used a unique constraint in Postgres to deduplicate",
        "Implemented a replay queue for partially-failed events",
      ],
      improvements: [
        "Explain how you handle race conditions when two identical webhooks arrive simultaneously",
        "Describe the transaction or UPSERT logic used to guarantee atomicity",
        "Show how the solution scales under high load (e.g., connection pooling, batching)",
        "Provide metrics or testing approach that proved exactly-once semantics",
      ],
      rewrittenAnswer: "We noticed that the carrier sometimes sent the same webhook twice, which caused a few customers to be billed double. To prevent this, we stored each event's ID in a Postgres table with a unique constraint. When a duplicate webhook arrived, the insert failed and we simply skipped processing that event. If an event failed partway through, we placed it on a replay queue and retried it using the same ID. After implementing this, we stopped seeing duplicate charges.",
    },
  },
  {
    category: "technical",
    question: "Your resume mentions cutting dashboard p95 load time via indexing and query batching; can you describe the specific PostgreSQL indexes you added and how you measured their impact?",
    rationale: "Validates performance-optimization experience relevant to finding slow queries.",
  },
  {
    category: "technical",
    question: "Explain how you set up your CI/CD pipeline with GitHub Actions for the Node.js services you built, and what steps you included to guarantee safe deployments?",
    rationale: "Checks depth of CI/CD knowledge, a core part of the role's shipping responsibilities.",
  },
  {
    category: "technical",
    question: "Although you have strong Node.js experience, you haven't listed Go or Java; how would you approach learning a new backend language quickly to contribute to existing services?",
    rationale: "Assesses ability to fill language gaps noted in the job description.",
  },
  {
    category: "behavioral",
    question: "Tell me about a time when you discovered a performance regression after a deployment and how you resolved it?",
    rationale: "Evaluates problem-solving under production pressure, reflecting the candidate's dashboard optimization work.",
  },
  {
    category: "behavioral",
    question: "Describe a situation where you had to coordinate with a non-technical team (e.g., product or design) to define API requirements for the analytics dashboard. How did you ensure alignment?",
    rationale: "Shows collaboration skills during the internal dashboard project.",
  },
  {
    category: "behavioral",
    question: "Give an example of a time you received critical feedback on your code or design; how did you respond and what changes did you make?",
    rationale: "Assesses receptiveness to feedback, important for code review culture.",
  },
];

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

const DEMO_RESUME_TEXT = `SIDDHARTH RAO
siddharth.rao@example.com | Bengaluru, India | linkedin.com/in/demo-candidate

SUMMARY
Backend-leaning full-stack engineer with internship and freelance experience building
production TypeScript and Python services. Comfortable owning a feature from schema to deploy.

EXPERIENCE
Software Engineering Intern, Northwind Traders (2025 - Present)
- Built an internal analytics dashboard in Next.js used daily by a 20-person team.
- Migrated 12 REST endpoints to a typed, validated service layer.
- Cut p95 dashboard load time from 3.1s to 640ms through indexing and query batching.

Freelance Backend Developer, Meridian Logistics (2024 - 2025)
- Shipped a shipment-tracking API in Node.js and Postgres serving 50k requests/day.
- Implemented idempotent webhook processing with a replay queue.

PROJECTS
Recut — Full-stack AI career platform (Next.js, Prisma, Supabase, Groq/Gemini).
Transit Delay Predictor — Gradient-boosted arrival-delay model served via FastAPI.

SKILLS
TypeScript, JavaScript, Python, SQL, React, Next.js, Node.js, FastAPI,
PostgreSQL, Prisma, Docker, GitHub Actions, Redis, Supabase, Vercel, Git

EDUCATION
B.E. Computer Science (2022 - 2026), CGPA 8.6 / 10`;

async function main() {
  console.log("→ Writing demo profile…");
  const existing = await prisma.user.findFirst({ where: { isDemo: true }, select: { id: true } });
  const { id: userId } = await prisma.user.upsert({
    where: { id: existing?.id ?? "" },
    update: PROFILE,
    create: PROFILE,
  });

  console.log("→ Clearing previous demo data…");
  // Order matters: analyses reference resumes.
  await prisma.jobAnalysis.deleteMany({ where: { userId } });
  await prisma.application.deleteMany({ where: { userId } });
  await prisma.vaultItem.deleteMany({ where: { userId } });
  await prisma.tailoredResume.deleteMany({ where: { userId } });
  await prisma.coverLetter.deleteMany({ where: { userId } });
  await prisma.interviewSession.deleteMany({ where: { userId } });
  await prisma.resume.deleteMany({ where: { userId } });

  console.log("→ Seeding resume, Vault, applications and analyses…");
  const resume = await prisma.resume.create({
    data: {
      userId,
      originalName: "Siddharth-Rao-Resume.pdf",
      // No file is uploaded to storage for the demo; the parsed text is what
      // every feature actually reads.
      fileUrl: `${userId}/demo-resume.pdf`,
      parsedText: DEMO_RESUME_TEXT,
      isDefault: true,
    },
  });

  await prisma.vaultItem.createMany({
    data: VAULT_ITEMS.map((item) => ({ ...item, userId })),
  });

  await prisma.application.createMany({
    data: APPLICATIONS.map((app) => ({
      userId,
      jobTitle: app.jobTitle,
      company: app.company,
      status: app.status,
      matchScore: app.matchScore,
      appliedAt: daysAgo(app.daysAgo),
    })),
  });

  for (const a of ANALYSES) {
    await prisma.jobAnalysis.create({
      data: {
        userId,
        resumeId: resume.id,
        jobTitle: a.jobTitle,
        company: a.company,
        jobDescription: `Demo job description for ${a.jobTitle} at ${a.company}.`,
        matchScore: a.matchScore,
        createdAt: daysAgo(a.daysAgo),
        analysisData: {
          jobTitle: a.jobTitle,
          company: a.company,
          matchScore: a.matchScore,
          summary: `Strong overlap on core backend skills; the main gaps are ${a.missing.slice(0, 2).join(" and ")}.`,
          missingSkills: a.missing,
          matchingSkills: a.matching,
          actionableFeedback: [
            { category: "Impact", suggestion: "Lead each bullet with the measurable outcome rather than the task." },
            { category: "Keywords", suggestion: `Mention ${a.missing[0]} explicitly if you have any exposure to it.` },
          ],
        },
      },
    });
  }

  console.log("→ Seeding a tailored draft, a cover letter and an interview session…");
  const job = { userId, jobTitle: TAILORED.jobTitle, company: TAILORED.company, createdAt: daysAgo(6) };
  await prisma.tailoredResume.create({ data: { ...job, tailoredData: TAILORED } });
  await prisma.coverLetter.create({
    data: { ...job, jobDescription: DEMO_JD, content: COVER_LETTER },
  });
  await prisma.interviewSession.create({
    data: {
      ...job,
      jobDescription: DEMO_JD,
      questions: QUESTIONS.map((q) => ({ id: randomUUID(), ...q })),
    },
  });

  console.log("\n  ✔ Demo account ready\n");
}

main()
  .catch((error) => {
    console.error("\n  ✖ Seed failed:", error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
