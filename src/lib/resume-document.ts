import "server-only";

import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Packer,
  Paragraph,
  TabStopType,
  TextRun,
} from "docx";
import { jsPDF } from "jspdf";

import type { TailoredResumeData } from "@/lib/schemas";
import { isToolList, linkIn } from "@/lib/vault-check";

export interface ResumeContact {
  name: string;
  email: string;
  phone?: string | null;
  location?: string | null;
  linkedinUrl?: string | null;
  githubUrl?: string | null;
  websiteUrl?: string | null;
}

/**
 * One resume layout, rendered to DOCX and PDF from the same model.
 *
 * It follows "Jake's resume", the LaTeX template most student and engineering
 * resumes use: serif, ruled headings, dates on the right, place in italics
 * underneath, one page. Still a single column with no tables or graphics, which
 * is what applicant tracking systems read reliably.
 *
 * Nothing is invented. The previous exporter printed "TechCorp Solutions" and
 * "Jan 2022 - Present" for every role and a placeholder LinkedIn URL for every
 * user — fabricated employment details on a document people send to employers.
 * Fields we do not have are omitted instead.
 */

/** Run `fix` over every piece of text a resume prints. It all comes from these two objects. */
function cleaned(
  data: TailoredResumeData,
  contact: ResumeContact,
  fix: (text: string) => string
): [TailoredResumeData, ResumeContact] {
  return JSON.parse(JSON.stringify([data, contact]), (_key, value) =>
    typeof value === "string" ? fix(value) : value
  );
}

/** Text pasted out of a PDF carries invisible control characters, and one is enough for Word to call the file corrupt. */
const withoutControls = (text: string) =>
  text.replace(/[\f\v]/g, " ").replace(/[^\P{Cc}\n\t]|[\ufffe\uffff]/gu, "");

interface Link {
  text: string;
  url?: string;
}

/** The contact line, skipping anything the user hasn't filled in. */
function contactParts(contact: ResumeContact): Link[] {
  const web = (url?: string | null) => ({
    text: url?.trim().replace(/^https?:\/\/(www\.)?|\/$/g, "") ?? "",
    url: url?.trim(),
  });
  return [
    { text: contact.phone?.trim() ?? "" },
    { text: contact.email.trim(), url: `mailto:${contact.email.trim()}` },
    web(contact.linkedinUrl),
    web(contact.githubUrl),
    web(contact.websiteUrl),
    { text: contact.location?.trim() ?? "" },
  ].filter((part) => part.text);
}

/** One job, project or school. Every field is a piece of the Vault's own text. */
interface Entry {
  title: string;
  /** After the title, in plain type: "Sharjah". */
  beside: string;
  links: Link[];
  dates: string;
  /** In italics under the title: the employer, or the degree. */
  under: string;
  grade: string;
  bullets: string[];
  tools: string;
}

const SCHOOL =
  /universit|college|school|institut|academy|vidya|polytechnic|\b(IIT|NIT|IIIT|MIT|VIT|BITS)\b/i;

/**
 * Split a Vault title, "Role at Company (dates)" or "Degree, School, City
 * (dates)", into the places the layout has for it. A title written any other
 * way is printed whole, in bold.
 */
export function entryFrom(type: "job" | "project" | "school", fullTitle: string, lines: string[]): Entry {
  const [, name, dates = ""] = fullTitle.trim().match(/^([^]*?)\s*(?:\(([^()]*\d{4}[^()]*)\))?$/)!;
  const entry: Entry = {
    title: name || fullTitle, beside: "", links: [], dates, under: "", grade: "", bullets: [], tools: "",
  };

  if (type === "job") {
    const [, role, company] = name.match(/^(.+?) at (.+)$/i) ?? name.match(/^(.+?), (.+)$/) ?? [];
    if (company) Object.assign(entry, { title: role, under: company });
  }
  if (type === "school") {
    const parts = name.split(", ");
    // The last match: "Secondary School Certificate" is a degree, not a school.
    const at = parts.findLastIndex((part) => SCHOOL.test(part));
    if (at > 0) {
      entry.title = parts[at];
      entry.under = parts.slice(0, at).join(", ");
      entry.beside = parts.slice(at + 1).join(", ");
    }
  }

  for (const line of lines) {
    const link = linkIn(line);
    if (link) entry.links.push(link);
    else if (!entry.tools && isToolList(line.trim())) entry.tools = line;
    else if (type === "school" && !entry.grade && line.length <= 25) entry.grade = line;
    else entry.bullets.push(line);
  }
  return entry;
}

interface Section {
  heading: string;
  entries: Entry[];
  skills: TailoredResumeData["skills"];
}

/** What both files print, in order. A section with nothing in it is left out. */
function sectionsOf(data: TailoredResumeData): Section[] {
  const worked = (type: "job" | "project", from: TailoredResumeData["projects"]) =>
    from.map((e) =>
      entryFrom(type, e.title, e.tailoredBullets.length > 0 ? e.tailoredBullets : e.originalBullets)
    );
  return [
    { heading: "Experience", entries: worked("job", data.experiences), skills: [] },
    { heading: "Projects", entries: worked("project", data.projects), skills: [] },
    { heading: "Skills", entries: [], skills: data.skills.filter((g) => g.items.length > 0) },
    // Printed as given, never tailored.
    {
      heading: "Education",
      entries: data.education.map((e) => entryFrom("school", e.title, e.details)),
      skills: [],
    },
  ].filter((s) => s.entries.length + s.skills.length > 0);
}

/** "Technologies: Python, SQL" is set as a bold label and its list. */
const splitLabel = (line: string) => {
  const at = line.indexOf(":") + 1;
  return [line.slice(0, at), line.slice(at)];
};

/** Type sizes in points, before the page is fitted. */
const SIZE = { name: 25, nameSmall: 18, heading: 12, title: 11.5, under: 10.5, body: 10 };

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

const FONT = "Times New Roman";
const TWIPS = 56.7; // per millimetre

export async function buildResumeDocx(
  rawData: TailoredResumeData,
  rawContact: ResumeContact
): Promise<Buffer> {
  const [data, contact] = cleaned(rawData, rawContact, withoutControls);
  // Times New Roman and the PDF's Times take the same room, so what fits there fits here.
  const { scale } = fitted(...cleaned(rawData, rawContact, pdfSafe));
  const margin = Math.round(PAGE.margin * TWIPS);
  const right = [{ type: TabStopType.RIGHT, position: Math.round(CONTENT_WIDTH * TWIPS) }];

  const run = (text: string, size: number, style: { bold?: boolean; italics?: boolean; smallCaps?: boolean; underline?: object } = {}) =>
    new TextRun({ text, size: Math.round(size * scale * 2), font: FONT, ...style });
  const linked = ({ text, url }: Link, size: number, underline?: object) =>
    url
      ? new ExternalHyperlink({ link: url, children: [run(text, size, { underline })] })
      : run(text, size);

  const children: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [run(contact.name, SIZE.name, { smallCaps: true })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: contactParts(contact).flatMap((part, i) => [
        ...(i ? [run("  |  ", SIZE.body)] : []),
        linked(part, SIZE.body),
      ]),
    }),
  ];

  for (const section of sectionsOf(data)) {
    children.push(
      new Paragraph({
        spacing: { before: Math.round(160 * scale), after: Math.round(50 * scale) },
        keepNext: true,
        border: { bottom: { color: "000000", space: 1, style: BorderStyle.SINGLE, size: 6 } },
        children: [run(section.heading.toUpperCase(), SIZE.heading, { bold: true })],
      })
    );

    for (const { category, items } of section.skills) {
      const indent = Math.round(CONTENT_WIDTH * SKILL_COLUMN * TWIPS);
      children.push(
        new Paragraph({
          indent: { left: indent, hanging: indent },
          children: [run(`${category}:`, SIZE.body, { bold: true }), run(`\t${items.join(", ")}`, SIZE.body)],
        })
      );
    }

    section.entries.forEach((entry, i) => {
      children.push(
        new Paragraph({
          tabStops: right,
          keepNext: true,
          spacing: { before: i ? Math.round(80 * scale) : 0 },
          children: [
            run(entry.title, SIZE.title, { bold: true }),
            ...(entry.beside ? [run(`  |  ${entry.beside}`, SIZE.title)] : []),
            ...entry.links.flatMap((link) => [run("  |  ", SIZE.body), linked(link, SIZE.body, {})]),
            ...(entry.dates ? [run(`\t${entry.dates}`, SIZE.title)] : []),
          ],
        })
      );
      if (entry.under || entry.grade) {
        children.push(
          new Paragraph({
            tabStops: right,
            children: [
              run(entry.under, SIZE.under, { italics: true }),
              ...(entry.grade ? [run(`\t${entry.grade}`, SIZE.body, { italics: true })] : []),
            ],
          })
        );
      }
      for (const bullet of entry.bullets) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            indent: { left: Math.round(5 * TWIPS), hanging: Math.round(3.5 * TWIPS) },
            children: [run(bullet, SIZE.body)],
          })
        );
      }
      if (entry.tools) {
        const [label, list] = splitLabel(entry.tools);
        children.push(
          new Paragraph({
            children: [
              run(label, SIZE.body, { bold: true, italics: true }),
              run(list, SIZE.body, { italics: true }),
            ],
          })
        );
      }
    });
  }

  const page = {
    size: { width: Math.round(PAGE.width * TWIPS), height: Math.round(PAGE.height * TWIPS) },
    margin: { top: margin, bottom: margin, left: margin, right: margin },
  };
  return Packer.toBuffer(new Document({ sections: [{ properties: { page }, children }] }));
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const PAGE = { width: 210, height: 297, margin: 12.7 }; // A4, millimetres
const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;
/** Share of the width the bold skill headings get. */
const SKILL_COLUMN = 0.26;

/** Everything except the Windows-1252 characters the built-in PDF font has. */
const OUTSIDE_PDF_FONT =
  /[^\n\x20-\x7e\xa1-\xff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]/gu;

const PDF_SWAPS: Record<string, string> = {
  "\u2010": "-", // hyphen
  "\u2011": "-", // non-breaking hyphen
  "\u2212": "-", // minus
  "₹": "Rs.",
  "→": "->",
  "≥": ">=",
  "≤": "<=",
  "≈": "~",
  "★": "*",
  "ⁿ": "^n",
  // Letters Unicode cannot split into a plain letter and an accent.
  "Ł": "L",
  "ł": "l",
  "Đ": "D",
  "đ": "d",
  "ı": "i",
};

/**
 * One character the PDF font lacks makes jsPDF write that whole line as two-byte
 * text, which prints spread out and copies as garbage. So nothing outside the
 * font may reach it: swap it, or drop a letter's accent, or print a visible "?".
 *
 * ponytail: other scripts and emoji become "?". Embed a Unicode font if someone
 * needs them; the Word file already keeps every character.
 */
function pdfSafe(text: string): string {
  return withoutControls(text)
    .normalize("NFC")
    .replace(/\p{Cf}|\ufe0f/gu, "") // zero-width characters, soft hyphens
    .replace(/[^\S\n]/g, " ") // every kind of space, no-break ones included
    // Bullet marks pasted from an old resume. The PDF draws its own for the first
    // line; later lines of the same box still need one. "★★★" is a rating, not a mark.
    .replace(/^[\p{Co}·•‣⁃∙\u25a0-\u27bf](?!★)\s*/gmu, (_mark, at) => (at ? "• " : ""))
    .replace(OUTSIDE_PDF_FONT, (c) => {
      // Letters only: 10⁶ would otherwise turn into 106.
      const plain = /\p{L}/u.test(c) ? c.normalize("NFKD").replace(OUTSIDE_PDF_FONT, "") : "";
      return PDF_SWAPS[c] ?? (plain || "?");
    });
}

export function buildResumePdf(
  rawData: TailoredResumeData,
  rawContact: ResumeContact
): Buffer {
  const { doc } = fitted(...cleaned(rawData, rawContact, pdfSafe));
  return Buffer.from(doc.output("arraybuffer"));
}

/** One page if slightly smaller type gets it there. Otherwise full size, on as many as it takes. */
function fitted(data: TailoredResumeData, contact: ResumeContact) {
  for (const scale of [1, 0.96, 0.92, 0.88]) {
    const doc = draw(data, contact, scale);
    if (doc.getNumberOfPages() === 1) return { doc, scale };
  }
  return { doc: draw(data, contact, 1), scale: 1 };
}

function draw(data: TailoredResumeData, contact: ResumeContact, scale: number) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const { margin } = PAGE;
  const end = PAGE.width - margin;
  /** Height of a printed line, in millimetres. */
  const high = (size: number) => size * scale * 0.3528 * 1.13;
  const type = (style: "normal" | "bold" | "italic" | "bolditalic", size: number) =>
    doc.setFont("times", style).setFontSize(size * scale);
  let y = margin; // the top of the next line

  /** Start a new page when the next block would overflow the bottom margin. */
  const ensureSpace = (needed: number) => {
    if (y + needed > PAGE.height - margin) {
      doc.addPage();
      y = margin;
    }
  };
  /** Print lines of the current type from `x`, and move below them. */
  const print = (lines: string[], x: number, size: number) => {
    for (const line of lines) {
      ensureSpace(high(size));
      doc.text(line, x, y + high(size) * 0.78);
      y += high(size);
    }
  };
  const wrap = (text: string, width: number): string[] => doc.splitTextToSize(text, width);
  /** Print beside the last line, against the right margin. */
  const printRight = (text: string, size: number) =>
    doc.text(text, end, y - high(size) * 0.22, { align: "right" });

  // Name in small capitals: capitals as typed, the rest as smaller ones.
  const runs = contact.name.match(/\p{Lu}+|\P{Lu}+/gu) ?? [];
  const sizeOf = (part: string) => (/\p{Lu}/u.test(part) ? SIZE.name : SIZE.nameSmall);
  const widthOf = (part: string) => type("normal", sizeOf(part)).getTextWidth(part.toUpperCase());
  const nameWidth = runs.reduce((sum, part) => sum + widthOf(part), 0);
  const shrink = Math.min(1, CONTENT_WIDTH / nameWidth);
  let x = (PAGE.width - nameWidth * shrink) / 2;
  for (const part of runs) {
    const width = widthOf(part) * shrink;
    doc.setFontSize(sizeOf(part) * scale * shrink);
    doc.text(part.toUpperCase(), x, y + high(SIZE.name) * 0.72);
    x += width;
  }
  y += high(SIZE.name);

  // Contact details, centred, on a second line only if they need one.
  type("normal", SIZE.body);
  const GAP = "  |  ";
  const rows: Link[][] = [[]];
  const rowWidth = (row: Link[]) => doc.getTextWidth(row.map((part) => part.text).join(GAP));
  for (const part of contactParts(contact)) {
    const row = rows.at(-1)!;
    if (row.length && rowWidth([...row, part]) > CONTENT_WIDTH) rows.push([part]);
    else row.push(part);
  }
  for (const row of rows) {
    x = (PAGE.width - rowWidth(row)) / 2;
    const base = y + high(SIZE.body) * 0.78;
    row.forEach((part, i) => {
      const text = i ? GAP + part.text : part.text;
      doc.text(text, x, base);
      const width = doc.getTextWidth(text);
      const own = doc.getTextWidth(part.text);
      if (part.url) doc.link(x + width - own, y, own, high(SIZE.body), { url: part.url });
      x += width;
    });
    y += high(SIZE.body);
  }

  const printEntry = (entry: Entry) => {
    type("normal", SIZE.title);
    const datesWidth = entry.dates ? doc.getTextWidth(entry.dates) + 4 : 0;
    type("bold", SIZE.title);
    const title = wrap(entry.title, CONTENT_WIDTH - datesWidth);
    // The title never ends a page alone.
    ensureSpace(title.length * high(SIZE.title) + high(SIZE.under) + high(SIZE.body));
    print(title, margin, SIZE.title);
    x = margin + doc.getTextWidth(title.at(-1)!);
    const dated = y - high(SIZE.title) * 0.22;

    // What sits beside the title drops to a line of its own when there is no room.
    const beside = (text: string, size: number, url?: string) => {
      type("normal", size);
      const width = doc.getTextWidth(GAP + text);
      if (x + width > end - datesWidth) {
        y += high(size);
        x = margin - doc.getTextWidth(GAP);
      }
      const base = y - high(SIZE.title) * 0.22;
      if (x >= margin) doc.text(GAP, x, base);
      x += doc.getTextWidth(GAP);
      doc.text(text, x, base);
      const own = doc.getTextWidth(text);
      if (url) {
        doc.setLineWidth(0.15).line(x, base + 0.6, x + own, base + 0.6);
        doc.link(x, base - high(size) * 0.8, own, high(size), { url });
      }
      x += own;
    };
    if (entry.beside) beside(entry.beside, SIZE.title);
    for (const link of entry.links) beside(link.text, SIZE.body, link.url);
    type("normal", SIZE.title);
    if (entry.dates) doc.text(entry.dates, end, dated, { align: "right" });

    if (entry.under || entry.grade) {
      type("italic", SIZE.body);
      const gradeWidth = entry.grade ? doc.getTextWidth(entry.grade) + 4 : 0;
      type("italic", SIZE.under);
      print(entry.under ? wrap(entry.under, CONTENT_WIDTH - gradeWidth) : [""], margin, SIZE.under);
      type("italic", SIZE.body);
      if (entry.grade) printRight(entry.grade, SIZE.under);
    }

    type("normal", SIZE.body);
    for (const bullet of entry.bullets) {
      const lines = wrap(bullet, CONTENT_WIDTH - 5);
      ensureSpace(lines.length * high(SIZE.body));
      doc.text("•", margin + 1.5, y + high(SIZE.body) * 0.78);
      print(lines, margin + 5, SIZE.body);
    }

    if (entry.tools) {
      const [label, list] = splitLabel(entry.tools);
      type("bolditalic", SIZE.body);
      const labelWidth = doc.getTextWidth(label);
      type("italic", SIZE.body);
      // The first line is shorter by the label, the rest use the full width.
      const [first] = wrap(list.trim(), CONTENT_WIDTH - labelWidth - 1);
      const rest = list.trim().slice(first.length).trim();
      ensureSpace(high(SIZE.body) * 2);
      type("bolditalic", SIZE.body).text(label, margin, y + high(SIZE.body) * 0.78);
      type("italic", SIZE.body);
      print([first], margin + labelWidth + 1, SIZE.body);
      if (rest) print(wrap(rest, CONTENT_WIDTH), margin, SIZE.body);
    }
  };

  for (const section of sectionsOf(data)) {
    // Itself plus the start of what is under it, so it never ends a page alone.
    ensureSpace(20);
    y += 2.8 * scale;
    type("bold", SIZE.heading);
    print([section.heading.toUpperCase()], margin, SIZE.heading);
    y += 0.4;
    doc.setDrawColor(0).setLineWidth(0.25).line(margin, y, end, y);
    y += 1 * scale;

    const column = CONTENT_WIDTH * SKILL_COLUMN;
    for (const { category, items } of section.skills) {
      type("bold", SIZE.body);
      const label = `${category}:`;
      // A long heading leaves no room beside it, so its skills start underneath.
      const isLong = doc.getTextWidth(label) > column - 2;
      const labelLines = wrap(label, CONTENT_WIDTH);
      ensureSpace((labelLines.length + 1) * high(SIZE.body));
      print(labelLines, margin, SIZE.body);
      if (!isLong) y -= high(SIZE.body);
      type("normal", SIZE.body);
      print(wrap(items.join(", "), CONTENT_WIDTH - column), margin + column, SIZE.body);
    }

    section.entries.forEach((entry, i) => {
      if (i) y += 1.4 * scale;
      printEntry(entry);
    });
  }
  return doc;
}

/** Filename stem like "Priya-Sharma-Backend-Engineer-Razorpay". */
export function resumeFileStem(
  contact: ResumeContact,
  data: TailoredResumeData
): string {
  return [contact.name, data.jobTitle, data.company]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join("-")
    .normalize("NFD")
    .replace(/\p{M}/gu, "") // José becomes Jose, not Jos-
    .replace(/[^a-zA-Z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "resume";
}
