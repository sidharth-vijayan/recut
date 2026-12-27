import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

import type { ActionResponse } from "@/types"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** "Backend Engineer at Acme", or only the title when the posting named no company. */
export function jobLabel(jobTitle: string, company: string): string {
  return company.trim() ? `${jobTitle} at ${company}` : jobTitle;
}

/** "27 Dec 2026". Fixed locale and zone, so server and browser print the same text. */
export function formatDate(date: string | Date): string {
  return new Date(date).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Wrap server actions called from the browser. Actions return their own errors,
 * but the call itself fails when the connection drops or a new version was
 * deployed while the tab was open, and the screen would then wait forever.
 * Not for actions that redirect (login, logout): a redirect arrives as a failure.
 */
export function orError<T>(call: Promise<ActionResponse<T>>): Promise<ActionResponse<T>> {
  return call.catch(() => ({
    success: false,
    error: "Could not reach Recut. Try again, and reload the page if it keeps happening.",
  }))
}
