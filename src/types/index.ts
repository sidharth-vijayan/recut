export type ActionResponse<T = unknown> = {
  success: boolean;
  data?: T;
  error?: string;
};

export type ApplicationStatus = "applied" | "interview" | "offer" | "rejected" | "saved";

export interface Application {
  id: string;
  jobTitle: string;
  company: string;
  status: ApplicationStatus;
  matchScore?: number;
  appliedAt: string; // ISO date string
  notes?: string;
  jobDescription?: string;
  /** Source draft of the attached resume; may no longer exist. */
  tailoredResumeId?: string;
  /** Present exactly when a resume copy is stored on the application. */
  resumeLabel?: string;
  /** Name of a resume file made outside Recut, as the user typed it. */
  resumeName?: string;
}
