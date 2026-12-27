import { expect, it, vi } from "vitest";

const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireWritableUserId: async () => "user" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ storage: { from: () => ({ upload }) } }),
}));
vi.mock("@/lib/prisma", () => ({
  default: { resume: { count: async () => 0, create: async () => ({ id: "resume" }) } },
}));

import { uploadAndParseResume } from "@/actions/resume";

/** The smallest PDF with one page per entry. An empty entry is a page with nothing to read. */
function pdf(...pages: string[]) {
  const ids = pages.map((_, i) => 4 + i * 2);
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${ids.map((id) => `${id} 0 R`).join(" ")}]/Count ${ids.length}>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ...pages.flatMap((text, i) => {
      const draw = text && `BT /F 12 Tf 20 100 Td (${text}) Tj ET`;
      return [
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Resources<</Font<</F 3 0 R>>>>/Contents ${ids[i] + 1} 0 R>>`,
        `<</Length ${draw.length}>>stream\n${draw}\nendstream`,
      ];
    }),
  ];
  const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("");
  const form = new FormData();
  form.append(
    "resume",
    new File([`%PDF-1.4\n${body}trailer\n<</Root 1 0 R>>\n%%EOF\n`], "cv.pdf", { type: "application/pdf" })
  );
  return form;
}

it("reads a PDF, and refuses a scan instead of storing an empty resume", async () => {
  const read = await uploadAndParseResume(pdf("Built the billing API", "Pune"));
  expect(read.data?.text.trim()).toBe("Built the billing API\n\nPune");
  expect(upload).toHaveBeenCalledTimes(1);

  const scan = await uploadAndParseResume(pdf("", ""));
  expect(scan.error).toMatch(/scanned image/);
  expect(upload).toHaveBeenCalledTimes(1);
});
