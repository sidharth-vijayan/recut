import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { buildResumePdf, resumeFileStem } = await import("./resume-document");

/** The raw PDF: text sits in it as `(printed text) Tj`, one per printed line. */
const pdf = (bullet: string, degree = "B.Tech", name = "Asha Rao") =>
  buildResumePdf(
    {
      jobTitle: "", company: "", justification: "", projects: [], skills: [],
      experiences: [{ vaultItemId: "", title: "Intern", originalBullets: [], tailoredBullets: [bullet] }],
      education: [{ title: degree, details: [] }],
    },
    { name, email: "asha@example.com" }
  ).toString("latin1");

describe("buildResumePdf", () => {
  it("never lets one character the font lacks garble its whole line", () => {
    const out = pdf("₹5 lakh, PCI\u2011DSS, 2s → 1s, 10⁶, 2ⁿ, Āditya, Łódź, résumé", "B.Tech\u202fCSE");
    expect(out).toContain("(Rs.5 lakh, PCI-DSS, 2s -> 1s, 10?, 2^n, Aditya, Lódz, résumé) Tj");
    expect(out).toContain("(B.Tech CSE) Tj");
  });

  it("tidies bullet marks pasted from an old resume", () => {
    const out = pdf("➢ Won a hackathon\n\uf0b7\tBuilt an app\n★★★ on HackerRank");
    expect(out).toContain("(Won a hackathon) Tj");
    expect(out).toContain("(\x95 Built an app) Tj"); // \x95 is the font's bullet
    expect(out).toContain("(*** on HackerRank) Tj");
  });

  it("wraps long degrees and names instead of running off the page", () => {
    const degree =
      "B.Tech in Computer Science and Engineering with Artificial Intelligence and Data Science, Example Institute of Technology, Pune, 2023 to 2027";
    const name = "Venkata Satya Sai Subrahmanyam Narasimha Rao Lakshminarayana";
    const out = pdf("x", degree, name);
    expect(out).not.toContain(`(${degree}) Tj`);
    expect(out).toContain("2023 to 2027) Tj");
    expect(out).not.toContain(`(${name.toUpperCase()}) Tj`);
    expect(out).toContain("LAKSHMINARAYANA) Tj");
  });
});

it("names the file after the person, accents and all", () => {
  const job = { jobTitle: "SDE", company: "Acme" } as Parameters<typeof resumeFileStem>[1];
  expect(resumeFileStem({ name: "José García", email: "" }, job)).toBe("Jose-Garcia-SDE-Acme");
});
