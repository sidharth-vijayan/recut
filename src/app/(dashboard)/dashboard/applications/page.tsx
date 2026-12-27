import { getApplications } from "@/actions/application";
import { getTailoredResumes } from "@/actions/tailored";
import { ApplicationsClient } from "@/components/dashboard/applications-client";
import { formatDate, jobLabel } from "@/lib/utils";

export const metadata = {
  title: "Applications · Recut",
};

export default async function ApplicationsPage() {
  const [res, drafts] = await Promise.all([getApplications(), getTailoredResumes()]);
  // Shown by error.tsx, so a failed load never looks like an empty tracker.
  if (!res.success) throw new Error(res.error);

  // Choices for "Resume sent" in the add/edit form.
  const resumeOptions = (drafts.success ? drafts.data ?? [] : []).map((d) => ({
    id: d.id,
    label: `${jobLabel(d.jobTitle, d.company)} · ${formatDate(d.createdAt)}`,
  }));

  return (
    <ApplicationsClient
      initialApplications={res.data ?? []}
      resumeOptions={resumeOptions}
    />
  );
}
