import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Fetches a public web page for the server. It refuses addresses inside
 * private networks (so nobody can use the app to reach internal services),
 * follows at most 3 redirects, checking each, and stops at 3 MB or 10 s.
 */
export async function fetchPublicPage(raw: string): Promise<{ html: string; finalUrl: string }> {
  let url = parseHttpUrl(raw);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicHost(url.hostname);
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Belegfit/1.0; personal job-fit checker)",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en,de;q=0.8,fr;q=0.6",
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("The page redirected without an address.");
      url = parseHttpUrl(new URL(loc, url).toString());
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 999) {
      throw new Error("This site blocks automatic reading. Copy the ad text from the page and paste it instead.");
    }
    if (!res.ok) throw new Error(`The page answered with error ${res.status}.`);
    const type = res.headers.get("content-type") ?? "";
    if (!/html|xml|text/i.test(type)) throw new Error("That link isn't a web page.");
    return { html: await readCapped(res, 3_000_000), finalUrl: url.toString() };
  }
  throw new Error("Too many redirects.");
}

function parseHttpUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("That doesn't look like a web address.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only http and https links can be read.");
  if (u.username || u.password) throw new Error("Links with a user name or password can't be read.");
  return u;
}

async function assertPublicHost(host: string) {
  const h = host.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(h)) throw new Error("That address isn't public.");
  const ips = isIP(h) ? [h] : (await lookup(h, { all: true }).catch(() => [])).map((a) => a.address);
  if (ips.length === 0) throw new Error("That site couldn't be found.");
  if (ips.some(isPrivateIp)) throw new Error("That address isn't public.");
}

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
    );
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("ff");
}

async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
