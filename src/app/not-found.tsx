import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-bold tracking-tight text-foreground">
        There is nothing at this address
      </h1>
      <p className="max-w-md text-muted-foreground">
        The link may be mistyped, or its owner has stopped sharing it.
      </p>
      <Link href="/" className={buttonVariants()}>
        Go to Recut
      </Link>
    </main>
  );
}
