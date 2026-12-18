import { getApplications } from "@/actions/application";
import { getTailoredResumes } from "@/actions/tailored";
import { ApplicationsClient } from "@/components/dashboard/applications-client";

export default async function ApplicationsPage() {
  const [res, drafts] = await Promise.all([getApplications(), getTailoredResumes()]);
  const applications = res.success ? (res.data || []) : [];

  // Choices for "Resume sent" in the add/edit form.
  const resumeOptions = (drafts.success ? drafts.data ?? [] : []).map((d) => ({
    id: d.id,
    label: `${d.jobTitle} at ${d.company} · ${new Date(d.createdAt).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    })}`,
  }));

  return (
    <ApplicationsClient
      initialApplications={applications}
      resumeOptions={resumeOptions}
    />
  );
}
