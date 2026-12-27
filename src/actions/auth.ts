"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import prisma from "@/lib/prisma";
import { DEMO_COOKIE } from "@/lib/supabase/middleware";
import { createClient } from "@/lib/supabase/server";
import { ActionResponse } from "@/types";
import { z } from "zod";

const credentials = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(200, "That password is too long."),
});

/**
 * Mirror the Supabase Auth user into our own `User` table.
 *
 * The two stores are independent: Supabase owns credentials, Postgres owns
 * application data. Any row with a `userId` foreign key fails to insert until
 * this row exists, so it is created at the first moment we hold a session.
 */
async function syncUserRow(id: string, email: string) {
  await prisma.user.upsert({
    where: { id },
    update: {},
    create: { id, email },
  });
}

export async function login(formData: FormData): Promise<ActionResponse> {
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0].message };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    return { success: false, error: error.message };
  }

  if (data.user) {
    try {
      await syncUserRow(data.user.id, data.user.email!);
    } catch (dbError) {
      console.error("[auth] user sync failed on login:", dbError);
      return {
        success: false,
        error: "Signed in, but the database is unreachable. Please try again shortly.",
      };
    }
  }

  (await cookies()).delete(DEMO_COOKIE);
  redirect("/dashboard");
}

export async function signup(formData: FormData): Promise<ActionResponse> {
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0].message };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp(parsed.data);

  if (error) {
    return { success: false, error: error.message };
  }

  // With email confirmation enabled, signUp returns a user but no session.
  // Redirecting to /dashboard would bounce straight back to /login with no
  // explanation, so say what actually needs to happen instead.
  if (!data.session) {
    return {
      success: true,
      data: {
        message:
          "Check your inbox to confirm your email address, then sign in.",
        requiresConfirmation: true,
      },
    };
  }

  if (data.user) {
    try {
      await syncUserRow(data.user.id, data.user.email!);
    } catch (dbError) {
      console.error("[auth] user sync failed on signup:", dbError);
      return {
        success: false,
        error: "Account created, but the database is unreachable. Try signing in shortly.",
      };
    }
  }

  (await cookies()).delete(DEMO_COOKIE);
  redirect("/dashboard");
}

/**
 * Open the shared, read-only demo account.
 *
 * Recruiters and first-time visitors will not create an account to look at a
 * portfolio project, so the entire product has to be reachable without one.
 * The demo user is flagged `isDemo`, which makes every write path refuse.
 */
export async function loginAsDemo(): Promise<ActionResponse> {
  const demo = await prisma.user
    .findFirst({ where: { isDemo: true }, select: { id: true } })
    .catch((error) => console.error("[auth] could not load the demo:", error));
  if (!demo) return { success: false, error: "The demo is temporarily unavailable." };

  // Someone signed in would otherwise be shown their own account as "the demo".
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });

  (await cookies()).set(DEMO_COOKIE, "1", { httpOnly: true, sameSite: "lax" });
  redirect("/dashboard");
}

export async function logout() {
  const supabase = await createClient();
  // The default would end this person's sessions on their other devices too.
  await supabase.auth.signOut({ scope: "local" });
  (await cookies()).delete(DEMO_COOKIE);
  redirect("/login");
}
