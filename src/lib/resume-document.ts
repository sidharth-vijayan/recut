import "server-only";

import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { jsPDF } from "jspdf";

import type { TailoredResumeData } from "@/lib/schemas";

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
 * One ATS-safe resume layout, rendered to DOCX and PDF from the same model.
 *
 * Deliberately plain: single column, no tables, no graphics, standard section
 * headings. Applicant tracking systems parse this reliably; multi-column and
 * table-based layouts are where resumes get shredded.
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

/** The contact line, skipping anything the user hasn't filled in. */
function contactLine(contact: ResumeContact): string {
  return [
    contact.email,
    contact.phone,
    contact.location,
    contact.linkedinUrl,
    contact.githubUrl,
    contact.websiteUrl,
  ]
    .map((v) => v?.trim())
    .filter((v): v is string => !!v)
    .join("  |  ");
}

interface Section {
  heading: string;
  entries: { title: string; bullets: string[] }[];
}

/**
 * Rendered first, above Skills — the usual order for students and recent
 * graduates, who are the people most likely to be using this. Details are
 * printed as given, never tailored.
 */
function educationSection(data: TailoredResumeData): Section | null {
  if (data.education.length === 0) return null;
  return {
    heading: "Education",
    entries: data.education.map((e) => ({ title: e.title, bullets: e.details })),
  };
}

/** Shared content model both renderers walk, after Education and Skills. */
function buildModel(data: TailoredResumeData) {
  const sections: Section[] = [];

  if (data.experiences.length > 0) {
    sections.push({
      heading: "Experience",
      entries: data.experiences.map((e) => ({
        title: e.title,
        bullets: e.tailoredBullets.length > 0 ? e.tailoredBullets : e.originalBullets,
      })),
    });
  }

  if (data.projects.length > 0) {
    sections.push({
      heading: "Projects",
      entries: data.projects.map((p) => ({
        title: p.title,
        bullets: p.tailoredBullets.length > 0 ? p.tailoredBullets : p.originalBullets,
      })),
    });
  }

  return sections;
}

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

const FONT = "Calibri";

export async function buildResumeDocx(
  rawData: TailoredResumeData,
  rawContact: ResumeContact
): Promise<Buffer> {
  const [data, contact] = cleaned(rawData, rawContact, withoutControls);
  const children: Paragraph[] = [];

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({ text: contact.name.toUpperCase(), bold: true, size: 32, font: FONT }),
      ],
    })
  );

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [new TextRun({ text: contactLine(contact), size: 18, font: FONT })],
    })
  );

  const sectionHeading = (title: string) =>
    new Paragraph({
      spacing: { before: 240, after: 100 },
      border: {
        bottom: { color: "999999", space: 2, style: BorderStyle.SINGLE, size: 6 },
      },
      children: [
        new TextRun({ text: title.toUpperCase(), bold: true, size: 22, font: FONT }),
      ],
    });

  const renderSection = (section: Section) => {
    children.push(sectionHeading(section.heading));
    for (const entry of section.entries) {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 40 },
          children: [new TextRun({ text: entry.title, bold: true, size: 20, font: FONT })],
        })
      );
      for (const bullet of entry.bullets) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 40 },
            children: [new TextRun({ text: bullet, size: 20, font: FONT })],
          })
        );
      }
    }
  };

  const education = educationSection(data);
  if (education) renderSection(education);

  if (data.skills.length > 0) {
    children.push(sectionHeading("Skills"));
    for (const group of data.skills) {
      if (group.items.length === 0) continue;
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [
            new TextRun({ text: `${group.category}: `, bold: true, size: 20, font: FONT }),
            new TextRun({ text: group.items.join(", "), size: 20, font: FONT }),
          ],
        })
      );
    }
  }

  for (const section of buildModel(data)) renderSection(section);

  const doc = new Document({ sections: [{ properties: {}, children }] });
  return Packer.toBuffer(doc);
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const PAGE = { width: 210, height: 297, margin: 16 }; // A4, millimetres
const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;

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
  const [data, contact] = cleaned(rawData, rawContact, pdfSafe);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  let y = PAGE.margin;

  /** Start a new page when the next block would overflow the bottom margin. */
  const ensureSpace = (needed: number) => {
    if (y + needed > PAGE.height - PAGE.margin) {
      doc.addPage();
      y = PAGE.margin;
    }
  };

  // Header
  doc.setFont("helvetica", "bold").setFontSize(18);
  const nameLines = doc.splitTextToSize(contact.name.toUpperCase(), CONTENT_WIDTH);
  doc.text(nameLines, PAGE.width / 2, y, { align: "center" });
  y += 6 + (nameLines.length - 1) * 7.3;

  doc.setFont("helvetica", "normal").setFontSize(9);
  const contactLines = doc.splitTextToSize(contactLine(contact), CONTENT_WIDTH);
  doc.text(contactLines, PAGE.width / 2, y, { align: "center" });
  y += contactLines.length * 4 + 3;

  const heading = (title: string) => {
    ensureSpace(19); // itself plus the title under it, so it never ends a page alone
    y += 3;
    doc.setFont("helvetica", "bold").setFontSize(11);
    doc.text(title.toUpperCase(), PAGE.margin, y);
    y += 1.5;
    doc.setDrawColor(150).setLineWidth(0.3);
    doc.line(PAGE.margin, y, PAGE.width - PAGE.margin, y);
    y += 4.5;
  };

  const renderSection = (section: Section) => {
    heading(section.heading);

    for (const entry of section.entries) {
      doc.setFont("helvetica", "bold").setFontSize(10);
      const titleLines = doc.splitTextToSize(entry.title, CONTENT_WIDTH);
      ensureSpace(titleLines.length * 4.5 + 5.5);
      doc.text(titleLines, PAGE.margin, y);
      y += titleLines.length * 4.5;

      doc.setFont("helvetica", "normal").setFontSize(9.5);
      for (const bullet of entry.bullets) {
        const lines = doc.splitTextToSize(bullet, CONTENT_WIDTH - 5);
        ensureSpace(lines.length * 4.3 + 1);
        doc.text("•", PAGE.margin + 1, y);
        doc.text(lines, PAGE.margin + 5, y);
        y += lines.length * 4.3 + 1;
      }
      y += 2;
    }
  };

  const education = educationSection(data);
  if (education) renderSection(education);

  if (data.skills.length > 0) {
    heading("Skills");
    doc.setFontSize(9.5);
    for (const group of data.skills) {
      if (group.items.length === 0) continue;

      const label = `${group.category}: `;
      doc.setFont("helvetica", "bold");
      const labelWidth = doc.getTextWidth(label);
      // A long label leaves no room beside it, so its items start underneath.
      const beside = labelWidth < CONTENT_WIDTH / 2;
      const labelLines = beside ? [label] : doc.splitTextToSize(label, CONTENT_WIDTH);
      const indent = beside ? labelWidth : 0;
      const drop = beside ? 0 : labelLines.length * 4.5;

      // Wrap the item list against the space left after the bold label, then
      // indent continuation lines to align under the first item.
      doc.setFont("helvetica", "normal");
      const lines = doc.splitTextToSize(group.items.join(", "), CONTENT_WIDTH - indent);

      ensureSpace(drop + lines.length * 4.5 + 2);
      doc.setFont("helvetica", "bold");
      doc.text(labelLines, PAGE.margin, y);
      y += drop;
      doc.setFont("helvetica", "normal");
      doc.text(lines, PAGE.margin + indent, y);
      y += lines.length * 4.5 + 1;
    }
  }

  for (const section of buildModel(data)) renderSection(section);

  return Buffer.from(doc.output("arraybuffer"));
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
