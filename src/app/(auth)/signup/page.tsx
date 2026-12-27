import { AuthForm } from "@/components/auth/auth-form";
import { BrandIcon } from "@/components/brand-icon";
import { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Create an account | Recut",
  description: "Sign up for Recut",
};

export default function SignupPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center py-12 sm:px-6 lg:px-8 bg-muted/30">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <Link href="/" className="mx-auto flex w-fit items-center gap-2 text-lg font-bold tracking-tight text-foreground">
          <BrandIcon />
          Recut
        </Link>
        <h2 className="mt-6 text-center text-3xl font-bold tracking-tight text-foreground">
          Create an account
        </h2>
        <p className="mt-2 text-center text-sm text-muted-foreground">
          Start optimizing your job applications
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-card py-8 px-4 shadow-sm sm:rounded-xl sm:px-10 border">
          <AuthForm mode="signup" />
        </div>
      </div>
    </div>
  );
}
