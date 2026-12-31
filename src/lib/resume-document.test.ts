import JSZip from "jszip";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { buildResumeDocx, buildResumePdf, entryFrom, resumeFileStem } = await import("./resume-document");

const resume = (bullet: string, degree = "B.Tech", skills: { category: string; items: string[] }[] = []) => ({
  jobTitle: "", company: "", justification: "", projects: [], skills,
  experiences: [{ vaultItemId: "", title: "Intern", originalBullets: [], tailoredBullets: [bullet] }],
  education: [{ title: degree, details: [] }], publications: [], leadership: [],
});

/** What a job portal reads out of a PDF: every printed line, split where the style changes. */
async function read(file: Buffer) {
  const doc = await getDocument({ data: new Uint8Array(file), verbosity: 0 }).promise;
  const lines: { parts: string[]; x: number }[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    let last = NaN;
    for (const item of items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const [, , , , x, y] = item.transform;
      if (y !== last) lines.push({ parts: [], x });
      lines.at(-1)!.parts.push(item.str.trim());
      last = y;
    }
  }
  return { pages: doc.numPages, lines, parts: lines.flatMap((line) => line.parts) };
}
const pdf = (bullet: string, degree = "B.Tech", name = "Asha Rao") =>
  read(buildResumePdf(resume(bullet, degree), { name, email: "asha@example.com" }));

describe("buildResumePdf", () => {
  it("never lets one character the font lacks go missing", async () => {
    const { parts } = await pdf("₹5 lakh, PCI\u2011DSS, 2s → 1s, 10⁶, 2ⁿ, Āditya, Łódź, résumé", "B.Tech\u202fCSE");
    expect(parts).toContain("• Rs.5 lakh, PCI-DSS, 2s -> 1s, 10?, 2^n, Aditya, Lódz, résumé");
    expect(parts).toContain("B.Tech CSE");
  });

  it("tidies bullet marks pasted from an old resume", async () => {
    const { parts } = await pdf("➢ Won a hackathon\n\uf0b7\tBuilt an app\n★★★ on HackerRank");
    expect(parts).toEqual(expect.arrayContaining(["• Won a hackathon", "• Built an app", "*** on HackerRank"]));
  });

  it("wraps long degrees and names instead of running off the page", async () => {
    const degree =
      "B.Tech in Computer Science and Engineering with Artificial Intelligence and Data Science, Example Institute of Technology, Pune, 2023 to 2027";
    const name = "Venkata Satya Sai Subrahmanyam Narasimha Rao Lakshminarayana";
    const { parts, lines } = await pdf("x", degree, name);
    expect(parts).toEqual(expect.arrayContaining(["Example Institute of Technology", "Pune, 2023 to 2027"]));
    // Shrunk to one line that starts inside the left margin (36 pt).
    expect(lines[0].parts).toEqual([name]);
    expect(lines[0].x).toBeGreaterThanOrEqual(35.9);
  });

  it("wraps skills after their heading, and bolds one result in a line", async () => {
    const category = "Programming languages, frameworks, databases, testing tools and cloud services used in production";
    const file = buildResumePdf(resume("Cut calls by 37% (3.17 to 2.0), at 95% CI", "B.Tech", [{ category, items: ["Python", "Docker"] }]), {
      name: "Asha Rao",
      email: "asha@example.com",
    });
    const { parts } = await read(file);
    expect(parts).toEqual(expect.arrayContaining([category, "Python, Docker", "37%", "(3.17 to 2.0), at 95% CI"]));
  });
});

it("shrinks a full resume to one page, and spreads a longer one over two", async () => {
  const pages = async (lines: number) => {
    const data = resume("x");
    data.experiences[0].tailoredBullets = Array.from({ length: lines }, (_, i) => `Shipped feature ${i}`);
    return (await read(buildResumePdf(data, { name: "Asha Rao", email: "a@example.com" }))).pages;
  };
  expect(await Promise.all([pages(10), pages(60), pages(90)])).toEqual([1, 1, 2]);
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

it("prints papers and roles under headings of their own, and drops tools that do not fit", async () => {
  const file = buildResumePdf(
    {
      ...resume("x"),
      projects: [{ vaultItemId: "", title: "App", originalBullets: [], tailoredBullets: [`Tools: ${Array.from({ length: 20 }, (_, i) => `Framework${i}`).join(", ")}`] }],
      publications: [{ title: "A Paper", details: ["First Author", "ICML 2026", "DOI: https://doi.org/10.1/x"] }],
      leadership: [{ title: "LeetCode", details: ["150+ solved", "https://leetcode.com/u/asha/"] }],
    },
    { name: "Asha Rao", email: "a@example.com" }
  );
  const { parts } = await read(file);
  for (const text of ["A Paper", ", First Author", ", ICML 2026", ", DOI: 10.1/x", "150+ solved", "leetcode.com/u/asha"]) expect(parts).toContain(text);
  expect(parts.some((part) => /^Framework0, .*Framework\d$/.test(part))).toBe(true);
  expect(parts.join()).not.toContain("Framework19");
});

it("builds a Word file without the control characters that make Word refuse it", async () => {
  const file = await buildResumeDocx(resume("environ\u0002ment\fsetup"), { name: "Asha Rao", email: "a@example.com" });
  const zip = await JSZip.loadAsync(file);
  expect(await zip.file("word/document.xml")!.async("string")).toContain(">environment setup<");
  // One family with its own bold and italic, not three fonts of one style each.
  const fonts = await zip.file("word/fontTable.xml")!.async("string");
  expect(fonts.match(/w:embed\w+/g)).toEqual(["w:embedRegular", "w:embedBold", "w:embedItalic"]);
  expect(Object.keys(zip.files).filter((path) => path.endsWith(".odttf"))).toHaveLength(3);
});

it("names the file after the person, accents and all", () => {
  const job = { jobTitle: "SDE", company: "Acme" } as Parameters<typeof resumeFileStem>[1];
  expect(resumeFileStem({ name: "José García", email: "" }, job)).toBe("Jose-Garcia-SDE-Acme");
});
