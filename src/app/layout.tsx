import type { Metadata } from "next";
import { Geist_Mono, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toaster";
import { Analytics } from "@vercel/analytics/next";

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const plex = IBM_Plex_Sans({ variable: "--font-plex", subsets: ["latin"] });

export const metadata: Metadata = {
  // The public address, not VERCEL_URL: that one is the deployment's own, behind
  // a Vercel login, so link previews could not load the picture.
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000"
  ),
  // Describes what the product does. It is not a job board, does not match you
  // to openings, and cannot promise an outcome — so the copy does not say so.
  title: "Recut | Tailor your resume to every job",
  description:
    "Keep every role, project and skill in one Vault, then re-cut it for each job description. Free, with a daily AI limit.",
  openGraph: {
    title: "Recut",
    description:
      "Write your experience once. Tailor it to every job, and track where it went.",
    // Resolved against metadataBase, so this follows the actual deployment
    // rather than asserting a domain that may not be live.
    url: "/",
    siteName: "Recut",
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Recut | Tailor your resume to every job",
    description:
      "One Vault of your experience, re-cut per job description. Free, with a daily AI limit.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // The font variables go on <html>, not <body>: globals.css sets
    // `html { font-family: var(--font-sans) }`, and a variable defined lower
    // down is invisible there — the whole site fell back to Times New Roman.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${plex.variable} ${geistMono.variable}`}
    >
      <body className="antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <Toaster />
          <Analytics />
        </ThemeProvider>
      </body>
    </html>
  );
}
