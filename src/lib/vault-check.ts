/**
 * What keeps AI writing to the facts in the Vault.
 *
 * Prompts alone do not. The model adds a number, turns "Helped with X" into
 * "Did X", and ties a listed skill to a job that never mentions it. So every
 * line it writes is paired with the Vault line it came from, and checked.
 */
import type { TailoredResumeData } from "@/lib/schemas";

export type VaultRow = { id: string; type: string; title: string; bulletPoints: unknown };

export const bulletsOf = (raw: unknown) => (Array.isArray(raw) ? (raw as string[]) : []);

/** Openings that say the work was shared. */
const SHARED_CREDIT = /^\W*(helped|assisted|contributed|supported)\b/i;
const numbersIn = (text: string): string[] => text.match(/\d+(?:[.,]\d+)*/g) ?? [];

/** Lowercase words without punctuation: "Node.js, C++" → nodejs, c++. */
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[\s,;:|/()[\]]+/)
    .map((word) => word.replace(/[^\p{L}\p{N}+#]/gu, ""))
    .filter(Boolean);

/** "APIs" is "API". */
const singular = (word: string) => word.replace(/(?<=.{3})s$/u, "");

/**
 * One tool spelled two ways, such as "Postgres" and "PostgreSQL" or "React" and
 * "React.js". Not "Java" and "JavaScript", which are two different tools.
 */
function alike(a: string, b: string) {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.startsWith(short) && short.length / long.length >= 0.6;
}

/**
 * Does the line state a number, or name a tool or company, that the source does
 * not? Names are the words with a capital that does not just open a sentence.
 */
function addsFacts(line: string, source: string) {
  const parts = (text: string) => text.split(/[^\p{L}\p{N}+#.]+/u).map((w) => w.replaceAll(".", ""));
  const known = parts(source.toLowerCase()).filter(Boolean);
  const names = line
    .split(/(?<=[.!?])\s+/)
    .flatMap((sentence) => parts(sentence.trim()).slice(1))
    .filter((w) => /^\p{Lu}/u.test(w) && w !== "I");
  return (
    names.some((w) => !known.some((k) => alike(w.toLowerCase(), k))) ||
    numbersIn(line).some((n) => !numbersIn(source).includes(n))
  );
}

type DraftEntry = TailoredResumeData["experiences"][number];

/**
 * Put the Vault's own words back wherever the model retyped them.
 *
 * The review screen tells people to check each line against "the original", and
 * the title is printed as it is, so neither may be the model's copy. An entry
 * that matches nothing in the Vault is made up, and goes. One listed twice is
 * printed once.
 */
export function fromVault(entries: DraftEntry[], type: string, items: VaultRow[]): DraftEntry[] {
  const same = (a: string, b: string) => wordsOf(a).join("") === wordsOf(b).join("");
  const kept = new Map<string, DraftEntry>();

  for (const entry of entries) {
    const item =
      items.find((i) => i.id === entry.vaultItemId) ??
      items.find((i) => same(i.title, entry.title));
    if (item?.type !== type) continue;

    const bullets = bulletsOf(item.bulletPoints);
    const out = kept.get(item.id) ?? {
      vaultItemId: item.id,
      title: item.title,
      originalBullets: [],
      tailoredBullets: [],
    };
    kept.set(item.id, out);
    const covered = [...out.originalBullets];
    // Uneven lists cannot be paired up, and a wrong "original" is worse than none.
    const paired = entry.originalBullets.length === entry.tailoredBullets.length;

    entry.tailoredBullets.forEach((line, i) => {
      const own = paired ? bullets.find((b) => same(b, entry.originalBullets[i])) : undefined;
      // Where it claims more than the Vault does, print the candidate's own line,
      // or nothing if there is no telling which line it was.
      const source = [item.title, ...(own ? [own] : bullets)].join(" ");
      const claimsMore = !!own && SHARED_CREDIT.test(own) && !SHARED_CREDIT.test(line);
      const text = claimsMore || addsFacts(line, source) ? own : line;

      if (!text || out.tailoredBullets.includes(text) || (own && covered.includes(own))) return;
      out.originalBullets.push(own ?? "");
      out.tailoredBullets.push(text);
    });
  }
  return [...kept.values()];
}

/** Drop skills the Vault never names. Whole words: "Django" does not make "Go" true. */
export function skillsInVault(skills: TailoredResumeData["skills"], items: VaultRow[]) {
  const words = items.flatMap((i) => wordsOf([i.title, ...bulletsOf(i.bulletPoints)].join(" ")));
  const join = (run: string[]) => singular(run.join(""));
  // Runs of up to five words joined up, so "Node JS" still finds "Node.js".
  const named = new Set<string>();
  words.forEach((_, i) => {
    for (let n = 1; n <= 5; n++) named.add(join(words.slice(i, i + n)));
  });
  const has = (skill: string) => named.has(join(wordsOf(skill)));

  const listed = items
    .filter((item) => item.type === "skill")
    .flatMap((item) => bulletsOf(item.bulletPoints).flatMap((line) => line.split(/[,;]/)))
    .map((skill) => ({ skill: skill.trim(), key: join(wordsOf(skill)) }));

  const inVault = (skill: string) => {
    if (has(skill) || skill.split(/[/,&]|\b(?:and|or)\b/i).every(has)) return skill;
    // Spelled the job's way: "Tailwind CSS" for "Tailwind", "React" for "React.js".
    // Print the Vault's spelling, which cannot claim more than the candidate did.
    const key = join(wordsOf(skill));
    return listed.find(
      (own) =>
        Math.min(own.key.length, key.length) >= 3 &&
        (own.key.startsWith(key) || key.startsWith(own.key))
    )?.skill;
  };

  return skills
    .map((group) => ({
      ...group,
      items: [...new Set(group.items.map(inVault).filter((skill) => skill !== undefined))],
    }))
    .filter((group) => group.items.length > 0);
}

/** "Technologies: Python, Pandas, Flask" says what was used, not what was done. */
const isToolList = (line: string) => /^[\w &/]{2,30}:/.test(line) && line.split(",").length > 2;

/** What a cover letter can draw on: things done in a job or project, and bare names. */
export function letterSources(items: VaultRow[]) {
  const work = items
    .filter((item) => item.type === "experience" || item.type === "project")
    .flatMap((item) => bulletsOf(item.bulletPoints).map((text) => ({ item, text })));
  return {
    lines: work.filter((l) => !isToolList(l.text)),
    names: [
      ...items.filter((item) => item.type === "skill").flatMap((item) => bulletsOf(item.bulletPoints)),
      ...work.filter((l) => isToolList(l.text)).map((l) => l.text.replace(/^[^:]*:\s*/, "")),
    ],
  };
}

/** What the job names and the Vault does not, for "I am eager to learn ...". */
export function missingFromVault(wanted: string[], jd: string, items: VaultRow[]) {
  const named = ` ${wordsOf(jd).join(" ")} `;
  return [...new Set(wanted.map((name) => name.trim()))]
    .filter((name) => name && named.includes(` ${wordsOf(name).join(" ")} `))
    .filter((name) => skillsInVault([{ category: "", items: [name] }], items).length === 0)
    .slice(0, 4);
}

/** The end of ", demonstrating strong teamwork.": the model's comment, not a fact. */
const COMMENT = /,\s+(?:thereby |thus )?(demonstrating|showcasing|highlighting|reflecting|proving|ensuring)\b[^.]*(?=\.?$)/i;

/**
 * The model's sentences that hold up against the lines they retell, at most one
 * for each job or project and three in all. The rest are left out: a shorter
 * letter beats one the candidate cannot defend.
 */
export function sentencesFromVault(
  facts: { lines: number[]; sentence: string }[],
  lines: { item: VaultRow; text: string }[]
) {
  const told = new Map<VaultRow, string>();
  for (const fact of facts) {
    const from = fact.lines.map((n) => lines[n - 1]);
    const item = from[0]?.item;
    if (!item || told.has(item) || from.some((l) => l?.item !== item)) continue;

    const source = [item.title, ...from.map((l) => l.text)].join(" ");
    const sentence = fact.sentence
      .trim()
      .replace(COMMENT, (all, verb) => (source.toLowerCase().includes(verb.toLowerCase()) ? all : ""));
    const claimsMore =
      from.some((l) => SHARED_CREDIT.test(l.text)) && !/\b(help|assist|contribut|support)/i.test(sentence);
    if (sentence && !claimsMore && !addsFacts(sentence, source)) told.set(item, sentence);
  }
  return [...told.values()].slice(0, 3);
}
