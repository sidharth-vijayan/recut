"use server";

import { revalidatePath } from "next/cache";

import { ActionResponse } from "@/types";
import { generateAIContent } from "@/lib/ai-provider";
import prisma from "@/lib/prisma";
import { requireSyncedUserId, requireWritableUserId } from "@/lib/auth";
import { consumeAiCredit } from "@/lib/quota";
import { toActionError } from "@/lib/errors";
import { jobDescriptionInput, shortTextInput, uuidInput } from "@/lib/schemas";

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

    // With nothing to draw on, the model invents a career. Refuse before charging.
    if (vaultItems.length === 0) {
      return {
        success: false,
        error: "Your Vault is empty. Add your experience and skills there first.",
      };
    }

    const vaultContext = vaultItems
      .map((item) => {
        const bulletPoints = (item.bulletPoints as string[]) || [];
        const content = Array.isArray(bulletPoints)
          ? bulletPoints.map((bp: string) => `- ${bp}`).join("\n")
          : "";
        return `[${item.type.toUpperCase()}] ${item.title || "Experience"}\n${content}`;
      })
      .join("\n\n");

    const prompt = `
    You are an expert career coach and copywriter.
    Write a highly professional, engaging, and concise cover letter for the candidate.

    JOB TITLE: ${title}
    COMPANY: ${employer}

    --- JOB DESCRIPTION ---
    ${jd.substring(0, 5000)}

    --- CANDIDATE'S EXPERIENCE (THE VAULT) ---
    ${vaultContext.substring(0, 8000)}

    INSTRUCTIONS:
    - Return ONLY the cover letter text. No JSON, no markdown fences, no pleasantries like "Here is the letter".
    - Begin at the greeting (no address, date or contact block), write two or three short paragraphs, and end with one sentence thanking the reader. No "Sincerely" and no name: those are added later. No placeholders in square brackets.
    - Keep it between 120 and 220 words. If the Vault has little that fits, write a shorter letter instead of padding it.
    - Pick the two or three Vault facts that matter most for this job and state them plainly, as the Vault states them. Do not describe how the work was done, what it involved, what it taught or what it proves unless the Vault says so.
    - Do not sum the facts up afterwards. Leave out sentences like "these experiences gave me ...", "proven ability to ..." or "strong foundation in ...": they claim things the Vault does not say.
    - Never claim a skill, tool, practice (testing, code review, security, API design), industry, number, degree or length of experience the Vault does not mention. For something the job asks for that is missing, say in one sentence that the candidate wants to learn it ("learn", never "deepen" or "expand").
    - Be persuasive, confident, and professional.
    `;

    // Prose, not JSON, so this bypasses generateAIObject — charge explicitly.
    await consumeAiCredit(userId);
    const result = await generateAIContent({ prompt, jsonMode: false });

    // Signed here rather than by the model, which signs "[Your Name]" and must
    // not be given the real one: /privacy says providers never get an identity.
    const body = result.text
      .trim()
      .replace(/\n+(?:yours |best |kind |warm )?(?:sincerely|regards|faithfully)\b[\s\S]{0,80}$/i, "");
    const content = `${body}\n\nSincerely,\n${profile?.name?.trim() ?? ""}`.trim();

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
