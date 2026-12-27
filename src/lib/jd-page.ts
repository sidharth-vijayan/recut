import net from "node:net";

/** True for anything that isn't a publicly routable unicast address. */
export function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || // "this network"
      a === 10 || // private
      a === 127 || // loopback
      (a === 169 && b === 254) || // link-local, incl. cloud metadata
      (a === 172 && b >= 16 && b <= 31) || // private
      (a === 192 && b === 168) || // private
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      a >= 224 // multicast + reserved
    );
  }

  // Public IPv6 is 2000::/3. The rest is loopback, private, link-local, or an IPv4
  // address in disguise: `new URL` turns ::ffff:127.0.0.1 into ::ffff:7f00:1.
  return !/^[23][\da-f]{3}:/i.test(ip);
}

/**
 * Strip markup and collapse whitespace into readable text.
 *
 * The page is hostile input. Each tag pattern also matches when the tag never
 * closes, so none is retried from every "<": 100 KB of "<" used to take 11s.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<\/(p|div|li|br|h[1-6]|tr)>/gi, "\n")
    .replace(/<li\b[^>]*>?/gi, "• ")
    .replace(/<[^>]*>?/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}
