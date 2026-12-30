/**
 * What keeps AI writing to the facts in the Vault.
 *
 * Prompts alone do not. The model adds a number, turns "Helped with X" into
 * "Did X", and ties a listed skill to a job that never mentions it. So every
 * line it writes is paired with the Vault line it came from, and checked.
 *
 * ponytail: this compares words, not meaning. "Cut load time 40% during an
 * outage" can still lose the outage. Asking the AI to judge each line would
 * catch that, at twice the requests.
 */
import type { TailoredResumeData } from "@/lib/schemas";

export type VaultRow = { id: string; type: string; title: string; bulletPoints: unknown };

export const bulletsOf = (raw: unknown) => (Array.isArray(raw) ? (raw as string[]) : []);

/** A Vault line that is only a link, "GitHub: https://..." or the address alone. Printed beside the title. */
export function linkIn(line: string) {
  const [, text, url] = line.trim().match(/^(?:([\w ]{1,20}):\s*)?(https?:\/\/\S+)$/i) ?? [];
  return url ? { text: text ?? "", url } : null;
}

/** Lines the layout has its own place for. There is nothing in them to reword. */
const isFixed = (line: string) => isToolList(line.trim()) || linkIn(line) !== null;

/** Lowercase words without punctuation: "Node.js, C++" → nodejs, c++. */
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[\s,;:|/()[\]]+/)
    .map((word) => word.replace(/[^\p{L}\p{N}+#]/gu, ""))
    .filter(Boolean);

/** The words as written, split at hyphens too: "Node.js-based" → Nodejs, based. */
const wordsIn = (text: string) =>
  text
    .split(/[^\p{L}\p{N}+#.]+/u)
    .map((word) => word.replaceAll(".", ""))
    .filter(Boolean);

/** "APIs" is "API". */
const singular = (word: string) => word.replace(/(?<=.{3})s$/u, "");

/** One word in two forms: "deploy" and "deployment", "cut" and "cutting". Not "custom" and "customize". */
function stem(word: string): string {
  const cut = word
    .replace(/ies$/, "y")
    .replace(/(?<=.{3})(?:ings?|ed|e?s|e?ments?|(?<!uct)ions?|e|ly)$/, "")
    .replace(/(.)\1$/, "$1");
  return cut === word ? word : stem(cut);
}

/** Words that join facts together without being one. */
const JOINING = new Set(
  (
    "a an as at by i in of on or to the and for via was were its had has have been are that this " +
    "these them then they their our there from into onto over also both each such more than while when " +
    "where which who with within through during across after before between part another use used using " +
    "work worked working including"
  ).split(" ")
);

/** The words of substance in a line, split into those its source has and those it does not. */
function compare(line: string, source: string) {
  // Joined up as well, so "co-ordinated" has "coordinated".
  const known = [...new Set([...wordsIn(source.toLowerCase()), ...wordsOf(source)])];
  const stems = new Set(known.map(stem));
  const words = wordsIn(line.toLowerCase()).filter(
    // "Built" and "led" are left to claimsMore.
    (w) => w.length > 2 && !/\d/.test(w) && !JOINING.has(w) && !MADE.test(w) && !LED.test(w)
  );
  const isKnown = (w: string) => stems.has(stem(w)) || known.some((k) => alike(w, k));
  return { shared: words.filter(isKnown), added: words.filter((w) => !isKnown(w)) };
}

/** "1,200", "96-98%", "900K", "100% of users", and numbers in words. */
const numbersIn = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/(?<=\d),(?=\d)/g, "")
    .replace(/[–—]/g, "-")
    .replace(/\ba dozen\b/g, "12")
    .match(
      /\d+(?:\.\d+)*(?:-\d+(?:\.\d+)*)?(?:%(?: of \p{L}+)?|[km]\b)?|dozen|hundred|thousand|million|billion|doubl|tripl|twice/gu
    ) ?? [];

/** One tool spelled two ways: "Postgres" and "PostgreSQL", "React" and "React.js". Not "Java" and "JavaScript". */
function alike(a: string, b: string) {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return (
    a === b ||
    (short.length > 2 &&
      long.startsWith(short) &&
      /^(?:s|js|ql|db|ful|i[sz]ed|\d+)$/.test(long.slice(short.length)))
  );
}

/** The words of the names in a list of skills. "Infrastructure as Code" does not make "as" one. */
const toolWords = (names: string[]) => [
  ...new Set(names.flatMap((name) => wordsIn(name.toLowerCase())).filter((w) => !JOINING.has(w))),
];

/**
 * Does the line state a number, or name a tool or company, that the source does
 * not? Names are the Vault's own skills, and words with a capital that does not
 * just open a sentence.
 */
function addsFacts(line: string, source: string, tools: string[]) {
  const known = wordsIn(source.toLowerCase());
  const isName = (word: string, i: number) =>
    word !== "I" &&
    (/\p{Lu}/u.test(i > 0 ? word : word.slice(1)) ||
      tools.some((tool) => alike(word.toLowerCase(), tool)));
  const names = line.split(/(?<=[.!?])\s+/).flatMap((sentence) => wordsIn(sentence).filter(isName));
  return (
    names.some((name) => !known.some((k) => alike(name.toLowerCase(), k))) ||
    numbersIn(line).some((n) => !numbersIn(source).includes(n))
  );
}

/** Signs of a smaller part, or a smaller claim. A line that drops the last one of a kind says more than its source. */
const MODEST = [
  /^\W*(?:help|assist|contribute|support)\b|\b(?:help|assist|contribut|support)ed\b|\b(?:worked on|participated|part (?:of|in)|involved)\b/im,
  // "With a team", not "for the support team".
  /\b(?:collaborat|partner(?:ed|ing|ship)|(?:a|my) partner\b|together with|(?<!\b(?:for|by|to) [^,.;]{0,25})team|classmate|colleague|co-(?!ord)|group|friend|peer|others\b|jointly|pair(?:ed|-)|alongside)/i,
  /\b(?:attended|learned|studied|shadowed)\b/i,
  /\b(?:only|not|never|without|up to|about|nearly|almost|partly|estimated)\b/i,
  /\b(?:planned|proposed|tried|prototype|pilot|demo|simulated|staging)\b/i,
  /\b(?:second|third|runner)\b/i,
];

/** Signs of a bigger part: making the thing, or being in charge. A line may not add one. */
const MADE =
  /\b(?:(?:re)?buil(?:t|d|ding)|creat(?:ed|ing)|develop(?:ed|ing)|ma(?:de|king)|wr(?:ote|itten|iting)|implement(?:ed|ing)|design(?:ed|ing)|engineered|architected|coded|programmed|add(?:ed|ing)|set up)\b/i;
const LED =
  /\b(?:lead(?:ing)?|led|(?:manag|supervis|orchestrat|guid)(?:e|ed|ing)|(?:own|head|direct|spearhead)(?:ed|ing)|oversee(?:ing)?|oversaw)\b/i;

const MORE_THAN = /\b(?:over|more than|above|at least) \d|\d\+/i;

/** A line that says what was done, not only what the thing is. */
const OPENS_WITH_VERB =
  /^(?:\p{L}+ed|built|rebuilt|wrote|rewrote|led|ran|made|cut|set|won|grew|drove|taught|took|gave|held|found|oversaw)\b/iu;

const claimsMore = (line: string, source: string) =>
  MODEST.some((sign) => sign.test(source) && !sign.test(line)) ||
  [LED, MORE_THAN].some((sign) => sign.test(line) && !sign.test(source)) ||
  // "Full-stack app in Go" leaves the verb to the model. "Tested the app" does not.
  (MADE.test(line) && !MADE.test(source) && OPENS_WITH_VERB.test(source));

type DraftEntry = TailoredResumeData["experiences"][number];

const same = (a: string, b: string) => wordsOf(a).join("") === wordsOf(b).join("");

/** The Vault line a copy was made from: the same words, or most of them where the model fixed or cut some. */
function originalOf(copy: string, bullets: string[]) {
  const [best] = bullets
    .map((bullet) => ({ bullet, ...compare(copy, bullet) }))
    .sort((a, b) => b.shared.length - a.shared.length);
  const exact = bullets.find((b) => same(b, copy));
  return exact ?? (best && best.shared.length > best.added.length ? best.bullet : undefined);
}

/**
 * Put the Vault's own words back wherever the model retyped them.
 *
 * The review screen tells people to check each line against "the original", and
 * the title is printed as it is, so neither may be the model's copy. An entry
 * that matches nothing in the Vault is made up, and goes. One listed twice is
 * printed once.
 */
export function fromVault(entries: DraftEntry[], type: string, items: VaultRow[]): DraftEntry[] {
  const kept = new Map<string, DraftEntry>();
  const tools = toolWords(letterSources(items).names);

  for (const entry of entries) {
    const item =
      items.find((i) => i.id === entry.vaultItemId) ??
      items.find((i) => same(i.title, entry.title));
    if (item?.type !== type) continue;

    const all = bulletsOf(item.bulletPoints);
    const bullets = all.filter((line) => !isFixed(line));
    const out = kept.get(item.id) ?? {
      vaultItemId: item.id,
      title: item.title,
      originalBullets: [],
      tailoredBullets: [],
    };
    kept.set(item.id, out);
    const covered = [...out.originalBullets];
    // Uneven lists cannot be paired up by position, so each line has to find its own.
    const paired = entry.originalBullets.length === entry.tailoredBullets.length;

    entry.tailoredBullets.forEach((line, i) => {
      if (isFixed(line)) return;
      const own = originalOf(paired ? entry.originalBullets[i] : line, bullets);
      const source = [item.title, ...(own ? [own] : bullets)].join(" ");
      // Where it claims more than the Vault does, print the candidate's own line,
      // or nothing if there is no telling which line it was.
      const goesTooFar =
        addsFacts(line, source, tools) ||
        // A few new words are what rewording takes, but only beside an original.
        compare(line, source).added.length > (own ? 3 : 0) ||
        claimsMore(line, own ?? source);
      const text = goesTooFar ? own : line;

      // Two lines may share an original, but it is not printed under a rewording of itself.
      const told = goesTooFar ? out.originalBullets : covered;
      if (!text || out.tailoredBullets.includes(text) || (own && told.includes(own))) return;
      out.originalBullets.push(own ?? "");
      out.tailoredBullets.push(text);
    });
    // A job with nothing under it helps no one.
    if (out.tailoredBullets.length === 0) {
      out.originalBullets.push(...bullets);
      out.tailoredBullets.push(...bullets);
    }
  }
  // Links and the tools line are printed as the Vault has them, picked or not.
  for (const out of kept.values()) {
    const item = items.find((i) => i.id === out.vaultItemId);
    const fixed = bulletsOf(item?.bulletPoints).filter(isFixed);
    out.originalBullets.push(...fixed);
    out.tailoredBullets.push(...fixed);
  }
  return [...kept.values()];
}

/** Drop skills the Vault never names. Whole words: "Django" does not make "Go" true. */
export function skillsInVault(skills: TailoredResumeData["skills"], items: VaultRow[]) {
  const vault = items.map((i) => [i.title, ...bulletsOf(i.bulletPoints)].join(" "));
  const words = vault.flatMap(wordsOf);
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
    // The closest one: "JavaScript (ES6)" is JavaScript, not Java.
    const key = join(wordsOf(skill));
    const far = (own: { key: string }) => Math.abs(own.key.length - key.length);
    return listed
      .filter(
        (own) =>
          Math.min(own.key.length, key.length) >= 3 &&
          (own.key.startsWith(key) || key.startsWith(own.key))
      )
      .sort((a, b) => far(a) - far(b))[0]?.skill;
  };

  const groups = new Map<string, Set<string>>();
  for (const { category, items: wanted } of skills) {
    const found = wanted.map(inVault).filter((skill) => skill !== undefined);
    // A heading is a claim too: "Cloud" needs some cloud in the Vault.
    const heading = compare(category, vault.join(" ")).added.length > 0 ? "Skills" : category;
    if (found.length > 0) {
      groups.set(heading, new Set([...(groups.get(heading) ?? []), ...found]));
    }
  }
  return [...groups].map(([category, found]) => ({ category, items: [...found] }));
}

/** "Technologies: Python, Pandas, Flask" says what was used, not what was done. */
export function isToolList(line: string) {
  const [label, ...rest] = line.split(":");
  const names = rest.join(":").split(",");
  return (
    names.length > 2 &&
    wordsIn(label).length < 4 &&
    names.every((name) => name.trim().split(/\s+/).length <= 3)
  );
}

/** What a cover letter can draw on: things done in a job or project, and bare names. */
export function letterSources(items: VaultRow[]) {
  const work = items
    .filter(
      (item) =>
        item.type === "experience" ||
        item.type === "project" ||
        // "Secretary at Coding Club" is work to write about, an award is not.
        (item.type === "leadership" && / at /i.test(item.title))
    )
    .flatMap((item) =>
      bulletsOf(item.bulletPoints)
        // Several bullets pasted into one box are several lines.
        .flatMap((box) => box.split("\n"))
        .map((line) => ({ item, text: line.replace(/^\s*(?:[-–*•·▪]|\d+[.)])\s+/, "").trim() }))
        .filter(({ text }) => /\p{L}/u.test(text))
    );
  return {
    lines: work.filter((l) => !isFixed(l.text)),
    names: [
      ...items.filter((item) => item.type === "skill").flatMap((item) => bulletsOf(item.bulletPoints)),
      ...work.filter((l) => isToolList(l.text)).map((l) => l.text.replace(/^[^:]*:\s*/, "")),
    ],
  };
}

/** What the job names and the Vault does not, for "I am eager to learn ...". */
export function missingFromVault(wanted: string[], jd: string, items: VaultRow[]) {
  const named = ` ${wordsOf(jd).join(" ")} `;
  const vault = items.map((i) => [i.title, ...bulletsOf(i.bulletPoints)].join(" ")).join(" ");
  return [...new Set(wanted.map((name) => name.trim()))]
    .filter((name) => name && wordsOf(name).length <= 4)
    .filter((name) => named.includes(` ${wordsOf(name).join(" ")} `))
    .filter((name) => skillsInVault([{ category: "", items: [name] }], items).length === 0)
    // "Unit testing" is not news to someone who "wrote unit tests".
    .filter((name) => compare(name, vault).shared.length === 0)
    .slice(0, 4);
}

/** Where it happened, from the title without its dates: "In a project called Recut", "As Intern at Acme". */
function placeOf({ type, title }: VaultRow) {
  const name = title.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (type === "project") return `In a project called ${name.split(/\s[—–-]\s/)[0]}`;
  if (/ at /i.test(name)) return `As ${name}`;
  return name.includes(", ") ? `As ${name.replace(", ", " at ")}` : `In one role (${name})`;
}

/**
 * The letter's sentences, best first and four at most, with those about one job
 * or project kept together.
 *
 * Where it happened is written here. What was done may only use words from the
 * lines it retells: a sentence that goes further is swapped for the candidate's
 * own line.
 */
export function sentencesFromVault(
  facts: { lines: number[]; sentence: string }[],
  lines: { item: VaultRow; text: string }[],
  names: string[]
) {
  const tools = toolWords(names);
  const told = new Map<VaultRow, string[]>();
  const used = new Set<number>();
  for (const fact of facts) {
    const from = fact.lines.map((n) => lines[n - 1]);
    const item = from[0]?.item;
    if (!item || from.some((l) => l?.item !== item) || fact.lines.some((n) => used.has(n))) continue;

    // "As an intern at Acme, I built ...": only what follows "I" is the model's.
    const sentence = fact.sentence.replace(/\s+/g, " ").trim();
    const [, said = ""] = sentence.match(/(?:^|, )I (.+)$/) ?? sentence.match(/\bI (.+)$/) ?? [];
    const source = from.map((l) => l.text).join("\n");
    const holds =
      said &&
      !addsFacts(said, source, tools) &&
      compare(said, source).added.length === 0 &&
      !claimsMore(said, source);

    const before = told.get(item) ?? [];
    const place = before.length ? "Also" : placeOf(item);
    const text = holds
      ? `${before.length ? "I also" : `${place}, I`} ${said.replace(/^also /, "")}`
      : `${place}: ${from[0].text}`;
    told.set(item, [...before, text.replace(/[.;,\s]*$/, ".")]);
    fact.lines.forEach((n) => used.add(n));
    if ([...told.values()].flat().length === 4) break;
  }
  return [...told.values()].flat();
}
