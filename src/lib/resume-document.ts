import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  LineRuleType,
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
 * underneath, one page. Sections come in the owner's own order. Still a single column with no tables or graphics, which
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

const bareUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?|\/$/g, "");

/** The contact lines, skipping anything the user hasn't filled in. */
function contactRows(contact: ResumeContact): Link[][] {
  const web = (url?: string | null) => ({ text: bareUrl(url?.trim() ?? ""), url: url?.trim() });
  return [
    [
      { text: contact.phone?.trim() ?? "" },
      { text: contact.email.trim(), url: `mailto:${contact.email.trim()}` },
      web(contact.websiteUrl),
      { text: contact.location?.trim() ?? "" },
    ],
    [web(contact.linkedinUrl), web(contact.githubUrl)],
  ]
    .map((row) => row.filter((part) => part.text))
    .filter((row) => row.length > 0);
}

/** One job, project, school or role. Every field is a piece of the Vault's own text. */
interface Entry {
  title: string;
  /** The employer, the degree, or the role in a club. */
  under: string;
  place: string;
  dates: string;
  links: Link[];
  tools: string[];
  lines: string[];
}

const SCHOOL =
  /universit|college|school|institut|academy|vidya|polytechnic|\b(IIT|NIT|IIIT|MIT|VIT|BITS)\b/i;

type EntryType = "job" | "project" | "school" | "role" | "paper";

/**
 * Split a Vault title, "Role at Company, City (dates)" or "Degree, School, City
 * (dates)", into the places the layout has for it. A title written any other
 * way is printed whole, in bold.
 */
export function entryFrom(type: EntryType, fullTitle: string, lines: string[]): Entry {
  const [, name, dates = ""] = fullTitle.trim().match(/^([^]*?)\s*(?:\(([^()]*\d{4}[^()]*)\))?$/)!;
  const entry: Entry = {
    title: name || fullTitle, under: "", place: "", dates: dates.replace(/\s+-\s+/g, " – "), links: [], tools: [], lines: [],
  };

  const [, role, org] = name.match(/^(.+?) at (.+)$/i) ?? [];
  if (type === "role" && org) Object.assign(entry, { title: org, under: role });
  if (type === "job") {
    const [, title, where] = role ? ["", role, org] : name.match(/^(.+?), (.+)$/) ?? [];
    // "Acme, Inc., Pune": the first comma belongs to the company.
    const [, company, place = ""] = where?.match(/^(.+?(?:, (?:inc|llc|ltd|pvt)\b[^,]*)*)(?:, (.+))?$/i) ?? [];
    if (company) Object.assign(entry, { title, under: company, place });
  }
  if (type === "school") {
    const parts = name.split(", ");
    // The last match: "Secondary School Certificate" is a degree, not a school.
    const at = parts.findLastIndex((part) => SCHOOL.test(part));
    if (at > 0) {
      entry.title = parts[at];
      entry.under = parts.slice(0, at).join(", ");
      entry.place = parts.slice(at + 1).join(", ");
    }
  }

  for (const line of lines) {
    const link = linkIn(line);
    if (link) entry.links.push({ ...link, text: link.text || bareUrl(link.url) });
    else if (type === "project" && entry.tools.length === 0 && isToolList(line.trim())) {
      entry.tools = line.slice(line.indexOf(":") + 1).split(",").map((tool) => tool.trim());
    } else entry.lines.push(line);
  }
  return entry;
}

interface Run {
  text: string;
  bold?: boolean;
  italics?: boolean;
  url?: string;
}

/** One printed line, or paragraph: what both files are made of. */
interface Row {
  left: Run[];
  right?: Run[];
  size: number;
  bullet?: boolean;
  /** Space above it, in millimetres. */
  above?: number;
}

/** Type sizes in points, before the page is fitted. */
const SIZE = { name: 24.5, heading: 12.5, title: 10.9, body: 10 };

const bold = (text: string): Run => ({ text, bold: true });
const italic = (text: string): Run => ({ text, italics: true });
const linkRuns = (links: Link[]) => links.flatMap((link, i) => (i ? [{ text: " | " }, link] : [link]));

/** The first percentage, multiple or "4,000+" in a line: what a reader should see first. */
const KEY_RESULT = /\d[\d.,]*(?:%|x\b|\+)?(?: to \d[\d.,]*)?(?:%|x\b|\+)(?! CI)/;

function bulletRuns(text: string): Run[] {
  const label = text.match(/^(?:relevant )?coursework:/i)?.[0];
  if (label || isToolList(text.trim())) {
    const at = label?.length ?? text.indexOf(":") + 1;
    return [bold(text.slice(0, at)), { text: text.slice(at) }];
  }
  const found = text.match(KEY_RESULT);
  if (!found) return [{ text }];
  const at = found.index! + found[0].length;
  return [{ text: text.slice(0, found.index) }, bold(found[0]), { text: text.slice(at) }];
}

/** The lines of one entry. `isFirst` has the section heading right above it. */
function rowsOf(type: EntryType, entry: Entry, isFirst: boolean): Row[] {
  const { title, under, place, dates, links, tools } = entry;
  const above = isFirst ? 0 : 1.4;
  let { lines } = entry;
  const bullets = () => lines.map((line): Row => ({ left: bulletRuns(line), size: SIZE.body, bullet: true }));
  const right = [...linkRuns(links), ...(links.length && dates ? [{ text: " | " }] : []), ...(dates ? [{ text: dates }] : [])];

  if (type === "paper") {
    // "Title, First Author, IEEE ICCUBEA 2026, DOI: 10.1109/..."
    const left = [bold(title), ...lines.map((text, i) => ({ text: `, ${text}`, italics: i > 0 && i === lines.length - 1 }))];
    for (const { text, url = "" } of links) {
      left.push({ text: `, ${text === bareUrl(url) ? "" : `${text}: `}` }, { text: bareUrl(url).replace(/^doi\.org\//, ""), url });
    }
    return [{ left, size: SIZE.body, above }];
  }
  if (type === "project") {
    // One line: tools that do not fit are left off, last first. The skills list has them.
    const kept = [...tools];
    const left = () => [bold(title), ...(kept.length ? [{ text: " | " }, italic(kept.join(", "))] : [])];
    while (kept.length > 0 && widthOf(left()) + widthOf(right) + 4 > BODY_WIDTH) kept.pop();
    return [{ left: left(), right, size: SIZE.body, above }, ...bullets()];
  }

  // A grade sits beside the degree it belongs to.
  if (type === "school") {
    const grade = lines.find((line) => line.length <= 25);
    lines = lines.filter((line) => line !== grade);
    const degree = [under, grade].filter(Boolean).join(", ");
    if (lines.length === 0) {
      const left = [bold(title), ...(place ? [{ text: `, ${place}` }] : []), ...(degree ? [{ text: " | " }, italic(degree)] : [])];
      if (widthOf(left) + widthOf(right) + 4 <= BODY_WIDTH) return [{ left, right, size: SIZE.body, above }];
    }
    return [...twoLines(title, degree, place, right, above), ...bullets()];
  }
  if (type === "job") {
    // The other way round: dates first, place underneath.
    const second: Row[] = under
      ? [{ left: [italic(under)], right: place ? [italic(place)] : [], size: SIZE.body }]
      : [];
    return [{ left: [bold(title)], right, size: SIZE.title, above }, ...second, ...bullets()];
  }
  // A club or an award. With no role and one thing to say, it says it on the same line.
  const said = under || (lines.length === 1 ? lines[0] : "");
  if (!under && said) lines = [];
  return [{ left: [bold(title), ...(said ? [{ text: " | " }, italic(said)] : [])], right, size: SIZE.body, above }, ...bullets()];
}

function twoLines(title: string, degree: string, place: string, right: Run[], above: number): Row[] {
  if (!place && !degree) return [{ left: [bold(title)], right, size: SIZE.title, above }];
  return [
    { left: [bold(title)], right: place ? [{ text: place }] : right, size: SIZE.title, above },
    { left: [italic(degree)], right: place ? right.map((run) => ({ ...run, italics: true })) : [], size: SIZE.body },
  ];
}

/** What both files print, in order. A section with nothing in it is left out. */
function sectionsOf(data: TailoredResumeData): { heading: string; rows: Row[] }[] {
  const section = (heading: string, type: EntryType, from: { title: string; lines: string[] }[]) => ({
    heading,
    rows: from.flatMap(({ title, lines }, i) => rowsOf(type, entryFrom(type, title, lines), i === 0)),
  });
  const worked = (from: TailoredResumeData["projects"]) =>
    from.map((e) => ({ title: e.title, lines: e.tailoredBullets.length > 0 ? e.tailoredBullets : e.originalBullets }));
  // Printed as the Vault has it, never tailored.
  const asIs = (from: TailoredResumeData["education"]) => from.map((e) => ({ title: e.title, lines: e.details }));
  const isAward = data.leadership.some((e) => !/ at /i.test(e.title));

  return [
    section("Education", "school", asIs(data.education)),
    section("Experience", "job", worked(data.experiences)),
    section("Projects", "project", worked(data.projects)),
    {
      heading: "Technical Skills",
      rows: data.skills
        .filter((group) => group.items.length > 0)
        .map(({ category, items }) => ({ left: [bold(category), { text: `: ${items.join(", ")}` }], size: SIZE.body })),
    },
    section(data.publications.length > 1 ? "Publications" : "Publication", "paper", asIs(data.publications)),
    section(isAward ? "Leadership and Achievements" : "Leadership", "role", asIs(data.leadership)),
  ].filter((s) => s.rows.length > 0);
}

// ---------------------------------------------------------------------------
// The page, in millimetres. A4, with the text set in a little from the rules.
// ---------------------------------------------------------------------------

const PAGE = { width: 210, height: 297, margin: 12.7 };
const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;
const INSET = { left: 3.5, right: 1.5, bullet: 8.5, text: 11.5 };
const BODY_WIDTH = CONTENT_WIDTH - INSET.left - INSET.right;

/** Computer Modern, the LaTeX font, from the CM Unicode release. Licence: fonts/OFL.txt. */
const FONT = "CMU Serif";
// Spelled out in full so that the build sees the files and ships them.
const FONT_FILES = {
  normal: readFileSync(join(process.cwd(), "src/lib/fonts/cmu-serif-regular.ttf")),
  bold: readFileSync(join(process.cwd(), "src/lib/fonts/cmu-serif-bold.ttf")),
  italic: readFileSync(join(process.cwd(), "src/lib/fonts/cmu-serif-italic.ttf")),
};

function newPdf() {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  for (const [style, file] of Object.entries(FONT_FILES)) {
    doc.addFileToVFS(`${style}.ttf`, file.toString("latin1"));
    doc.addFont(`${style}.ttf`, FONT, style);
  }
  return doc;
}

/** How wide a run prints, leaving `doc` set to its type. */
const measure = (doc: jsPDF, run: Run, size: number) =>
  doc.setFont(FONT, styleOf(run)).setFontSize(size).getTextWidth(run.text);
const ruler = newPdf();
const widthOf = (runs: Run[]) =>
  runs.reduce((sum, run) => sum + measure(ruler, { ...run, text: pdfSafe(run.text) }, SIZE.body), 0);
/** Line height, as a multiple of the type size. */
const LEADING = 1.16;
const styleOf = (run: Run) => (run.bold ? "bold" : run.italics ? "italic" : "normal");

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

/**
 * The docx library embeds one file per font name, and Word would then fake the
 * bold and italic. So hand it three files, and name them as one family here.
 */
const fontTable = (keys: readonly { fontKey: string }[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:font w:name="${FONT}"><w:altName w:val="Times New Roman"/><w:family w:val="roman"/><w:pitch w:val="variable"/>${[
    "Regular",
    "Bold",
    "Italic",
  ]
    .map((style, i) => `<w:embed${style} r:id="rId${i + 1}" w:fontKey="{${keys[i].fontKey}}"/>`)
    .join("")}</w:font></w:fonts>`;

/** Keeps the font in the file when someone edits and saves it. The library has no option for this. */
const SETTINGS =
  '<?xml version="1.0" encoding="UTF-8"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:embedTrueTypeFonts/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>';

const twips = (mm: number) => Math.round(mm * 56.7);

export async function buildResumeDocx(
  rawData: TailoredResumeData,
  rawContact: ResumeContact
): Promise<Buffer> {
  const [data, contact] = cleaned(rawData, rawContact, withoutControls);
  // The same font takes the same room, so what fits the PDF's page fits here.
  const { scale } = fitted(...cleaned(rawData, rawContact, pdfSafe));

  const print = (runs: Run[], size: number) =>
    runs.map(({ text, url, ...style }) => {
      const run = new TextRun({ text, size: Math.round(size * scale * 2), font: FONT, ...style, underline: url ? {} : undefined });
      return url ? new ExternalHyperlink({ link: url, children: [run] }) : run;
    });

  // Word would use the font's own line height, which is a fifth taller than the PDF's.
  const line = (size: number) => ({ line: Math.round(size * scale * LEADING * 20), lineRule: LineRuleType.EXACT });

  const children: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: line(SIZE.name),
      children: print([bold(contact.name)], SIZE.name),
    }),
    ...contactRows(contact).map(
      (row) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: line(SIZE.body), children: print(linkRuns(row), SIZE.body) })
    ),
  ];

  for (const { heading, rows } of sectionsOf(data)) {
    children.push(
      new Paragraph({
        spacing: { ...line(SIZE.heading), before: twips(2 * scale), after: twips(0.8 * scale) },
        keepNext: true,
        border: { bottom: { color: "000000", space: 1, style: BorderStyle.SINGLE, size: 4 } },
        children: [new TextRun({ text: heading, smallCaps: true, size: Math.round(SIZE.heading * scale * 2), font: FONT })],
      })
    );
    rows.forEach((row, i) => {
      children.push(
        new Paragraph({
          keepNext: !row.bullet && rows[i + 1]?.bullet,
          spacing: { ...line(row.size), before: twips((row.above ?? 0) * scale) },
          tabStops: [{ type: TabStopType.RIGHT, position: twips(CONTENT_WIDTH - INSET.right) }],
          ...(row.bullet
            ? { bullet: { level: 0 }, indent: { left: twips(INSET.text), hanging: twips(INSET.text - INSET.bullet) } }
            : { indent: { left: twips(INSET.left) } }),
          children: [
            ...print(row.left, row.size),
            ...(row.right?.length ? print([{ text: "\t" }, ...row.right], row.size) : []),
          ],
        })
      );
    });
  }

  const margin = twips(PAGE.margin);
  const page = {
    size: { width: twips(PAGE.width), height: twips(PAGE.height) },
    margin: { top: margin, bottom: margin, left: margin, right: margin },
  };
  const doc = new Document({
    fonts: Object.entries(FONT_FILES).map(([style, file]) => ({ name: `cmu-serif-${style}`, data: file })),
    sections: [{ properties: { page }, children }],
  });
  return Packer.toBuffer(doc, undefined, [
    { path: "word/fontTable.xml", data: fontTable(doc.FontTable.fontOptionsWithKey) },
    { path: "word/settings.xml", data: SETTINGS },
  ]);
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/** Everything except the Windows-1252 characters, all of which the font has. */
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
 * jsPDF silently leaves out a character the font lacks. So nothing outside the
 * font may reach it: swap it, or drop a letter's accent, or print a visible "?".
 *
 * ponytail: other scripts and emoji become "?". The font does have Greek, Cyrillic
 * and more accents, so widen the list above if someone needs them; the Word file
 * already keeps every character.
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
  const doc = newPdf();
  const { margin } = PAGE;
  /** Height of a printed line, and how far down it the letters stand. */
  const high = (size: number) => size * scale * 0.3528 * LEADING;
  const base = (size: number) => y + high(size) * 0.78;
  const width = (run: Run, size: number) => measure(doc, run, size * scale);
  const total = (runs: Run[], size: number) => runs.reduce((sum, run) => sum + width(run, size), 0);
  let y = margin; // the top of the next line

  /** Start a new page when the next block would overflow the bottom margin. */
  const ensureSpace = (needed: number) => {
    if (y + needed > PAGE.height - margin) {
      doc.addPage();
      y = margin;
    }
  };

  /** Print runs side by side from `x`, on the line at `y`. */
  const print = (runs: Run[], x: number, size: number) => {
    for (const run of runs) {
      const wide = width(run, size); // sets the type as well
      doc.text(run.text, x, base(size));
      if (run.url) {
        doc.setLineWidth(0.15).line(x, base(size) + 0.6, x + wide, base(size) + 0.6);
        doc.link(x, y, wide, high(size), { url: run.url });
      }
      x += wide;
    }
  };

  /** Break runs into lines. A word keeps together across a change of style, as in "**37%**,". */
  const wrap = (runs: Run[], room: number, size: number): Run[][] => {
    const lines: Run[][] = [[]];
    let x = 0;
    const place = (word: Run[]) => {
      for (const part of word) {
        const last = lines.at(-1)!.at(-1);
        if (last && last.url === part.url && styleOf(last) === styleOf(part)) last.text += part.text;
        else lines.at(-1)!.push({ ...part });
      }
    };
    const pieces = runs.flatMap((run) => (run.text.match(/\n|[^\s]+ *| +/g) ?? []).map((text) => ({ ...run, text })));
    const words: Run[][] = [];
    for (const piece of pieces) {
      const before = words.at(-1)?.at(-1)?.text;
      if (before && !/\s$/.test(before) && piece.text !== "\n") words.at(-1)!.push(piece);
      else words.push([piece]);
    }
    for (const word of words) {
      if (word[0].text === "\n") {
        lines.push([]);
        x = 0;
        continue;
      }
      const bare = word.map((part, i) => (i === word.length - 1 ? { ...part, text: part.text.trimEnd() } : part));
      if (x > 0 && x + total(bare, size) > room) {
        lines.push([]);
        x = 0;
      }
      if (word.length === 1 && total(bare, size) > room) {
        // A word longer than the line, a bare link usually.
        const cut: string[] = doc.splitTextToSize(bare[0].text, room);
        cut.forEach((text, i) => {
          if (i) lines.push([]);
          place([{ ...word[0], text }]);
          x = width({ ...word[0], text }, size);
        });
        continue;
      }
      place(word);
      x += total(word, size);
    }
    for (const line of lines) if (line.length) line.at(-1)!.text = line.at(-1)!.text.trimEnd();
    return lines;
  };

  const centred = (runs: Run[], size: number) => print(runs, (PAGE.width - total(runs, size)) / 2, size);

  // The name, smaller if it would not fit on one line.
  const name = [bold(contact.name)];
  centred(name, SIZE.name * Math.min(1, CONTENT_WIDTH / total(name, SIZE.name)));
  y += high(SIZE.name);
  for (const row of contactRows(contact)) {
    for (const line of wrap(linkRuns(row), CONTENT_WIDTH, SIZE.body)) {
      centred(line, SIZE.body);
      y += high(SIZE.body);
    }
  }

  for (const { heading, rows } of sectionsOf(data)) {
    // Itself plus the start of what is under it, so it never ends a page alone.
    ensureSpace(20);
    y += 2 * scale;
    // Small capitals: capitals as typed, the rest as smaller ones.
    let x = margin;
    for (const part of heading.match(/[A-Z]|[^A-Z]+/g)!) {
      const run = { text: part.toUpperCase() };
      const size = SIZE.heading * (/[A-Z]/.test(part) ? 1 : 0.8);
      const wide = width(run, size);
      doc.text(run.text, x, base(SIZE.heading));
      x += wide;
    }
    y += high(SIZE.heading);
    doc.setDrawColor(0).setLineWidth(0.15).line(margin, y, PAGE.width - margin, y);
    y += 0.9 * scale;

    for (const { left, right = [], size, bullet, above = 0 } of rows) {
      const from = margin + (bullet ? INSET.text : INSET.left);
      const end = PAGE.width - margin - INSET.right;
      const rightWidth = total(right, size);
      const lines = wrap(left, end - from - (rightWidth ? rightWidth + 4 : 0), size);
      // A title never ends a page alone.
      ensureSpace(above * scale + lines.length * high(size) + (bullet ? 0 : high(SIZE.body)));
      y += above * scale;
      if (bullet) print([{ text: "•" }], margin + INSET.bullet, size);
      lines.forEach((line, i) => {
        ensureSpace(high(size));
        print(line, from, size);
        if (i === 0) print(right, end - rightWidth, size);
        y += high(size);
      });
    }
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
