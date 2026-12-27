import { getResumes } from "@/actions/resumes";
import { getOverviewStats } from "@/actions/stats";
import {
  OnboardingChecklist,
  OverviewClient,
} from "@/components/dashboard/overview-client";

export const metadata = {
  title: "Overview · Recut",
};

export default async function DashboardPage() {
  const [resumesResult, statsResult] = await Promise.all([
    getResumes(),
    getOverviewStats(),
  ]);

  // An empty list here would greet an existing user as a new one.
  if (!resumesResult.success) throw new Error(resumesResult.error);
  const stats = statsResult.success ? statsResult.data : undefined;

  return (
    <div className="space-y-6">
      {stats && (
        <OnboardingChecklist
          hasResume={stats.resumeCount > 0}
          vaultCount={stats.vaultCount}
          hasAnalysis={stats.analysisCount > 0}
        />
      )}

      <OverviewClient resumes={resumesResult.data ?? []} />
    </div>
  );
}
