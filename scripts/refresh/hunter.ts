import { planIndustry } from "./match";
import { blankToNull, canonicalWebsite } from "./normalise";
import type { ExistingSponsor, PlannedWrite } from "./types";

/**
 * Hunter domain search, matching src/services/contact-discovery.ts:
 * domain search when a website is known, otherwise company search.
 * Marketing, executive, sales, then management are preferred.
 * Emails are not guessed and the verifier is not called.
 */

const PRIORITY_DEPARTMENTS = ["marketing", "executive", "sales", "management"];

export interface HunterEmail {
  value?: string;
  first_name?: string;
  last_name?: string;
  position?: string;
  department?: string;
  confidence?: number;
  verification?: { status?: string };
}

export interface HunterContact {
  email: string;
  contactName: string | null;
  contactRole: string | null;
  confidence: "high" | "medium" | "low";
  verified: boolean;
  industry: string | null;
  domain: string | null;
}

export interface HunterBudget {
  remaining: number;
}

export function sortHunterEmails(emails: HunterEmail[]): HunterEmail[] {
  return [...emails].sort((a, b) => {
    const indexA = PRIORITY_DEPARTMENTS.indexOf((a.department || "").toLowerCase());
    const indexB = PRIORITY_DEPARTMENTS.indexOf((b.department || "").toLowerCase());
    if (indexA !== -1 && indexB !== -1) return indexA - indexB;
    if (indexA !== -1) return -1;
    if (indexB !== -1) return 1;
    return (b.confidence || 0) - (a.confidence || 0);
  });
}

export function confidenceOf(score: number | undefined): "high" | "medium" | "low" {
  if ((score ?? 0) > 80) return "high";
  if ((score ?? 0) > 50) return "medium";
  return "low";
}

export function parseHunterBody(body: unknown): HunterContact | null {
  const data = asRecord(asRecord(body).data);
  const emails = Array.isArray(data.emails) ? (data.emails as HunterEmail[]) : [];
  const industry = typeof data.industry === "string" && data.industry.trim() ? data.industry.trim() : null;
  const domain = typeof data.domain === "string" && data.domain.trim() ? data.domain.trim() : null;
  const sorted = sortHunterEmails(emails);
  const chosen = sorted.find((email) => {
    const confidence = confidenceOf(email.confidence);
    return Boolean(email.value) && (confidence === "high" || confidence === "medium");
  });
  if (!chosen?.value) {
    if (!industry && !domain) return null;
    return {
      email: "",
      contactName: null,
      contactRole: null,
      confidence: "low",
      verified: false,
      industry,
      domain,
    };
  }
  const contactName = [chosen.first_name, chosen.last_name].filter(Boolean).join(" ") || null;
  return {
    email: chosen.value.toLowerCase(),
    contactName,
    contactRole: chosen.position?.trim() || null,
    confidence: confidenceOf(chosen.confidence),
    verified: chosen.verification?.status === "valid",
    industry,
    domain,
  };
}

export function planHunterUpdate(
  sponsor: ExistingSponsor,
  contact: HunterContact | null,
  now: string,
): PlannedWrite | null {
  if (!contact) return null;
  const set: PlannedWrite["sponsor"] = {};
  const fields: PlannedWrite["fields"] = [];
  const notes: string[] = [];

  if (contact.email && !blankToNull(sponsor.contactEmail)) {
    set.contactEmail = contact.email;
    fields.push({ field: "contactEmail", from: sponsor.contactEmail, to: contact.email });
    if (contact.contactName && !blankToNull(sponsor.contactName)) {
      set.contactName = contact.contactName;
      fields.push({ field: "contactName", from: sponsor.contactName, to: contact.contactName });
    }
    if (contact.contactRole && !blankToNull(sponsor.contactRole)) {
      set.contactRole = contact.contactRole;
      fields.push({ field: "contactRole", from: sponsor.contactRole, to: contact.contactRole });
    }
    set.emailVerified = contact.verified;
    set.lastVerified = now;
    fields.push({ field: "emailVerified", from: sponsor.emailVerified, to: contact.verified });
    fields.push({ field: "lastVerified", from: sponsor.lastVerified, to: now });
    notes.push(`Hunter ${contact.confidence} confidence.`);
  } else if (contact.email && blankToNull(sponsor.contactEmail)) {
    notes.push("Kept the existing contact email.");
  }

  const industry = planIndustry(sponsor.industry, contact.industry);
  if (industry && industry !== sponsor.industry) {
    set.industry = industry;
    fields.push({ field: "industry", from: sponsor.industry, to: industry });
  }

  if (!blankToNull(sponsor.website) && contact.domain) {
    const website = canonicalWebsite(contact.domain);
    if (website) {
      set.website = website;
      fields.push({ field: "website", from: sponsor.website, to: website });
    }
  }

  if (fields.length === 0) return null;
  return {
    entity: "sponsor",
    action: "update",
    id: sponsor.id,
    fields,
    flags: [],
    sponsor: set,
    planKey: sponsor.id,
    note: notes.join(" ") || "Hunter enrichment.",
  };
}

export async function lookupHunterContact(options: {
  companyName: string;
  website: string | null;
  apiKey: string;
  budget: HunterBudget;
  fetchImpl?: typeof fetch;
}): Promise<{ contact: HunterContact | null; calls: number; stopped: boolean; error?: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let calls = 0;
  let last: HunterContact | null = null;
  const website = canonicalWebsite(options.website);
  const searches: Array<{ kind: "domain" | "company"; value: string }> = [];
  if (website) {
    searches.push({ kind: "domain", value: new URL(website).hostname });
  }
  searches.push({ kind: "company", value: options.companyName });

  for (const search of searches) {
    if (last?.email) break;
    if (options.budget.remaining <= 0) {
      return { contact: last, calls, stopped: true };
    }
    options.budget.remaining -= 1;
    calls += 1;
    const url = hunterUrl(search.kind, search.value, options.apiKey);
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
      if (response.status === 401 || response.status === 403) {
        return { contact: last, calls, stopped: true, error: `Hunter rejected the API key (${response.status}).` };
      }
      if (response.status === 429) {
        return { contact: last, calls, stopped: true, error: "Hunter rate limit reached. Remaining sponsors were not looked up." };
      }
      if (!response.ok) {
        last = last ?? null;
        continue;
      }
      const parsed = parseHunterBody(await response.json());
      last = mergeHunter(last, parsed);
    } catch (error) {
      return {
        contact: last,
        calls,
        stopped: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return { contact: last, calls, stopped: false };
}

function mergeHunter(current: HunterContact | null, next: HunterContact | null): HunterContact | null {
  if (!next) return current;
  if (!current) return next;
  return {
    email: current.email || next.email,
    contactName: current.contactName || next.contactName,
    contactRole: current.contactRole || next.contactRole,
    confidence: current.email ? current.confidence : next.confidence,
    verified: current.email ? current.verified : next.verified,
    industry: current.industry || next.industry,
    domain: current.domain || next.domain,
  };
}

function hunterUrl(kind: "domain" | "company", value: string, apiKey: string): string {
  const url = new URL("https://api.hunter.io/v2/domain-search");
  if (kind === "domain") url.searchParams.set("domain", value);
  else url.searchParams.set("company", value);
  url.searchParams.set("api_key", apiKey);
  return url.toString();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}
