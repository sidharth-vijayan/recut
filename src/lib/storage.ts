import type { SupabaseClient } from "@supabase/supabase-js";

/** Largest resume accepted. Checked in the browser and again on the server. */
export const MAX_UPLOAD_MB = 4;

/**
 * Delete uploaded files. Never fails the caller, whose rows are already gone:
 * anything left behind is logged by path, so it can be removed by hand.
 */
export async function removeResumeFiles(supabase: SupabaseClient, paths: string[]) {
  const { data, error } = await supabase.storage.from("resumes").remove(paths);
  // A storage rule that hides a file gives an empty list, not an error.
  if (error || data.length < paths.length) {
    console.warn("[storage] files left behind:", paths, error);
  }
}

/**
 * Resolve the in-bucket object path for a stored resume.
 *
 * Uploads save `storageData.path` (e.g. "<userId>/<uuid>.pdf"), but rows
 * written by earlier versions may hold a full public URL, so accept both.
 *
 * Lives here rather than in an action file because every export of a
 * `"use server"` module becomes a server action and has to be async — and both
 * `deleteResume` and `deleteAccount` need this synchronously.
 */
export function storagePathFromUrl(fileUrl: string): string | null {
  if (!fileUrl) return null;

  const marker = "/object/public/resumes/";
  const idx = fileUrl.indexOf(marker);
  if (idx !== -1) return decodeURIComponent(fileUrl.slice(idx + marker.length));

  // Already a bare path; anything else (an unrecognised URL) is not ours.
  return fileUrl.startsWith("http") ? null : fileUrl;
}
