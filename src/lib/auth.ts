import "server-only";

import { cookies } from "next/headers";

import { createClient } from "@/lib/supabase/server";
import { DEMO_COOKIE } from "@/lib/supabase/middleware";
import prisma from "@/lib/prisma";

/**
 * Thrown when there is no signed-in user. Every server action already wraps its
 * body in try/catch and returns `{ success: false, error }`, so throwing here
 * needs no extra handling at the call sites.
 */
export class AuthError extends Error {
  constructor(message = "Unauthorized. Please sign in again.") {
    super(message);
    this.name = "AuthError";
  }
}

/** Thrown when a demo account attempts a write. */
export class DemoError extends Error {
  constructor(message = "This is switched off in the read-only demo. Sign up free to try it.") {
    super(message);
    this.name = "DemoError";
  }
}

/**
 * The signed-in user, the demo account for a visitor who opened the demo, or null.
 *
 * Demo visitors get a plain cookie, not a Supabase session. A session is a real
 * login: with it, any visitor could change the shared password or, by signing
 * out, throw every other visitor out. The demo is public, so the cookie guards
 * nothing. A real login always wins over it.
 */
export async function getSessionUser(): Promise<{ id: string; email: string } | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) return { id: user.id, email: user.email! };

  if (!(await cookies()).has(DEMO_COOKIE)) return null;
  return prisma.user.findFirst({ where: { isDemo: true }, select: { id: true, email: true } });
}

/**
 * The signed-in user's id, guaranteeing a matching row exists in our own
 * `User` table first.
 *
 * Supabase Auth and our Postgres `User` table are separate stores: signing up
 * creates the former but not the latter, so any insert carrying a `userId`
 * foreign key fails until the row is synced.
 */
export async function requireSyncedUserId(): Promise<string> {
  const user = await getSessionUser();
  if (!user) throw new AuthError();

  await prisma.user.upsert({ where: { id: user.id }, update: {}, create: user });

  return user.id;
}

/** Like `requireSyncedUserId`, but rejects demo accounts. For write paths. */
export async function requireWritableUserId(): Promise<string> {
  const userId = await requireSyncedUserId();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isDemo: true },
  });
  if (user?.isDemo) throw new DemoError();
  return userId;
}

/** Full profile row for the signed-in user, created on first access. */
export async function requireUserProfile() {
  const user = await getSessionUser();
  if (!user) throw new AuthError();

  return prisma.user.upsert({ where: { id: user.id }, update: {}, create: user });
}
