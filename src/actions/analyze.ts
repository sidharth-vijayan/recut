"use server";

import { ActionResponse } from "@/types";
import { generateAIObject } from "@/lib/ai-provider";
import { buildAnalysisPrompt } from "@/lib/analysis-prompt";
import prisma from "@/lib/prisma";
import { requireUserProfile } from "@/lib/auth";
import { toActionError } from "@/lib/errors";
import { analysisSchema, jobDescriptionInput, type Analysis } from "@/lib/schemas";

export async function analyzeResumeWithAI(
  resumeId: string,
  jobDescription: string,
  overrideResumeText?: string
): Promise<ActionResponse<Analysis>> {
  try {
    const { id: userId, isDemo } = await requireUserProfile();
    const jd = jobDescriptionInput.parse(jobDescription);

    let resumeText = overrideResumeText;

    // Always confirm the resume belongs to this user, even when the caller
    // supplies the text: resumeId is written to the analysis row.
    const resume = await prisma.resume.findFirst({
      where: { id: resumeId, userId },
      select: { id: true, parsedText: true },
    });
    if (!resume) return { success: false, error: "Resume not found." };
    if (!resumeText) resumeText = resume.parsedText;

    if (!resumeText?.trim()) {
      return {
        success: false,
        error:
          "We couldn't read any text from that resume. Try re-uploading it, or paste the text manually.",
      };
    }

    const prompt = buildAnalysisPrompt(resumeText, jd);

    const { data } = await generateAIObject({
      prompt,
      schema: analysisSchema,
      userId,
      label: "analyze",
    });

    // Demo visitors share one account: saving would show each of them the others' jobs.
    if (!isDemo) {
      await prisma.jobAnalysis.create({
        data: {
          userId,
          resumeId: resume.id,
          jobTitle: data.jobTitle,
          company: data.company,
          jobDescription: jd,
          matchScore: data.matchScore,
          analysisData: data,
        },
      });
    }

    return { success: true, data };
  } catch (error) {
    return toActionError(error, "The analysis failed. Please try again.");
  }
}
