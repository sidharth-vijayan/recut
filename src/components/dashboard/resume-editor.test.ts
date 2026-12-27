import { describe, expect, it } from "vitest";

import { addSkill } from "./resume-editor";

describe("addSkill", () => {
  it("adds under the skills heading, whatever it is called", () => {
    expect(addSkill("SAM\n\nSKILLS\nSQL\n\nEDUCATION\n", "Go")).toBe(
      "SAM\n\nSKILLS\nGo\nSQL\n\nEDUCATION\n"
    );
    expect(addSkill("Technical Skills: SQL\nEDUCATION", "Go")).toBe(
      "Technical Skills: SQL\nGo\nEDUCATION"
    );
    expect(addSkill("SAM\nSkills", "Go")).toBe("SAM\nSkills\nGo\n");
  });

  it("is not fooled by a sentence that mentions skills", () => {
    const resume = "Strong communication skills and a team player\nWorked on APIs";
    expect(addSkill(resume, "Go")).toBe(`${resume}\n\nSKILLS\nGo\n`);
  });
});
