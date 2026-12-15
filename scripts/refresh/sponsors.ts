import { canonicalWebsite, normaliseName } from "./normalise";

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

const SPORT_WORD =
  "cricket|afl|nrl|football|soccer|netball|rugby(?:\\s+league|\\s+union)?|tennis|basketball|hockey|swimming|golf|surf(?:\\s+life\\s+saving)?|athletics|gymnastics|bowls";
const REGION_WORD =
  "australia|australian|victoria|victorian|new south wales|nsw|queensland|qld|western australia|wa|south australia|sa|tasmania|tasmanian|tas|northern territory|nt|act|australian capital territory";

export function isUsableSponsorName(name: string | null | undefined): boolean {
  const cleaned = stripLinkBoilerplate(name);
  if (cleaned.length < 2 || cleaned.length > 100) return false;
  if (!/[a-zA-Z]/.test(cleaned)) return false;
  if (BOILERPLATE_NAMES.has(cleaned.toLowerCase())) return false;
  if (/^https?:\/\//i.test(cleaned) || /^www\./i.test(cleaned)) return false;
  if (sponsorJunkReason(cleaned, null)) return false;
  return true;
}

/** Alt text, sentences, and the club's own name are not sponsor companies. */
export function sponsorJunkReason(name: string, clubName: string | null | undefined): string | null {
  const cleaned = stripLinkBoilerplate(name);
  if (!cleaned) return null;
  if (/^logo\s+of\b/i.test(cleaned)) return "name starts with Logo of";
  if (/\b(logo|image|photo)\b/i.test(cleaned)) return "name contains logo, image, or photo";
  if (cleaned.endsWith(".") || cleaned.split(/\s+/).length > 6) return "name looks like a sentence";
  if (containsClubName(cleaned, clubName)) return "name contains the club name";
  return null;
}

export function isGoverningBodyOrProgram(name: string | null | undefined): boolean {
  const cleaned = stripLinkBoilerplate(name);
  if (!cleaned) return false;
  if (/^good sports$/i.test(cleaned)) return true;
  if (/^(afl|nrl|ffa)$/i.test(cleaned)) return true;
  if (/australian football league|national rugby league/i.test(cleaned)) return true;
  if (new RegExp(`^(?:the\\s+)?(?:australian\\s+)?(?:${SPORT_WORD})\\s+(?:${REGION_WORD})$`, "i").test(cleaned)) {
    return true;
  }
  if (new RegExp(`\\b(?:${SPORT_WORD})\\s+(?:association|league)\\b`, "i").test(cleaned)) return true;
  if (new RegExp(`\\b(?:association|league)\\s+of\\s+(?:${SPORT_WORD})\\b`, "i").test(cleaned)) return true;
  return false;
}

function containsClubName(sponsorName: string, clubName: string | null | undefined): boolean {
  if (!clubName) return false;
  const sponsor = normaliseName(sponsorName);
  const core = normaliseName(clubName)
    .replace(
      /\b(cricket|football|soccer|netball|rugby|tennis|basketball|hockey|swimming|golf|sports|sporting|club|clubs|association|cc|fc|afc|sc)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
  if (core.length < 4) return false;
  return sponsor.includes(core);
}

export interface SponsorDecision {
  action: "keep" | "exclude";
  name: string;
  website: string | null;
  reason?: string;
}

/**
 * Keep a company name, or explain why it must not become a Sponsor row.
 * Boilerplate such as "(opens new window)" may fall back to the domain.
 * Alt text, sentences, and governing bodies do not.
 */
export function decideSponsor(
  name: string | null | undefined,
  website?: string | null,
  clubName?: string | null,
): SponsorDecision {
  const site = canonicalWebsite(website);
  const stripped = stripLinkBoilerplate(name);
  if (stripped && isGoverningBodyOrProgram(stripped)) {
    return { action: "exclude", name: stripped, website: site, reason: "governing body or program" };
  }
  const junk = stripped ? sponsorJunkReason(stripped, clubName) : null;
  if (junk) return { action: "exclude", name: stripped, website: site, reason: junk };
  if (isUsableSponsorName(stripped)) return { action: "keep", name: stripped, website: site };
  const fromDomain = sponsorNameFromWebsite(site);
  if (fromDomain && isUsableSponsorName(fromDomain) && !isGoverningBodyOrProgram(fromDomain)) {
    return { action: "keep", name: fromDomain, website: site };
  }
  return { action: "exclude", name: stripped || name || "", website: site, reason: "name is boilerplate or too short" };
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
  clubName?: string | null,
): { name: string; website: string | null } | null {
  const decision = decideSponsor(name, website, clubName);
  if (decision.action !== "keep") return null;
  return { name: decision.name, website: decision.website };
}

export function isGoverningBodyWebsite(website: string | null | undefined): boolean {
  const canonical = canonicalWebsite(website);
  if (!canonical) return false;
  const host = new URL(canonical).hostname.replace(/^www\./, "");
  return GOVERNING_HOSTS.has(host);
}
