import { NextRequest, NextResponse } from "next/server";

import prisma from "@/lib/prisma";
import { getSessionUser } from "@/lib/auth";
import { tailoredResumeSchema } from "@/lib/schemas";
import {
  buildResumeDocx,
  buildResumePdf,
  resumeFileStem,
  type ResumeContact,
} from "@/lib/resume-document";

const MIME = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
} as const;

type Format = keyof typeof MIME;

/**
 * GET /api/export?id=<tailoredResumeId>&format=docx|pdf
 * GET /api/export?applicationId=<applicationId>&format=docx|pdf
 *
 * Renders a saved tailored resume, or the copy of one stored on an
 * application (which outlives the draft it came from), as a document.
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const draftId = searchParams.get("id");
  const applicationId = searchParams.get("applicationId");
  const format = (searchParams.get("format") ?? "pdf").toLowerCase();

  if (!draftId && !applicationId) {
    return NextResponse.json({ error: "Missing tailored resume id." }, { status: 400 });
  }
  if (format !== "docx" && format !== "pdf") {
    return NextResponse.json(
      { error: "Unsupported format. Use 'pdf' or 'docx'." },
      { status: 400 }
    );
  }

  // Both lookups are scoped to the signed-in user.
  const source = applicationId
    ? await prisma.application
        .findFirst({
          where: { id: applicationId, userId: user.id },
          select: { resumeSnapshot: true, user: true },
        })
        .then((a) => a && a.resumeSnapshot !== null && { data: a.resumeSnapshot, user: a.user })
    : await prisma.tailoredResume
        .findFirst({ where: { id: draftId!, userId: user.id }, include: { user: true } })
        .then((d) => d && { data: d.tailoredData, user: d.user });

  if (!source) {
    return NextResponse.json({ error: "Resume not found." }, { status: 404 });
  }
  const draft = { user: source.user };

  // Stored JSON is whatever the model produced when it was saved, so re-validate
  // rather than trusting the column's shape at render time.
  const parsed = tailoredResumeSchema.safeParse(source.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "This draft's data is incomplete and can't be exported." },
      { status: 422 }
    );
  }

  const contact: ResumeContact = {
    // Falls back to the local part of the email so the header is never blank;
    // the user can set a proper name in Settings.
    name: draft.user.name?.trim() || draft.user.email.split("@")[0],
    email: draft.user.email,
    phone: draft.user.phone,
    location: draft.user.location,
    linkedinUrl: draft.user.linkedinUrl,
    githubUrl: draft.user.githubUrl,
    websiteUrl: draft.user.websiteUrl,
  };

  const stem = resumeFileStem(contact, parsed.data);

  const body =
    format === "docx"
      ? await buildResumeDocx(parsed.data, contact)
      : buildResumePdf(parsed.data, contact);

  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": MIME[format as Format],
      "Content-Disposition": `attachment; filename="${stem}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
}
