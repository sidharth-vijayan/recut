import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { buildResumeDocx, buildResumePdf, entryFrom, resumeFileStem } = await import("./resume-document");

const resume = (bullet: string, degree = "B.Tech", skills: { category: string; items: string[] }[] = []) => ({
  jobTitle: "", company: "", justification: "", projects: [], skills,
  experiences: [{ vaultItemId: "", title: "Intern", originalBullets: [], tailoredBullets: [bullet] }],
  education: [{ title: degree, details: [] }], publications: [], leadership: [],
});

/** The raw PDF: text sits in it as `(printed text) Tj`, one per printed line. */
const pdf = (bullet: string, degree = "B.Tech", name = "Asha Rao") =>
  buildResumePdf(resume(bullet, degree), { name, email: "asha@example.com" }).toString("latin1");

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
    expect(out).toMatch(/Science\) Tj/);
    // Shrunk to one line that starts inside the left margin (36 pt).
    const [, x] = out.match(new RegExp(`([\\d.]+) [\\d.]+ Td\\n\\(${name}\\) Tj`))!;
    expect(Number(x)).toBeGreaterThanOrEqual(35.9);
  });

  it("wraps skills after their heading, and bolds one result in a line", () => {
    const category = "Programming languages, frameworks, databases, testing tools and cloud services used in production";
    const out = buildResumePdf(resume("Cut calls by 37% (3.17 to 2.0), at 95% CI", "B.Tech", [{ category, items: ["Python", "Docker"] }]), {
      name: "Asha Rao",
      email: "asha@example.com",
    }).toString("latin1");
    expect(out).toContain(`(${category}) Tj`);
    expect(out).toContain("(: Python, Docker) Tj");
    expect(out).toContain("(37%) Tj");
    expect(out).toContain("( \\(3.17 to 2.0\\), at 95% CI) Tj");
  });
});

it("shrinks a full resume to one page, and spreads a longer one over two", () => {
  const pages = (lines: number) => {
    const data = resume("x");
    data.experiences[0].tailoredBullets = Array.from({ length: lines }, (_, i) => `Shipped feature ${i}`);
    return buildResumePdf(data, { name: "Asha Rao", email: "a@example.com" }).toString("latin1").match(/\/Type \/Page\b/g)!.length;
  };
  expect([pages(10), pages(60), pages(90)]).toEqual([1, 1, 2]);
});

describe("entryFrom", () => {
  const place = (type: Parameters<typeof entryFrom>[0], fullTitle: string) => {
    const { title, under, place, dates } = entryFrom(type, fullTitle, []);
    return [title, under, place, dates];
  };

  it("puts each part of a Vault title in its place", () => {
    expect(place("job", "Intern at Acme Pvt. Ltd., Pune, India (July 2026 - Present)")).toEqual(["Intern", "Acme Pvt. Ltd.", "Pune, India", "July 2026 – Present"]);
    expect(place("job", "Intern, Acme, Inc., Pune")).toEqual(["Intern", "Acme, Inc.", "Pune", ""]);
    expect(place("project", "Lost at Sea (beta)")).toEqual(["Lost at Sea (beta)", "", "", ""]);
    expect(place("role", "Head at AI Club, MIT-WPU (2024 - 2026)")).toEqual(["AI Club, MIT-WPU", "Head", "", "2024 – 2026"]);
    expect(place("school", "B.Tech, CSE (AI & DS), MIT World Peace University (2023 - 2027)")).toEqual(["MIT World Peace University", "B.Tech, CSE (AI & DS)", "", "2023 – 2027"]);
    expect(place("school", "Secondary School Certificate, Leaders Private School, Ajman")).toEqual(["Leaders Private School", "Secondary School Certificate", "Ajman", ""]);
    expect(place("school", "B.Tech in Computer Science")).toEqual(["B.Tech in Computer Science", "", "", ""]);
  });

  it("takes links and tools out of a project's lines", () => {
    expect(entryFrom("project", "App", ["Built it", "GitHub: https://github.com/a/b", "https://a.dev/", "Technologies: Python, SQL, React"])).toMatchObject({
      lines: ["Built it"],
      links: [{ text: "GitHub", url: "https://github.com/a/b" }, { text: "a.dev", url: "https://a.dev/" }],
      tools: ["Python", "SQL", "React"],
    });
  });
});

it("prints papers and roles under headings of their own, and drops tools that do not fit", () => {
  const out = buildResumePdf(
    {
      ...resume("x"),
      projects: [{ vaultItemId: "", title: "App", originalBullets: [], tailoredBullets: [`Tools: ${Array.from({ length: 20 }, (_, i) => `Framework${i}`).join(", ")}`] }],
      publications: [{ title: "A Paper", details: ["First Author", "ICML 2026", "DOI: https://doi.org/10.1/x"] }],
      leadership: [{ title: "LeetCode", details: ["150+ solved", "https://leetcode.com/u/asha/"] }],
    },
    { name: "Asha Rao", email: "a@example.com" }
  ).toString("latin1");
  for (const text of ["A Paper", ", First Author", ", ICML 2026", "10.1/x", "150+ solved", "leetcode.com/u/asha"]) expect(out).toContain(`(${text}) Tj`);
  expect(out).toMatch(/\(Framework0, .*Framework\d\) Tj/);
  expect(out).not.toContain("Framework19");
});

it("builds a Word file without the control characters that make Word refuse it", async () => {
  const file = await buildResumeDocx(resume("environ\u0002ment\fsetup"), { name: "Asha Rao", email: "a@example.com" });
  const xml = await (await JSZip.loadAsync(file)).file("word/document.xml")!.async("string");
  expect(xml).toContain(">environment setup<");
});

it("names the file after the person, accents and all", () => {
  const job = { jobTitle: "SDE", company: "Acme" } as Parameters<typeof resumeFileStem>[1];
  expect(resumeFileStem({ name: "José García", email: "" }, job)).toBe("Jose-Garcia-SDE-Acme");
});
