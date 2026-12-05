/**
 * Where the agents' browser may go, and how it introduces itself. Web pages on the internet only: http or https, never
 * an address on this computer or its network, never one with a name and password in it. Pure, so it's tested alone.
 */

/** The longest address it takes. */
const MAX_URL = 2_048;

export type Checked = { ok: true; url: string } | { ok: false; why: string };

/** Schemes that never open here, written without the two slashes ("mailto:x"). */
const OTHER_SCHEME = /^(javascript|data|file|about|blob|mailto|tel|sms|chrome|chrome-extension|view-source|vbscript|ws|wss|ftp|filesystem|intent|devtools|electron):/i;

/** An address on this computer or its network: a name without a dot, a local name, or a private or reserved IP. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || /\.(localhost|local|internal|lan|home|corp|intranet|home\.arpa)$/.test(h)) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return privateV4(Number(v4[1]), Number(v4[2]));
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    // Unique-local (fc00::/7), link-local and the old site-local (fe80::/9), and multicast (ff00::/8).
    if (/^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89a-f][0-9a-f]?:/.test(h) || /^ff[0-9a-f]{0,2}:/.test(h)) return true;
    // An IPv4 address carried in IPv6: mapped (::ffff:), the old compatible form (::), or NAT64's (64:ff9b::), in
    // hex (::ffff:7f00:1 is 127.0.0.1) or dotted (::ffff:127.0.0.1).
    const dotted = h.match(/^(?:::(?:ffff:)?|64:ff9b::)(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (dotted) return privateV4(Number(dotted[1]), Number(dotted[2]));
    const hex = h.match(/^(?:::(?:ffff:)?|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) return privateV4(parseInt(hex[1], 16) >> 8, parseInt(hex[1], 16) & 255);
    return false;
  }
  return !h.includes(".");
}

function privateV4(a: number, b: number): boolean {
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** "example.com/news" is https://example.com/news; anything that isn't a web page on the internet is turned away. */
export function checkUrl(raw: unknown): Checked {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return { ok: false, why: "Give the page's address." };
  if (s.length > MAX_URL) return { ok: false, why: "That address is too long." };
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
  if (!hasScheme && OTHER_SCHEME.test(s)) return { ok: false, why: "Only web pages (http or https) open here." };
  let u: URL;
  try {
    u = new URL(hasScheme ? s : `https://${s}`);
  } catch {
    return { ok: false, why: "That isn't a web address." };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, why: "Only web pages (http or https) open here." };
  if (u.username || u.password) return { ok: false, why: "Addresses with a name or password in them don't open here." };
  if (isLocalHost(u.hostname)) return { ok: false, why: "That's an address on this computer or its network, which the browser doesn't open." };
  return { ok: true, url: u.toString() };
}

/** The search the agents are told to use: what's typed into it goes to the search engine, nowhere else. */
const SEARCH = new Set(["html.duckduckgo.com", "duckduckgo.com", "www.duckduckgo.com"]);

/**
 * Why opening an address could carry something an agent read out to the site, or null when it can't: words after a
 * "?" or "#", or a long run of letters and digits in the path (how data hides in an address). A search on the search
 * engine the agents are given is fine. For a checked address (checkUrl).
 */
export function carriesData(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "It isn't a web address.";
  }
  if (SEARCH.has(u.hostname.toLowerCase()) && /^\/(html\/?)?$/.test(u.pathname) && u.hash.length <= 1) return null;
  if (u.search.length > 1) return "The address carries words after its \"?\".";
  if (u.hash.length > 1) return "The address carries words after its \"#\".";
  if (u.pathname.split("/").some((part) => part.length >= 32 && /^[A-Za-z0-9+=_.%~]+$/.test(part) && !/^[a-z.]+$/.test(part))) {
    return "The address carries a long code in its path.";
  }
  return null;
}

/** Google's sign-in, which opens in the person's own browser instead. */
export function isGoogleSignIn(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase() === "accounts.google.com";
  } catch {
    return false;
  }
}

/**
 * A request the browser may make: web addresses off this computer and its network, a page's own data: and blob:, and
 * (never as the page itself) the browser's own PDF viewer, which Chromium keeps every web page away from.
 */
export function mayRequest(url: string, page = false): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "data:" || u.protocol === "blob:") return true;
  if (u.protocol === "chrome:" || u.protocol === "chrome-extension:") return !page;
  if (!/^(https?|wss?):$/.test(u.protocol)) return false;
  return !u.username && !u.password && !isLocalHost(u.hostname);
}

/** A page's place, as people say it: the host without www. */
export function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * One user agent, the same every time: the plain one of the Chrome this browser is built on, for this kind of
 * computer, without the app's own name in it.
 */
export function userAgent(chrome = process.versions.chrome ?? "140.0.0.0", platform: string = process.platform): string {
  const major = chrome.split(".")[0];
  const os = platform === "darwin" ? "Macintosh; Intel Mac OS X 10_15_7" : platform === "win32" ? "Windows NT 10.0; Win64; x64" : "X11; Linux x86_64";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}
