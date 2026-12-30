"use server";

import { revalidatePath } from "next/cache";

import { ActionResponse } from "@/types";
import { generateAIObject } from "@/lib/ai-provider";
import prisma from "@/lib/prisma";
import { requireSyncedUserId, requireWritableUserId } from "@/lib/auth";
import { toActionError } from "@/lib/errors";
import {
  coverLetterSchema,
  jobDescriptionInput,
  shortTextInput,
  uuidInput,
} from "@/lib/schemas";
import { letterSources, missingFromVault, sentencesFromVault } from "@/lib/vault-check";

export interface SavedCoverLetter {
  id: string;
  jobTitle: string;
  company: string;
  content: string;
  createdAt: string;
}

/**
 * Generate a cover letter from the user's Vault and persist it.
 *
 * The model picks Vault lines and retells them; the greeting, the ask and the
 * sign-off are ours. Left to write the whole letter it invented a detail in
 * about half of them, so each sentence is held to the words of its own lines.
 *
 * Persisting matters: generation costs an AI credit and several seconds, and
 * before this the result lived only in component state — closing the tab threw
 * it away.
 */
export async function generateCoverLetter(
  jobTitle: string,
  company: string,
  jobDescription: string
): Promise<ActionResponse<SavedCoverLetter>> {
  try {
    const userId = await requireWritableUserId();
    const title = shortTextInput.parse(jobTitle);
    const employer = shortTextInput.parse(company);
    const jd = jobDescriptionInput.parse(jobDescription);

    const [vaultItems, profile] = await Promise.all([
      prisma.vaultItem.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
      prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    ]);

    // Checked before a credit is spent: with nothing to tell, there is no letter.
    const { lines, names } = letterSources(vaultItems);
    if (lines.length === 0) {
      return {
        success: false,
        error: "Add a bullet point to a job or project in your Vault first. The letter is written from those.",
      };
    }

    const work = lines
      .map(({ item, text }, i) => {
        const heading = item.type === "project" ? "PROJECT" : "JOB";
        const isNew = item !== lines[i - 1]?.item;
        return `${isNew ? `\n${heading}: ${item.title}\n` : ""}[${i + 1}] ${text}`;
      })
      .join("\n");

    const prompt = `
    You are an expert career coach helping a candidate write a cover letter.
    Pick what they did that matters most for this job, and tell it in the first person.

    JOB TITLE: ${title}
    COMPANY: ${employer}

    --- JOB DESCRIPTION ---
    ${jd}

    --- WHAT THE CANDIDATE DID, IN NUMBERED LINES ---
    ${work}

    --- TOOLS AND SKILLS THE CANDIDATE HAS (nothing here says where they were used) ---
    ${names.join(", ") || "None listed."}

    Return ONLY a JSON object matching this exact schema:
    {
      "facts": [ // the 4 facts that matter most for this job, best first, never the same line twice
        {
          "lines": number[], // the one or two numbered lines being told, both from the same job or project
          "sentence": string // those lines retold as one full first-person sentence of at most 40 words
        }
      ],
      "toLearn": string[] // up to 4 tools or technologies, spelled as the job description spells them, that it asks for and that appear nowhere above
    }

    RULES FOR EACH SENTENCE:
    - Start with where it happened: "As an intern at Acme, I ..." for a JOB, "In a project called Acme, I ..." for a PROJECT. Leave out dates, and any subtitle after a dash.
    - Say only what its lines say. Keep every number and name exactly. Never add a tool, number, purpose, result or skill that those lines do not state, even one the candidate has.
    - End where the lines end. No comment on the facts: no "demonstrating ...", "ensuring ..." or "which prepared me to ...".
    - Keep to the words of its lines and change only what a full sentence needs. A sentence with a new claim in it is thrown away.
    `;

    const { data } = await generateAIObject({
      prompt,
      schema: coverLetterSchema,
      userId,
      label: "cover letter",
      thinkLess: true,
    });

    const told = sentencesFromVault(data.facts, lines, names);
    if (told.length === 0) {
      return {
        success: false,
        error: "The AI wrote things your Vault does not say, so the letter was not kept. Please try again.",
      };
    }
    const toLearn = missingFromVault(data.toLearn, jd, vaultItems);

    // Signed here, not by the model: /privacy says providers are not told whose
    // request it is.
    const content = [
      `Dear ${employer} Hiring Team,`,
      `I am applying for the ${title} position.`,
      told.join(" "),
      toLearn.length > 0 && `I am eager to learn ${new Intl.ListFormat("en").format(toLearn)}.`,
      "Thank you for considering my application.",
      `Sincerely,\n${profile?.name?.trim() ?? ""}`.trim(),
    ]
      .filter(Boolean)
      .join("\n\n");

    const saved = await prisma.coverLetter.create({
      data: {
        userId,
        jobTitle: title,
        company: employer,
        jobDescription: jd,
        content,
      },
    });

    revalidatePath("/dashboard/cover-letter");

    return {
      success: true,
      data: {
        id: saved.id,
        jobTitle: saved.jobTitle,
        company: saved.company,
        content: saved.content,
        createdAt: saved.createdAt.toISOString(),
      },
    };
  } catch (error) {
    return toActionError(error, "Cover letter generation failed. Please try again.");
  }
}

export async function getCoverLetters(): Promise<ActionResponse<SavedCoverLetter[]>> {
  try {
    const userId = await requireSyncedUserId();

    const letters = await prisma.coverLetter.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return {
      success: true,
      data: letters.map((l) => ({
        id: l.id,
        jobTitle: l.jobTitle,
        company: l.company,
        content: l.content,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    return toActionError(error, "Could not load your cover letters.");
  }
}

export async function deleteCoverLetter(id: string): Promise<ActionResponse> {
  try {
    const userId = await requireWritableUserId();
    const letterId = uuidInput.parse(id);

    // deleteMany scoped by userId: a delete for someone else's row affects
    // zero rows instead of throwing, and cannot touch data it shouldn't.
    const { count } = await prisma.coverLetter.deleteMany({
      where: { id: letterId, userId },
    });
    if (count === 0) return { success: false, error: "Cover letter not found." };

    revalidatePath("/dashboard/cover-letter");
    return { success: true };
  } catch (error) {
    return toActionError(error, "Could not delete that cover letter.");
  }
}
