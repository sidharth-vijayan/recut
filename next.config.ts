import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["pdf-parse", "pdfjs-dist"],
  // Read from disk by src/lib/resume-document.ts.
  outputFileTracingIncludes: { "/api/export": ["./src/lib/fonts/*"] },
  // The default is 1 MB, which refused most resumes with a photo in them. Vercel
  // itself stops at 4.5 MB. Keep this above MAX_UPLOAD_MB in src/lib/storage.ts.
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
};

export default nextConfig;
