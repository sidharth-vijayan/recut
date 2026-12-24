/**
 * The resume ↔ job description analysis prompt.
 *
 * Lives outside the server action so `scripts/bench-ai.ts` measures exactly
 * the prompt users get, not a copy that drifts.
 */
export function buildAnalysisPrompt(resumeText: string, jobDescription: string): string {
  return `
    You are an expert ATS (Applicant Tracking System) and senior technical recruiter.
    Analyze the candidate's resume against the provided job description.

    Return ONLY a JSON object matching this exact schema:
    {
      "jobTitle": string, // the job title/role extracted from the job description (e.g., "Software Engineering Intern")
      "company": string, // the company name extracted from the job description, if missing use "Unknown"
      "matchScore": number, // an integer from 0 to 100 representing how well the resume matches the JD
      "summary": string, // a 2-sentence summary of the candidate's fit
      "missingSkills": string[], // top 5 critical skills missing from the resume
      "matchingSkills": string[], // top 5 critical skills present in both
      "actionableFeedback": [
        {
          "category": string, // e.g., "Experience", "Formatting", "Impact"
          "suggestion": string // specific advice to improve the resume
        }
      ]
    }

    --- RESUME ---
    ${resumeText.substring(0, 10000)}

    --- JOB DESCRIPTION ---
    ${jobDescription.substring(0, 10000)}
  `;
}
