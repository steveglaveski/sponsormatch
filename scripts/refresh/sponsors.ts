import { canonicalWebsite } from "./normalise";

const BOILERPLATE_PHRASES = [
  /\(\s*opens?(?:\s+in)?(?:\s+a)?\s+new\s+(?:window|tab)\s*\)/gi,
  /\bopens?(?:\s+in)?(?:\s+a)?\s+new\s+(?:window|tab)\b/gi,
  /\(\s*external(?:\s+link)?\s*\)/gi,
  /\bexternal\s+link\b/gi,
  /\bclick\s+here\b/gi,
  /\b(?:learn|read)\s+more\b/gi,
  /\bvisit\s+(?:their\s+|the\s+)?website\b/gi,
];

const BOILERPLATE_NAMES = new Set([
  "opens new window",
  "open in new window",
  "opens in a new window",
  "external link",
  "click here",
  "learn more",
  "read more",
  "logo",
  "image",
  "icon",
]);

const SKIP_DOMAIN_LABELS = new Set([
  "facebook",
  "instagram",
  "twitter",
  "linkedin",
  "youtube",
  "google",
  "x",
]);

/** National and state sport bodies. Club subdomains such as carlton.cricket.com.au stay. */
const GOVERNING_HOSTS = new Set([
  "cricket.com.au",
  "afl.com.au",
  "nrl.com.au",
  "rugby.com.au",
  "rugbyaustralia.com.au",
  "tennis.com.au",
  "tennisaustralia.com.au",
  "golf.org.au",
  "golfaustralia.org.au",
  "swimming.org.au",
  "netball.com.au",
  "netball.com",
  "hockey.org.au",
  "hockeyaustralia.org.au",
  "footballaustralia.com.au",
  "athletics.com.au",
  "athletics.org.au",
  "gymnastics.org.au",
  "surfingaustralia.com",
  "bowls.com.au",
  "basketball.net.au",
  "australia.basketball",
]);

export function stripLinkBoilerplate(name: string | null | undefined): string {
  if (!name) return "";
  let cleaned = name;
  for (const pattern of BOILERPLATE_PHRASES) {
    cleaned = cleaned.replace(pattern, " ");
  }
  return cleaned
    .replace(/[()[\]|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isUsableSponsorName(name: string | null | undefined): boolean {
  const cleaned = stripLinkBoilerplate(name);
  if (cleaned.length < 2 || cleaned.length > 100) return false;
  if (!/[a-zA-Z]/.test(cleaned)) return false;
  if (BOILERPLATE_NAMES.has(cleaned.toLowerCase())) return false;
  if (/^https?:\/\//i.test(cleaned) || /^www\./i.test(cleaned)) return false;
  return true;
}

export function sponsorNameFromWebsite(website: string | null | undefined): string | null {
  const canonical = canonicalWebsite(website);
  if (!canonical) return null;
  const label = new URL(canonical).hostname.split(".")[0] ?? "";
  if (label.length < 2 || SKIP_DOMAIN_LABELS.has(label)) return null;
  return label
    .replace(/[-_]/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Link text on cricket.com.au is often "(opens new window)".
 * Keep a real name when the boilerplate is only a suffix, otherwise use the domain.
 */
export function sanitiseSponsorIdentity(
  name: string | null | undefined,
  website?: string | null,
): { name: string; website: string | null } | null {
  const site = canonicalWebsite(website);
  const stripped = stripLinkBoilerplate(name);
  if (isUsableSponsorName(stripped)) return { name: stripped, website: site };
  const fromDomain = sponsorNameFromWebsite(site);
  if (!fromDomain || !isUsableSponsorName(fromDomain)) return null;
  return { name: fromDomain, website: site };
}

export function isGoverningBodyWebsite(website: string | null | undefined): boolean {
  const canonical = canonicalWebsite(website);
  if (!canonical) return false;
  const host = new URL(canonical).hostname.replace(/^www\./, "");
  return GOVERNING_HOSTS.has(host);
}
