import { Readable } from "node:stream";

import JSZip from "jszip";

/**
 * True when a .docx unpacks to more than 10 MB.
 *
 * mammoth's working copy is about 70 times the size of the XML inside, so a
 * 322 KB file that unpacked to 100 MB used up the server's memory. The sizes
 * written in the file can lie, so this unpacks it, stopping at the limit.
 */
export async function isDocxTooLarge(docx: Buffer): Promise<boolean> {
  let size = 0;
  for (const part of Object.values((await JSZip.loadAsync(docx)).files)) {
    // jszip's own streams are too old for `for await`, hence the wrap.
    for await (const chunk of new Readable().wrap(part.nodeStream())) {
      size += chunk.length;
      if (size > 10_000_000) return true;
    }
  }
  return false;
}
