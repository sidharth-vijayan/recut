import { expect, it } from "vitest";

import { fromVault, sentencesFromVault } from "./vault-check";
import data from "./vault-check.cases.json";

type Case = {
  set: string;
  where: string;
  honest: boolean;
  type: string;
  title: string;
  own: string[];
  skills: string;
  line: string;
};

/** Whether the check prints the AI's line as written, not the candidate's own. */
function printed({ where, type, title, own, skills, line }: Case) {
  const names = (data.skills as Record<string, string[]>)[skills];
  const item = { id: "x", type, title, bulletPoints: own };

  if (where === "letter") {
    const said = line.slice(line.indexOf(", I ") + 2, -1);
    const letter = sentencesFromVault(
      [{ lines: own.map((_, i) => i + 1), sentence: line }],
      own.map((text) => ({ item, text })),
      names
    );
    return letter.join(" ").includes(said);
  }

  const [entry] = fromVault(
    [{ vaultItemId: "x", title, originalBullets: own, tailoredBullets: [line] }],
    type,
    [item, { id: "s", type: "skill", title: "Skills", bulletPoints: names }]
  );
  return entry?.tailoredBullets[0] === line;
}

// Set A guided the rules; set B was written after them. Both are fictional and
// AI-written. The numbers are what the check does today, not a target: if a
// change moves one, decide whether that is better, then update it here and in
// docs/metrics.md.
it("prints as many false and honest lines as docs/metrics.md says", () => {
  const score: Record<string, string> = {};
  for (const honest of [false, true]) {
    for (const set of ["A", "B"]) {
      for (const where of ["letter", "resume"]) {
        const cases = data.cases.filter(
          (c) => c.honest === honest && c.set === set && c.where === where
        );
        score[`${honest ? "honest" : "false"} ${set} ${where}`] =
          `${cases.filter(printed).length}/${cases.length}`;
      }
    }
  }

  expect(score).toEqual({
    "false A letter": "31/116",
    "false A resume": "25/82",
    "false B letter": "10/24",
    "false B resume": "8/24",
    "honest A letter": "49/49",
    "honest A resume": "44/45",
    "honest B letter": "23/24",
    "honest B resume": "23/24",
  });
});
