import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

import type { ActionResponse } from "@/types"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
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
