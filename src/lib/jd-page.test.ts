import { describe, expect, it } from "vitest";

import { htmlToText, isBlockedAddress } from "./jd-page";

/** The address the way the importer sees it, after `new URL` has rewritten it. */
const blocked = (url: string) =>
  isBlockedAddress(new URL(url).hostname.replace(/^\[|\]$/g, ""));

describe("isBlockedAddress", () => {
  it.each([
    "http://127.0.0.1",
    "http://0x7f.1",
    "http://10.1.2.3",
    "http://172.20.0.1",
    "http://192.168.1.1",
    "http://169.254.169.254",
    "http://[::1]",
    "http://[fd00::1]",
    "http://[fe80::1]",
    // The same private IPv4 addresses, written as IPv6.
    "http://[::ffff:127.0.0.1]",
    "http://[::ffff:169.254.169.254]",
    "http://[64:ff9b::7f00:1]",
  ])("blocks %s", (url) => expect(blocked(url)).toBe(true));

  it.each(["http://1.1.1.1", "http://172.32.0.1", "http://[2606:4700:4700::1111]"])(
    "allows %s",
    (url) => expect(blocked(url)).toBe(false)
  );
});

describe("htmlToText", () => {
  it("keeps the words and drops the markup", () => {
    const page = `<style>p{}</style><h1>Backend&nbsp;Engineer</h1><SCRIPT>track("<p>")</SCRIPT >
      <ul><li class="a">Node.js &amp; SQL</li><li>1+ years</li></ul>`;
    expect(htmlToText(page)).toBe("Backend Engineer\n\n• Node.js & SQL\n• 1+ years");
  });

  it.each(["<", "<li ", "<script>", "<style"])("is quick on a page of %j", (piece) => {
    const page = piece.repeat(100_000 / piece.length);
    const start = performance.now();
    htmlToText(page);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
