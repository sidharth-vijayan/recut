import JSZip from "jszip";
import { expect, it } from "vitest";

import { isDocxTooLarge } from "./docx-size";

const docx = (xml: string) =>
  new JSZip()
    .file("word/document.xml", xml)
    .generateAsync({ type: "nodebuffer", compression: "DEFLATE" });

it("refuses a small file that unpacks to something huge", async () => {
  const bomb = await docx("<w:t>x</w:t>".repeat(1_000_000));
  expect(bomb.length).toBeLessThan(100_000);
  expect(await isDocxTooLarge(bomb)).toBe(true);
});

it("accepts a normal document", async () => {
  expect(await isDocxTooLarge(await docx("<w:t>My resume</w:t>".repeat(500)))).toBe(false);
});
