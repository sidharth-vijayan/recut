"use server";

import { revalidatePath } from "next/cache";

import { ActionResponse } from "@/types";
import { generateAIObject } from "@/lib/ai-provider";
import prisma from "@/lib/prisma";
import { requireSyncedUserId, requireWritableUserId } from "@/lib/auth";
import { toActionError } from "@/lib/errors";
import {
  jobDescriptionInput,
  tailoredResumeSchema,
  uuidInput,
  vaultItemInput,
  type TailoredResumeData,
  type VaultItemInput,
} from "@/lib/schemas";

export interface VaultItem {
  id: string;
  type: string;
  title: string;
  bulletPoints: string[];
  createdAt: string;
}

// 🏦 CRUD: Get all Vault Items
export async function getVaultItems(): Promise<ActionResponse<VaultItem[]>> {
  try {
    const userId = await requireSyncedUserId();

    const items = await prisma.vaultItem.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });

    return {
      success: true,
      data: items.map((item) => ({
        id: item.id,
        type: item.type,
        title: item.title,
        bulletPoints: Array.isArray(item.bulletPoints)
          ? (item.bulletPoints as string[])
          : [],
        createdAt: item.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    return toActionError(error, "Failed to load Vault items.");
  }
}

// 🏦 CRUD: Save (Create/Update) Vault Item
export async function saveVaultItem(
  id: string | undefined,
  type: VaultItemInput["type"],
  title: string,
  bulletPoints: string[]
): Promise<ActionResponse<{ id: string }>> {
  try {
    const userId = await requireWritableUserId();
    const input = vaultItemInput.parse({ id, type, title, bulletPoints });

    if (input.id) {
      // updateMany scoped by userId so another user's row can never be hit.
      const { count } = await prisma.vaultItem.updateMany({
        where: { id: input.id, userId },
        data: {
          type: input.type,
          title: input.title,
          bulletPoints: input.bulletPoints,
        },
      });
      if (count === 0) return { success: false, error: "Vault item not found." };

      revalidatePath("/dashboard/vault");
      return { success: true, data: { id: input.id } };
    }

    const created = await prisma.vaultItem.create({
      data: {
        userId,
        type: input.type,
        title: input.title,
        bulletPoints: input.bulletPoints,
      },
      select: { id: true },
    });

    revalidatePath("/dashboard/vault");
    return { success: true, data: created };
  } catch (error) {
    return toActionError(error, "Failed to save item.");
  }
}

// 🏦 CRUD: Delete Vault Item
export async function deleteVaultItem(id: string): Promise<ActionResponse<void>> {
  try {
    const userId = await requireWritableUserId();
    const itemId = uuidInput.parse(id);

    const { count } = await prisma.vaultItem.deleteMany({
      where: { id: itemId, userId },
    });
    if (count === 0) return { success: false, error: "Vault item not found." };

    revalidatePath("/dashboard/vault");
    return { success: true };
  } catch (error) {
    return toActionError(error, "Failed to delete item.");
  }
}

const bulletsOf = (raw: unknown) => (Array.isArray(raw) ? (raw as string[]) : []);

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

type DraftEntry = TailoredResumeData["experiences"][number];
type VaultRow = { id: string; type: string; title: string; bulletPoints: unknown };

/**
 * Put the Vault's own words back wherever the model retyped them.
 *
 * The review screen tells people to check each line against "the original", and
 * the title is printed as it is, so neither may be the model's copy. An entry
 * that matches nothing in the Vault is made up, and goes.
 */
function fromVault(entries: DraftEntry[], type: string, items: VaultRow[]): DraftEntry[] {
  const same = (a: string, b: string) => wordsOf(a).join("") === wordsOf(b).join("");

  return entries.flatMap((entry) => {
    const item =
      items.find((i) => i.id === entry.vaultItemId) ??
      items.find((i) => same(i.title, entry.title));
    if (item?.type !== type) return [];

    // Uneven lists cannot be paired up, and a wrong "original" is worse than none.
    const paired = entry.originalBullets.length === entry.tailoredBullets.length;
    const originalBullets = paired
      ? entry.originalBullets.map((b) => bulletsOf(item.bulletPoints).find((own) => same(own, b)) ?? "")
      : [];

    // Whatever the prompt says, the model turns "Helped maintain X" into
    // "Maintained X", which claims the whole job, and can add a number. Keep the
    // candidate's own line there.
    const tailoredBullets = entry.tailoredBullets.map((line, i) => {
      const own = originalBullets[i];
      if (!own) return line;
      const claimsMore = SHARED_CREDIT.test(own) && !SHARED_CREDIT.test(line);
      const addsNumber = numbersIn(line).some((n) => !numbersIn(own).includes(n));
      return claimsMore || addsNumber ? own : line;
    });

    return { vaultItemId: item.id, title: item.title, originalBullets, tailoredBullets };
  });
}

/** Drop skills the Vault never names. Whole words: "Django" does not make "Go" true. */
function skillsInVault(skills: TailoredResumeData["skills"], vaultText: string) {
  const words = wordsOf(vaultText);
  const join = (run: string[]) => run.join("").replace(/(?<=.{3})s$/u, ""); // "APIs" is "API"
  // Runs of up to five words joined up, so "Node JS" still finds "Node.js".
  const named = new Set<string>();
  words.forEach((_, i) => {
    for (let n = 1; n <= 5; n++) named.add(join(words.slice(i, i + n)));
  });
  const has = (skill: string) => skill.split(/[/,&]/).every((part) => named.has(join(wordsOf(part))));

  return skills
    .map((group) => ({ ...group, items: group.items.filter(has) }))
    .filter((group) => group.items.length > 0);
}

// ⚡ AI Tailoring Engine
export async function tailorVaultWithAI(
  jobDescription: string
): Promise<ActionResponse<TailoredResumeData & { id: string }>> {
  try {
    const userId = await requireWritableUserId();
    const jd = jobDescriptionInput.parse(jobDescription);

    // 1. Fetch user's entire experience database (Vault)
    const allItems = await prisma.vaultItem.findMany({ where: { userId } });

    // Education skips the model entirely — see tailoredResumeSchema.education.
    const education = allItems
      .filter((item) => item.type === "education")
      .map((item) => ({ title: item.title, details: bulletsOf(item.bulletPoints) }));
    const vaultItems = allItems.filter((item) => item.type !== "education");

    if (vaultItems.length === 0) {
      return {
        success: false,
        error:
          "Your Vault is currently empty! Please add your past experiences and skills in the 'The Vault' tab first.",
      };
    }

    // 2. Prepare Vault content for the LLM
    const vaultString = vaultItems
      .map((item) => {
        const bullets = bulletsOf(item.bulletPoints).map((b) => `- ${b}`).join("\n");
        return `[ID: ${item.id}] TYPE: ${item.type.toUpperCase()} | TITLE: ${item.title}\n${bullets}`;
      })
      .join("\n\n---\n\n");

    const prompt = `
    You are an elite ATS optimizer and professional resume writer.
    Your task is to select and optimize (tailor) the most relevant bullet points from the candidate's "Vault" (Experience/Projects/Skills database) to match the target job description.

    INSTRUCTIONS:
    1. Read the target Job Description to identify core keywords, required skills, and key responsibilities.
    2. Review the Candidate's Vault of past experiences, projects, and skills.
    3. SELECT the most relevant items (usually 2-3 work experiences and 1-2 projects, plus matching technical skills) that align best with the role.
    4. REWRITE each selected bullet to be tighter and clearer, using ONLY facts stated in that same bullet:
       - Reword every one. Put its most relevant fact first and cut filler, but keep every number and technology it names.
       - Use the job's wording only for something the bullet already says. If the job asks for something the bullet does not show, leave it out.
       - Use strong action verbs (e.g., 'Architected', 'Spearheaded', 'Optimized').
       - Never add or swap a number, tool, industry, standard, scale, purpose or result, and never mention the employer or what the job needs. The candidate has to defend every line in an interview.
       - Stop where the original stops: do not tack on "ensuring ...", "improving ..." or any other benefit the bullet does not state. A short, plain bullet is fine.
    5. Return ONLY a JSON object matching this exact schema:
    {
      "jobTitle": string, // extracted job title
      "company": string, // extracted company name, or "" if the posting does not name one
      "justification": string, // 2-sentence summary of the tailoring strategy
      "experiences": [
        {
          "vaultItemId": string, // matching VaultItem ID
          "title": string, // experience title
          "originalBullets": string[], // original bullet points selected, copied exactly
          "tailoredBullets": string[] // each originalBullet reworded, same order, same facts
        }
      ],
      "projects": [ /* same shape as experiences */ ],
      "skills": [
        {
          "category": string, // e.g. "Languages", "Frontend", "Backend", "Cloud & DevOps"
          "items": string[] // relevant technical skill keywords present in the Vault that match the JD, spelled as in the Vault
        }
      ]
    }

    --- CANDIDATE VAULT ---
    ${vaultString}

    --- JOB DESCRIPTION ---
    ${jd}
    `;

    const { data: aiData } = await generateAIObject({
      prompt,
      schema: tailoredResumeSchema,
      userId,
      label: "tailor",
    });

    const picked = [...aiData.experiences, ...aiData.projects];
    const data: TailoredResumeData = {
      ...aiData,
      experiences: fromVault(picked, "experience", vaultItems),
      projects: fromVault(picked, "project", vaultItems),
      skills: skillsInVault(aiData.skills, vaultString),
      education,
    };
    if (data.experiences.length + data.projects.length + data.skills.length === 0) {
      return {
        success: false,
        error: "The AI found nothing in your Vault for this job. Try again, or add more to your Vault.",
      };
    }

    // 3. Save the tailored draft to the database
    const savedDraft = await prisma.tailoredResume.create({
      data: {
        userId,
        jobTitle: data.jobTitle,
        company: data.company,
        tailoredData: data,
      },
      select: { id: true },
    });

    revalidatePath("/dashboard/tailored");

    return { success: true, data: { ...data, id: savedDraft.id } };
  } catch (error) {
    return toActionError(error, "AI tailoring failed. Please try again.");
  }
}
