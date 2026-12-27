"use server";

import crypto from "crypto";

import { revalidatePath } from "next/cache";

import { ActionResponse } from "@/types";
import prisma from "@/lib/prisma";
import { createClient } from "@/lib/supabase/server";
import { requireWritableUserId } from "@/lib/auth";
import { isDocxTooLarge } from "@/lib/docx-size";
import { toActionError } from "@/lib/errors";
import { uuidInput } from "@/lib/schemas";
import { MAX_UPLOAD_MB, removeResumeFiles } from "@/lib/storage";

/** Longest resume text we keep, uploaded or edited. */
const MAX_TEXT_LENGTH = 100_000;

const PDF_MIME = "application/pdf";
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * The parsers load here, not at the top of the file. pdf.js needs native parts
 * that a serverless build can leave out, and while they were missing a top-level
 * import broke every action on the same page, Sign Out included.
 */
async function extractText(buffer: Buffer, isPdf: boolean): Promise<string> {
  if (!isPdf) {
    const { default: mammoth } = await import("mammoth");
    return (await mammoth.extractRawText({ buffer })).value;
  }

  // Must come first: it brings those native parts, and pdf.js looks for them.
  await import("pdf-parse/worker");
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    // By default every page ends in "-- 1 of 2 --", so a scan never looked empty.
    return (await parser.getText({ pageJoiner: "" })).text;
  } finally {
    // Always release the parser, including when getText throws, or the
    // worker leaks for the lifetime of the server process.
    await parser.destroy();
  }
}

export async function uploadAndParseResume(
  formData: FormData
): Promise<ActionResponse<{ text: string; resumeId: string }>> {
  try {
    const userId = await requireWritableUserId();
    const supabase = await createClient();

    const file = formData.get("resume") as File | null;
    if (!file) return { success: false, error: "No file provided." };

    if (file.size === 0) {
      return { success: false, error: "That file is empty." };
    }
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      return { success: false, error: `Please upload a resume under ${MAX_UPLOAD_MB} MB.` };
    }

    // `file.type` is set by the browser and is not trustworthy on its own, so
    // the extension has to agree with it before we hand the bytes to a parser.
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const isPdf = file.type === PDF_MIME && extension === "pdf";
    const isDocx = file.type === DOCX_MIME && extension === "docx";

    if (!isPdf && !isDocx) {
      return {
        success: false,
        error: "Unsupported file format. Please upload a PDF or DOCX file.",
      };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const tooLong = "That file holds far more than a resume. Please upload a shorter one.";
    if (isDocx && (await isDocxTooLarge(buffer))) return { success: false, error: tooLong };

    // Some PDFs give text with NUL characters in it, which Postgres refuses.
    const parsedText = (await extractText(buffer, isPdf)).replaceAll("\0", "");
    if (parsedText.length > MAX_TEXT_LENGTH) return { success: false, error: tooLong };

    if (!parsedText.trim()) {
      return {
        success: false,
        error:
          "Could not extract any text from that file — it may be a scanned image. Try exporting a text-based PDF.",
      };
    }

    const fileName = `${userId}/${crypto.randomUUID()}.${extension}`;

    const { data: storageData, error: storageError } = await supabase.storage
      .from("resumes")
      .upload(fileName, file, { upsert: false, contentType: file.type });

    if (storageError) {
      console.error("[resume] storage upload failed:", storageError);
      return { success: false, error: "Could not store that file. Please try again." };
    }

    // First resume becomes the default, so Overview has something to analyze
    // against without the user having to pick one.
    const existing = await prisma.resume.count({ where: { userId } });

    const resume = await prisma.resume
      .create({
        data: {
          userId,
          originalName: file.name,
          fileUrl: storageData.path,
          parsedText,
          isDefault: existing === 0,
        },
        select: { id: true },
      })
      .catch(async (error) => {
        // Without its row nothing would ever delete this file.
        await removeResumeFiles(supabase, [storageData.path]);
        throw error;
      });

    revalidatePath("/dashboard/resumes");
    revalidatePath("/dashboard");

    return { success: true, data: { text: parsedText, resumeId: resume.id } };
  } catch (error) {
    return toActionError(error, "Failed to parse that resume.");
  }
}

export async function updateResumeText(
  resumeId: string,
  parsedText: string
): Promise<ActionResponse> {
  try {
    const userId = await requireWritableUserId();
    const id = uuidInput.parse(resumeId);

    if (!parsedText.trim()) {
      return { success: false, error: "Resume text cannot be empty." };
    }
    if (parsedText.length > MAX_TEXT_LENGTH) {
      return { success: false, error: "That resume text is too long." };
    }

    const { count } = await prisma.resume.updateMany({
      where: { id, userId },
      data: { parsedText },
    });
    if (count === 0) return { success: false, error: "Resume not found." };

    revalidatePath("/dashboard/resumes");
    revalidatePath("/dashboard");
    return { success: true };
  } catch (error) {
    return toActionError(error, "Could not save your changes.");
  }
}
