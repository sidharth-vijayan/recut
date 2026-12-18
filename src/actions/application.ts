"use server";

import { revalidatePath } from "next/cache";

import { Prisma } from "@prisma/client";

import prisma from "@/lib/prisma";
import { ActionResponse, ApplicationStatus, Application } from "@/types";
import { requireSyncedUserId, requireWritableUserId } from "@/lib/auth";
import { toActionError } from "@/lib/errors";
import { applicationInput, applicationStatusInput, uuidInput } from "@/lib/schemas";

type ApplicationRow = {
  id: string;
  jobTitle: string;
  company: string;
  status: string;
  matchScore: number | null;
  appliedAt: Date;
  notes: string | null;
  jobDescription: string | null;
  tailoredResumeId: string | null;
  resumeLabel: string | null;
  resumeName: string | null;
};

function toApplication(app: ApplicationRow): Application {
  return {
    id: app.id,
    jobTitle: app.jobTitle,
    company: app.company,
    status: app.status as ApplicationStatus,
    matchScore: app.matchScore ?? undefined,
    appliedAt: app.appliedAt.toISOString(),
    notes: app.notes ?? undefined,
    jobDescription: app.jobDescription ?? undefined,
    tailoredResumeId: app.tailoredResumeId ?? undefined,
    resumeLabel: app.resumeLabel ?? undefined,
    resumeName: app.resumeName ?? undefined,
  };
}

/** Never sent to the list view — it is a whole resume per row. */
const withoutSnapshot = { resumeSnapshot: true } as const;

/**
 * The columns that attach a resume copy to an application, or detach it.
 * Returns null when the draft isn't this user's (or doesn't exist).
 */
async function resumeColumns(userId: string, draftId: string | null) {
  if (draftId === null) {
    return { tailoredResumeId: null, resumeLabel: null, resumeSnapshot: Prisma.DbNull };
  }
  const draft = await prisma.tailoredResume.findFirst({
    where: { id: draftId, userId },
    select: { id: true, jobTitle: true, company: true, createdAt: true, tailoredData: true },
  });
  if (!draft) return null;

  const made = draft.createdAt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return {
    tailoredResumeId: draft.id,
    resumeLabel: `${draft.jobTitle} at ${draft.company} · ${made}`,
    resumeSnapshot: draft.tailoredData as Prisma.InputJsonValue,
  };
}

export async function getApplications(): Promise<ActionResponse<Application[]>> {
  try {
    const userId = await requireSyncedUserId();

    const apps = await prisma.application.findMany({
      where: { userId },
      orderBy: { appliedAt: "desc" },
      omit: withoutSnapshot,
    });

    return { success: true, data: apps.map(toApplication) };
  } catch (error) {
    return toActionError(error, "Could not load your applications.");
  }
}

export async function createApplication(
  data: Omit<Application, "id">
): Promise<ActionResponse<Application>> {
  try {
    const userId = await requireWritableUserId();
    const input = applicationInput.parse(data);

    const resume = input.tailoredResumeId
      ? await resumeColumns(userId, input.tailoredResumeId)
      : {};
    if (!resume) return { success: false, error: "That tailored resume wasn't found." };

    const app = await prisma.application.create({
      omit: withoutSnapshot,
      data: {
        userId,
        jobTitle: input.jobTitle,
        company: input.company,
        status: input.status,
        matchScore: input.matchScore ?? null,
        jobDescription: input.jobDescription ?? null,
        // An absent or unparseable date falls back to now rather than writing
        // an Invalid Date, which Postgres rejects outright.
        appliedAt: parseDate(input.appliedAt),
        notes: input.notes ?? null,
        resumeName: input.resumeName || null,
        ...resume,
      },
    });

    revalidatePath("/dashboard/applications");
    return { success: true, data: toApplication(app) };
  } catch (error) {
    return toActionError(error, "Could not save that application.");
  }
}

function parseDate(value?: string): Date {
  if (!value) return new Date();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export async function updateApplicationStatus(
  id: string,
  status: ApplicationStatus
): Promise<ActionResponse> {
  try {
    const userId = await requireWritableUserId();
    const appId = uuidInput.parse(id);
    const nextStatus = applicationStatusInput.parse(status);

    const { count } = await prisma.application.updateMany({
      where: { id: appId, userId },
      data: { status: nextStatus },
    });
    if (count === 0) return { success: false, error: "Application not found." };

    revalidatePath("/dashboard/applications");
    return { success: true };
  } catch (error) {
    return toActionError(error, "Could not update that application.");
  }
}

export async function updateApplicationDetails(
  id: string,
  // tailoredResumeId: null detaches the stored resume copy.
  data: Partial<Omit<Application, "id" | "tailoredResumeId" | "notes" | "resumeName">> & {
    tailoredResumeId?: string | null;
    notes?: string | null;
    resumeName?: string | null;
  }
): Promise<ActionResponse<Application>> {
  try {
    const userId = await requireWritableUserId();
    const appId = uuidInput.parse(id);
    const input = applicationInput.partial().parse(data);

    // Only re-copy when the choice changed: the same id may point at a draft
    // that has since been deleted, and the stored copy must survive that.
    let resume = {};
    if (input.tailoredResumeId !== undefined) {
      const current = await prisma.application.findFirst({
        where: { id: appId, userId },
        select: { tailoredResumeId: true },
      });
      if (!current) return { success: false, error: "Application not found." };
      if (current.tailoredResumeId !== input.tailoredResumeId) {
        const columns = await resumeColumns(userId, input.tailoredResumeId);
        if (!columns) return { success: false, error: "That tailored resume wasn't found." };
        resume = columns;
      }
    }

    const { count } = await prisma.application.updateMany({
      where: { id: appId, userId },
      data: {
        jobTitle: input.jobTitle,
        company: input.company,
        status: input.status,
        appliedAt: input.appliedAt ? parseDate(input.appliedAt) : undefined,
        // undefined leaves a field as it is; null clears it.
        notes: input.notes,
        resumeName: input.resumeName,
        ...resume,
      },
    });
    if (count === 0) return { success: false, error: "Application not found." };

    const updated = await prisma.application.findUniqueOrThrow({
      where: { id: appId },
      omit: withoutSnapshot,
    });

    revalidatePath("/dashboard/applications");
    return { success: true, data: toApplication(updated) };
  } catch (error) {
    return toActionError(error, "Could not update that application.");
  }
}

export async function deleteApplication(id: string): Promise<ActionResponse> {
  try {
    const userId = await requireWritableUserId();
    const appId = uuidInput.parse(id);

    const { count } = await prisma.application.deleteMany({
      where: { id: appId, userId },
    });
    if (count === 0) return { success: false, error: "Application not found." };

    revalidatePath("/dashboard/applications");
    return { success: true };
  } catch (error) {
    return toActionError(error, "Could not delete that application.");
  }
}
