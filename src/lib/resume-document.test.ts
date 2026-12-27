import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { buildResumeDocx, buildResumePdf, entryFrom, resumeFileStem } = await import("./resume-document");

const resume = (bullet: string, degree = "B.Tech", skills: { category: string; items: string[] }[] = []) => ({
  jobTitle: "", company: "", justification: "", projects: [], skills,
  experiences: [{ vaultItemId: "", title: "Intern", originalBullets: [], tailoredBullets: [bullet] }],
  education: [{ title: degree, details: [] }],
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
    expect(out).toContain("2023 to 2027) Tj");
    // Shrunk to one line: it starts inside the left margin (36 pt) and is all there.
    const drawn = [...out.matchAll(/([\d.]+) [\d.]+ Td\n\(([A-Z ]+)\) Tj/g)];
    const parts = drawn.slice(0, name.split(" ").length * 2);
    expect(Number(parts[0][1])).toBeGreaterThanOrEqual(35.9);
    expect(parts.map((p) => p[2]).join("")).toBe(name.toUpperCase());
  });

  it("starts the skills under a heading too long to sit beside them", () => {
    const category = "Programming languages, frameworks, databases, testing tools and cloud services used in production";
    const out = buildResumePdf(resume("x", "B.Tech", [{ category, items: ["Python", "Docker"] }]), {
      name: "Asha Rao",
      email: "asha@example.com",
    }).toString("latin1");
    expect(out).toContain("(Python, Docker) Tj");
  });
});

it("shrinks a full resume to one page, and spreads a longer one over two", () => {
  const pages = (lines: number) => {
    const data = resume("x");
    data.experiences[0].tailoredBullets = Array.from({ length: lines }, (_, i) => `Shipped feature ${i}`);
    return buildResumePdf(data, { name: "Asha Rao", email: "a@example.com" }).toString("latin1").match(/\/Type \/Page\b/g)!.length;
  };
  expect([pages(10), pages(62), pages(90)]).toEqual([1, 1, 2]);
});

describe("entryFrom", () => {
  const place = (type: "job" | "project" | "school", title: string) => {
    const { title: main, beside, under, dates } = entryFrom(type, title, []);
    return [main, beside, under, dates];
  };

  it("puts each part of a Vault title in its place", () => {
    expect(place("job", "Lead at Synapse AI Club, MIT WPU (Aug 2024 - Present)")).toEqual(["Lead", "", "Synapse AI Club, MIT WPU", "Aug 2024 - Present"]);
    expect(place("job", "Intern, Acme")).toEqual(["Intern", "", "Acme", ""]);
    expect(place("project", "Lost at Sea (beta)")).toEqual(["Lost at Sea (beta)", "", "", ""]);
    expect(place("school", "B.Tech, CSE (AI & DS), MIT World Peace University (2023 - 2027)")).toEqual(["MIT World Peace University", "", "B.Tech, CSE (AI & DS)", "2023 - 2027"]);
    expect(place("school", "Secondary School Certificate, Leaders Private School, Ajman")).toEqual(["Leaders Private School", "Ajman", "Secondary School Certificate", ""]);
    expect(place("school", "B.Tech in Computer Science")).toEqual(["B.Tech in Computer Science", "", "", ""]);
  });

  it("takes links, tools and a grade out of the bullets", () => {
    const lines = ["Built it", "GitHub: https://github.com/a/b", "Technologies: Python, SQL, React"];
    expect(entryFrom("project", "App", lines)).toMatchObject({
      bullets: ["Built it"],
      links: [{ text: "GitHub", url: "https://github.com/a/b" }],
      tools: "Technologies: Python, SQL, React",
    });
    expect(entryFrom("school", "X", ["CGPA: 8.18"])).toMatchObject({ grade: "CGPA: 8.18", bullets: [] });
  });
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
