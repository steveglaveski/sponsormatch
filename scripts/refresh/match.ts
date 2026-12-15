import { inferSportType } from "../../src/services/places";
import type { AustralianState } from "../../src/lib/constants";
import {
  blankToNull,
  canonicalWebsite,
  coordinatesClose,
  deriveAddressLocation,
  isAustralianCoordinate,
  normaliseName,
  normalisePostcode,
  normaliseState,
  phonesEquivalent,
  type DerivedAddress,
} from "./normalise";
import type {
  ClubSet,
  ExistingClub,
  ExistingLink,
  ExistingSponsor,
  FieldChange,
  LinkSet,
  NearbyHit,
  NormalisedPlace,
  PlannedWrite,
  RefreshSummary,
  SponsorSet,
} from "./types";

export function sportForPlace(name: string, types: string[], fallback: string | null): string | null {
  return inferSportType(name, types) ?? fallback;
}

export function clubLocation(club: Pick<ExistingClub, "state" | "suburb" | "postcode" | "address" | "latitude" | "longitude">): DerivedAddress {
  const derived = deriveAddressLocation(club.address, club.latitude, club.longitude);
  return {
    ...derived,
    state: normaliseState(club.state) ?? derived.state,
    suburb: blankToNull(club.suburb) ?? derived.suburb,
    postcode: normalisePostcode(club.postcode) ?? derived.postcode,
  };
}

export function selectPendingClubs(
  clubs: ExistingClub[],
  appliedIds: ReadonlySet<string>,
  filters: { states: string[] | null; sports: string[] | null; limit: number | null },
): ExistingClub[] {
  let rows = clubs.filter((club) => !appliedIds.has(club.id));
  rows = rows.filter((club) => deriveAddressLocation(club.address, club.latitude, club.longitude).country !== "non_au");
  if (filters.states?.length) {
    const want = new Set(filters.states);
    rows = rows.filter((club) => {
      const state = clubLocation(club).state;
      return state != null && want.has(state);
    });
  }
  if (filters.sports?.length) {
    const want = new Set(filters.sports);
    rows = rows.filter((club) => club.sport != null && want.has(club.sport));
  }
  rows.sort((a, b) => {
    const left = a.updatedAt ?? "";
    const right = b.updatedAt ?? "";
    if (left !== right) return left < right ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  });
  if (filters.limit != null) rows = rows.slice(0, filters.limit);
  return rows;
}

export type ClubMatch =
  | { kind: "place_id"; club: ExistingClub; note?: string }
  | { kind: "name_suburb"; club: ExistingClub; alternatePlaceId: string | null }
  | { kind: "ambiguous"; clubs: ExistingClub[] }
  | { kind: "new" };

export class ClubIndex {
  private byPlaceId = new Map<string, ExistingClub>();
  private byIdentity = new Map<string, ExistingClub[]>();

  constructor(clubs: ExistingClub[] = []) {
    for (const club of clubs) this.add(club);
  }

  add(club: ExistingClub): void {
    if (club.googlePlaceId) this.byPlaceId.set(club.googlePlaceId, club);
    const key = identityKey(club.name, club.suburb);
    if (!key) return;
    const list = this.byIdentity.get(key) ?? [];
    if (!list.some((existing) => existing.id === club.id)) list.push(club);
    this.byIdentity.set(key, list);
  }

  match(place: {
    placeId: string | null;
    name: string;
    suburb: string | null;
    state: string | null;
  }): ClubMatch {
    const byPlace = place.placeId ? this.byPlaceId.get(place.placeId) : undefined;
    const byName = this.nameMatches(place.name, place.suburb, place.state);

    if (byPlace) {
      const other = byName.find((club) => club.id !== byPlace.id);
      return {
        kind: "place_id",
        club: byPlace,
        note: other
          ? `Place id matches ${byPlace.id}. Name and suburb also match ${other.id}, which was left unchanged.`
          : undefined,
      };
    }

    if (byName.length === 1) {
      return {
        kind: "name_suburb",
        club: byName[0],
        alternatePlaceId:
          byName[0].googlePlaceId && byName[0].googlePlaceId !== place.placeId
            ? place.placeId
            : null,
      };
    }
    if (byName.length > 1) return { kind: "ambiguous", clubs: byName };
    return { kind: "new" };
  }

  private nameMatches(name: string, suburb: string | null, state: string | null): ExistingClub[] {
    const key = identityKey(name, suburb);
    if (!key) return [];
    const candidates = this.byIdentity.get(key) ?? [];
    return candidates.filter((club) => statesCompatible(club.state, state));
  }
}

function identityKey(name: string, suburb: string | null | undefined): string | null {
  const normalisedName = normaliseName(name);
  const normalisedSuburb = normaliseName(suburb);
  if (!normalisedName || !normalisedSuburb) return null;
  return `${normalisedName}|${normalisedSuburb}`;
}

function statesCompatible(left: string | null, right: string | null): boolean {
  if (!left || !right) return true;
  return left.toUpperCase() === right.toUpperCase();
}

export function dedupeNearbyHits(hits: NearbyHit[]): { kept: NearbyHit[]; duplicateCount: number } {
  const seen = new Set<string>();
  const kept: NearbyHit[] = [];
  let duplicateCount = 0;
  for (const hit of hits) {
    if (!hit.placeId || seen.has(hit.placeId)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(hit.placeId);
    kept.push(hit);
  }
  return { kept, duplicateCount };
}

/**
 * Places already in the database, or already decided, are not new.
 * Permanently closed places that are not already stored are reported and not inserted.
 */
export function classifyDiscoveryHit(
  hit: NearbyHit,
  index: ClubIndex,
  resolvedPlaceIds: ReadonlySet<string>,
): "resolved" | "existing" | "permanently_closed" | "candidate" {
  if (!hit.placeId || resolvedPlaceIds.has(hit.placeId)) return "resolved";
  if (hit.businessStatus === "CLOSED_PERMANENTLY") {
    const match = index.match({ placeId: hit.placeId, name: hit.name, suburb: null, state: null });
    if (match.kind === "place_id" || match.kind === "name_suburb") return "existing";
    return "permanently_closed";
  }
  const match = index.match({ placeId: hit.placeId, name: hit.name, suburb: null, state: null });
  if (match.kind === "place_id") return "existing";
  return "candidate";
}

export function acceptTextSearchMatch(clubName: string, candidateName: string): boolean {
  const left = normaliseName(clubName);
  const right = normaliseName(candidateName);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.length >= 8 && (right.includes(left) || left.includes(right))) return true;
  return false;
}

export function planExistingClub(
  club: ExistingClub,
  place: NormalisedPlace | null,
  options: { sportFallback: string | null; missingStatus?: string },
): PlannedWrite | null {
  if (!place) {
    const backfill = addressBackfill(club);
    if (backfill) {
      return {
        ...backfill,
        note: options.missingStatus
          ? `Google returned ${options.missingStatus}. State, suburb, and postcode were filled from the address. The row was kept.`
          : "No confident Google match. State, suburb, and postcode were filled from the address. The row was kept.",
      };
    }
    return {
      entity: "club",
      action: "place_not_found",
      id: club.id,
      fields: [],
      flags: [],
      planKey: club.googlePlaceId ?? club.id,
      note: options.missingStatus
        ? `Google returned ${options.missingStatus}. The club row was left in place.`
        : "No confident Google match. The club row was left in place.",
    };
  }

  const flags: string[] = [];
  if (place.businessStatus === "CLOSED_PERMANENTLY" || place.businessStatus === "CLOSED_TEMPORARILY") {
    flags.push(place.businessStatus);
  }

  if (place.country && place.country !== "AU") {
    return {
      entity: "club",
      action: "non_australian",
      id: club.id,
      fields: [],
      flags,
      planKey: place.placeId,
      note: `Place country is ${place.country}. Location fields were not changed.`,
    };
  }

  const set: ClubSet = {};
  const fields: FieldChange[] = [];
  const push = (
    field: keyof ClubSet,
    from: string | number | null,
    to: string | number | null,
  ) => {
    fields.push({ field, from, to });
    set[field] = to as never;
  };

  const name = blankToNull(place.name);
  if (name && name !== club.name) push("name", club.name, name);

  if (!club.sport) {
    const sport = sportForPlace(place.name, place.types, options.sportFallback);
    if (sport) push("sport", null, sport);
  }

  const address = blankToNull(place.address);
  if (address && address !== club.address) push("address", club.address, address);

  const suburb = blankToNull(place.suburb);
  if (suburb && suburb !== club.suburb) push("suburb", club.suburb, suburb);

  const state = normaliseState(place.state);
  if (state && state !== club.state) push("state", club.state, state);

  const postcode = normalisePostcode(place.postcode);
  if (postcode && postcode !== club.postcode) push("postcode", club.postcode, postcode);

  const derived = deriveAddressLocation(club.address, club.latitude, club.longitude);
  if (derived.country !== "non_au") {
    if (!normaliseState(club.state) && !set.state && derived.state) push("state", club.state, derived.state);
    if (!blankToNull(club.suburb) && !set.suburb && derived.suburb) push("suburb", club.suburb, derived.suburb);
    if (!normalisePostcode(club.postcode) && !set.postcode && derived.postcode) push("postcode", club.postcode, derived.postcode);
  }

  if (
    place.latitude != null &&
    place.longitude != null &&
    isAustralianCoordinate(place.latitude, place.longitude) &&
    !coordinatesClose(club.latitude, club.longitude, place.latitude, place.longitude)
  ) {
    push("latitude", club.latitude, place.latitude);
    push("longitude", club.longitude, place.longitude);
  }

  const website = canonicalWebsite(place.website);
  if (website && canonicalWebsite(club.website) !== website) push("website", club.website, website);

  const phone = blankToNull(place.phone);
  if (phone && !phonesEquivalent(club.phone, phone)) push("phone", club.phone, phone);

  if (!club.googlePlaceId && place.placeId) push("googlePlaceId", null, place.placeId);

  if (fields.length === 0 && flags.length === 0) return null;

  return {
    entity: "club",
    action: fields.length === 0 ? "flag_closed" : "update",
    id: club.id,
    fields,
    flags,
    club: set,
    planKey: place.placeId,
    note: flags.length
      ? `${flags.join(", ")}. The row is kept. businessStatus is not a column, so the flag is only in this report.`
      : "Matched to the existing club.",
  };
}

function addressBackfill(club: ExistingClub): PlannedWrite | null {
  const derived = deriveAddressLocation(club.address, club.latitude, club.longitude);
  if (derived.country === "non_au") return null;
  const set: ClubSet = {};
  const fields: FieldChange[] = [];
  if (!normaliseState(club.state) && derived.state) {
    set.state = derived.state;
    fields.push({ field: "state", from: club.state, to: derived.state });
  }
  if (!blankToNull(club.suburb) && derived.suburb) {
    set.suburb = derived.suburb;
    fields.push({ field: "suburb", from: club.suburb, to: derived.suburb });
  }
  if (!normalisePostcode(club.postcode) && derived.postcode) {
    set.postcode = derived.postcode;
    fields.push({ field: "postcode", from: club.postcode, to: derived.postcode });
  }
  if (fields.length === 0) return null;
  return {
    entity: "club",
    action: "update",
    id: club.id,
    fields,
    flags: [],
    club: set,
    planKey: club.googlePlaceId ?? club.id,
    note: "Filled state, suburb, and postcode from the address.",
  };
}

export function planNonAuClub(club: ExistingClub): PlannedWrite {
  const derived = deriveAddressLocation(club.address, club.latitude, club.longitude);
  return {
    entity: "club",
    action: "non_au",
    id: club.id,
    fields: [],
    flags: ["non_au"],
    planKey: club.id,
    note: derived.reason ?? "Address is outside Australia. The row was left in place.",
  };
}

export function planNewClub(options: {
  id: string;
  place: NormalisedPlace;
  sportFallback: string | null;
  stateFallback: AustralianState | null;
}): PlannedWrite {
  const { place } = options;
  if (place.businessStatus === "CLOSED_PERMANENTLY") {
    return {
      entity: "club",
      action: "skip_permanently_closed",
      id: null,
      fields: [],
      flags: ["CLOSED_PERMANENTLY"],
      planKey: place.placeId,
      note: `${place.name} is permanently closed and is not already stored, so it was not inserted.`,
    };
  }
  if (place.country && place.country !== "AU") {
    return {
      entity: "club",
      action: "non_australian",
      id: null,
      fields: [],
      flags: [],
      planKey: place.placeId,
      note: `${place.name} is in ${place.country}, so it was not inserted.`,
    };
  }

  const flags: string[] = [];
  if (place.businessStatus === "CLOSED_TEMPORARILY") flags.push("CLOSED_TEMPORARILY");

  const notes: string[] = [];
  let state = normaliseState(place.state);
  if (!state && options.stateFallback) {
    state = options.stateFallback;
    notes.push(`State ${state} was taken from the search centre because Place Details had no state.`);
  }
  if (flags.length) {
    notes.push(
      "Temporarily closed. Inserted so the record exists, and flagged here because Club has no businessStatus column.",
    );
  }

  const sport = sportForPlace(place.name, place.types, options.sportFallback);
  const set: ClubSet = {
    name: place.name.trim(),
    sport,
    address: blankToNull(place.address),
    suburb: blankToNull(place.suburb),
    state,
    postcode: normalisePostcode(place.postcode),
    latitude:
      place.latitude != null &&
      place.longitude != null &&
      isAustralianCoordinate(place.latitude, place.longitude)
        ? place.latitude
        : null,
    longitude:
      place.latitude != null &&
      place.longitude != null &&
      isAustralianCoordinate(place.latitude, place.longitude)
        ? place.longitude
        : null,
    website: canonicalWebsite(place.website),
    phone: blankToNull(place.phone),
    googlePlaceId: place.placeId,
  };

  const fields: FieldChange[] = Object.entries(set)
    .filter(([, value]) => value != null && value !== "")
    .map(([field, value]) => ({ field, from: null, to: value as string | number }));

  return {
    entity: "club",
    action: "insert",
    id: options.id,
    fields,
    flags,
    club: set,
    planKey: place.placeId,
    note: notes.join(" ") || "New club.",
  };
}

export function attachLastScraped(write: PlannedWrite | null, club: ExistingClub, iso: string): PlannedWrite {
  const from = club.lastScraped;
  const change: FieldChange = { field: "lastScraped", from, to: iso };
  if (!write || write.action === "place_not_found" || write.action === "non_australian") {
    return {
      entity: "club",
      action: "update",
      id: club.id,
      fields: [change],
      flags: write?.flags ?? [],
      club: { lastScraped: iso },
      planKey: club.googlePlaceId ?? club.id,
      note: write?.note,
    };
  }
  if (write.action === "flag_closed") {
    return {
      ...write,
      action: "update",
      fields: [...write.fields, change],
      club: { ...(write.club ?? {}), lastScraped: iso },
    };
  }
  return {
    ...write,
    fields: [...write.fields, change],
    club: { ...(write.club ?? {}), lastScraped: iso },
  };
}

const INDUSTRY_RULES: Array<{ industry: string; pattern: RegExp }> = [
  { industry: "Real Estate", pattern: /\b(real estate|realty|properties|property|realtor)\b/i },
  { industry: "Insurance", pattern: /\binsurance\b/i },
  { industry: "Automotive", pattern: /\b(toyota|holden|ford|mazda|hyundai|motors?|automotive|tyres?|smash repairs?)\b|\bauto\b/i },
  { industry: "Construction", pattern: /\b(construct|builders?|building|concreting|roofing|scaffold)/i },
  { industry: "Trades", pattern: /\b(plumb|electric|locksmith|painters?|painting|carpentr|air conditioning|hvac|landscap)/i },
  { industry: "Hospitality", pattern: /\b(hotel|motel|tavern|brewery|brewing|cafe|coffee|bakery|restaurant|catering|pizzeria|pizza)\b/i },
  { industry: "Food & Beverage", pattern: /\b(butcher|beverage|winery|wines|liquor)\b/i },
  { industry: "Finance", pattern: /\b(bank|finance|financial|mortgage|accountan|bookkeep|credit union|wealth)\b/i },
  { industry: "Health", pattern: /\b(pharmacy|chemist|dental|dentist|medical|physio|chiropract|optomet|clinic|hospital)\b/i },
  { industry: "Legal", pattern: /\b(lawyers?|legal|solicitors?|barristers?)\b/i },
  { industry: "Retail", pattern: /\b(supermarket|retail)\b|\biga\b|\bshop\b|\bstore\b/i },
  { industry: "Media", pattern: /\b(media|radio|newspaper|printing)\b|\bprint\b/i },
  { industry: "Transport", pattern: /\b(transport|logistics|removals|towing|taxis?)\b/i },
  { industry: "Telecommunications", pattern: /\b(telstra|optus|vodafone|telecom|communications)\b/i },
  { industry: "Education", pattern: /\b(school|college|university|tutoring|education)\b/i },
  { industry: "Fitness", pattern: /\b(gym|fitness|yoga)\b/i },
];

export function inferIndustry(companyName: string, website?: string | null): string | null {
  const haystack = `${companyName} ${website ?? ""}`;
  for (const rule of INDUSTRY_RULES) {
    if (rule.pattern.test(haystack)) return rule.industry;
  }
  return null;
}

/** Keep a non-empty industry already on the row. */
export function planIndustry(current: string | null | undefined, inferred: string | null): string | null {
  if (blankToNull(current)) return current ?? null;
  return inferred;
}

export type SponsorMatch =
  | { kind: "existing"; sponsor: ExistingSponsor; via: "name" | "domain" | "linked" }
  | { kind: "ambiguous"; sponsors: ExistingSponsor[] }
  | { kind: "new" };

export class SponsorIndex {
  private sponsors: ExistingSponsor[] = [];
  private byName = new Map<string, ExistingSponsor[]>();

  constructor(sponsors: ExistingSponsor[] = []) {
    for (const sponsor of sponsors) this.add(sponsor);
  }

  add(sponsor: ExistingSponsor): void {
    this.sponsors.push(sponsor);
    const key = normaliseName(sponsor.companyName);
    if (!key) return;
    const list = this.byName.get(key) ?? [];
    list.push(sponsor);
    this.byName.set(key, list);
  }

  all(): ExistingSponsor[] {
    return this.sponsors;
  }

  match(
    scraped: { name: string; websiteUrl?: string | null },
    linkedSponsorIds: ReadonlySet<string>,
  ): SponsorMatch {
    const name = normaliseName(scraped.name);
    if (!name) return { kind: "new" };
    const byName = this.byName.get(name) ?? [];
    const domain = domainOf(scraped.websiteUrl);

    if (byName.length === 1) return { kind: "existing", sponsor: byName[0], via: "name" };
    if (byName.length > 1) {
      const narrowed = narrowSponsors(byName, domain, linkedSponsorIds);
      if (narrowed.length === 1) return { kind: "existing", sponsor: narrowed[0], via: "linked" };
      return { kind: "ambiguous", sponsors: byName };
    }

    if (domain) {
      const byDomain = this.sponsors.filter((sponsor) => domainOf(sponsor.website) === domain && namesRelated(name, sponsor.companyName));
      if (byDomain.length === 1) return { kind: "existing", sponsor: byDomain[0], via: "domain" };
      if (byDomain.length > 1) return { kind: "ambiguous", sponsors: byDomain };
    }

    return { kind: "new" };
  }
}

function narrowSponsors(
  sponsors: ExistingSponsor[],
  domain: string | null,
  linkedSponsorIds: ReadonlySet<string>,
): ExistingSponsor[] {
  if (domain) {
    const sameDomain = sponsors.filter((sponsor) => domainOf(sponsor.website) === domain);
    if (sameDomain.length === 1) return sameDomain;
  }
  const linked = sponsors.filter((sponsor) => linkedSponsorIds.has(sponsor.id));
  if (linked.length === 1) return linked;
  return sponsors;
}

function namesRelated(normalisedScraped: string, companyName: string): boolean {
  const other = normaliseName(companyName);
  if (!other) return false;
  if (other === normalisedScraped) return true;
  const tokens = new Set(normalisedScraped.split(" ").filter((token) => token.length >= 4));
  return other.split(" ").some((token) => token.length >= 4 && tokens.has(token));
}

function domainOf(website: string | null | undefined): string | null {
  return canonicalWebsite(website) ? new URL(canonicalWebsite(website) as string).hostname : null;
}

export function planScrapedSponsor(
  scraped: { name: string; websiteUrl?: string | null; tier?: string | null; sourceUrl?: string | null },
  index: SponsorIndex,
  linkedSponsorIds: ReadonlySet<string>,
  id: string,
): { write: PlannedWrite | null; sponsorId: string | null; unresolved: boolean; note?: string } {
  const name = blankToNull(scraped.name);
  if (!name) return { write: null, sponsorId: null, unresolved: true };

  const match = index.match({ name, websiteUrl: scraped.websiteUrl }, linkedSponsorIds);
  if (match.kind === "ambiguous") {
    return {
      write: {
        entity: "sponsor",
        action: "ambiguous",
        id: null,
        fields: [],
        flags: [],
        planKey: normaliseName(name),
        note: `"${name}" matches ${match.sponsors.length} existing sponsors (${match.sponsors
          .map((sponsor) => sponsor.id)
          .join(", ")}). No sponsor row was changed.`,
      },
      sponsorId: null,
      unresolved: true,
    };
  }

  const incomingWebsite = canonicalWebsite(scraped.websiteUrl);
  const inferred = inferIndustry(name, incomingWebsite);

  if (match.kind === "new") {
    const industry = planIndustry(null, inferred);
    const sponsor: SponsorSet = {
      companyName: name,
      industry,
      website: incomingWebsite ?? "",
    };
    const created: ExistingSponsor = {
      id,
      companyName: name,
      industry,
      website: incomingWebsite,
      contactName: null,
      contactEmail: null,
      contactPhone: null,
      contactRole: null,
      emailVerified: false,
      lastVerified: null,
    };
    index.add(created);
    return {
      write: {
        entity: "sponsor",
        action: "insert",
        id,
        fields: [
          { field: "companyName", from: null, to: name },
          ...(industry ? [{ field: "industry", from: null, to: industry }] : []),
          ...(incomingWebsite ? [{ field: "website", from: null, to: incomingWebsite }] : []),
        ],
        flags: [],
        sponsor,
        planKey: sponsorPlanKey(name, incomingWebsite),
        note: "New sponsor.",
      },
      sponsorId: id,
      unresolved: false,
    };
  }

  const current = match.sponsor;
  const set: SponsorSet = {};
  const fields: FieldChange[] = [];
  const notes: string[] = [`Matched by ${match.via}.`];

  if (incomingWebsite && canonicalWebsite(current.website) !== incomingWebsite) {
    const currentDomain = domainOf(current.website);
    const incomingDomain = domainOf(incomingWebsite);
    if (!currentDomain || currentDomain === incomingDomain) {
      set.website = incomingWebsite;
      fields.push({ field: "website", from: current.website, to: incomingWebsite });
      current.website = incomingWebsite;
    } else {
      notes.push(`Kept website ${current.website}; scrape suggested ${incomingWebsite}.`);
    }
  }

  const industry = planIndustry(current.industry, inferred);
  if (industry && industry !== current.industry) {
    set.industry = industry;
    fields.push({ field: "industry", from: current.industry, to: industry });
    current.industry = industry;
  }

  if (fields.length === 0) {
    const kept = notes.find((note) => note.startsWith("Kept website"));
    return { write: null, sponsorId: current.id, unresolved: false, note: kept };
  }

  return {
    write: {
      entity: "sponsor",
      action: "update",
      id: current.id,
      fields,
      flags: [],
      sponsor: set,
      planKey: current.id,
      note: notes.join(" "),
    },
    sponsorId: current.id,
    unresolved: false,
  };
}

export function sponsorPlanKey(name: string, website: string | null): string {
  return `${normaliseName(name)}|${domainOf(website) ?? ""}`;
}

export interface SeasonPlanInput {
  clubId: string;
  seasonYear: number;
  scrapeOk: boolean;
  matched: Array<{ sponsorId: string; tier?: string | null; sourceUrl?: string | null }>;
  unresolved: boolean;
  links: ExistingLink[];
  idsFor: (key: string) => string;
}

/**
 * Current season is the single integer seasonYear (2026 means 2026/2027).
 * isCurrentSeason is cleared only when the scrape succeeded, every scraped
 * name was matched, and at least one sponsor was found. A failed or empty
 * scrape leaves existing current links alone.
 */
export function planSeasonLinks(input: SeasonPlanInput): { writes: PlannedWrite[]; note?: string } {
  if (!input.scrapeOk) {
    return { writes: [], note: "Scrape failed. Current sponsorships were left unchanged." };
  }
  if (input.matched.length === 0) {
    return {
      writes: [],
      note: "Scrape found no sponsors. Current sponsorships were left unchanged.",
    };
  }
  if (input.unresolved) {
    return {
      writes: upsertsOnly(input),
      note: "Some scraped sponsors were ambiguous or invalid, so no current sponsorship was cleared.",
    };
  }

  const seen = new Set(input.matched.map((sponsor) => sponsor.sponsorId));
  const writes = upsertsOnly(input);
  for (const link of input.links) {
    if (link.clubId !== input.clubId || !link.isCurrentSeason) continue;
    const stillCurrent = link.seasonYear === input.seasonYear && seen.has(link.sponsorId);
    if (stillCurrent) continue;
    writes.push({
      entity: "club_sponsor",
      action: "demote",
      id: link.id,
      fields: [{ field: "isCurrentSeason", from: true, to: false }],
      flags: [],
      link: {
        clubId: link.clubId,
        sponsorId: link.sponsorId,
        seasonYear: link.seasonYear,
        isCurrentSeason: false,
        sponsorshipType: link.sponsorshipType,
        sourceUrl: link.sourceUrl,
      },
      planKey: link.id,
      note:
        link.seasonYear === input.seasonYear
          ? `Not seen in the ${input.seasonYear} scrape.`
          : `Superseded for the ${input.seasonYear} season.`,
    });
  }
  return { writes };
}

function upsertsOnly(input: SeasonPlanInput): PlannedWrite[] {
  const writes: PlannedWrite[] = [];
  const seen = new Set<string>();
  for (const sponsor of input.matched) {
    if (seen.has(sponsor.sponsorId)) continue;
    seen.add(sponsor.sponsorId);
    const key = `${input.clubId}|${sponsor.sponsorId}|${input.seasonYear}`;
    const existing = input.links.find(
      (link) =>
        link.clubId === input.clubId &&
        link.sponsorId === sponsor.sponsorId &&
        link.seasonYear === input.seasonYear,
    );
    const link: LinkSet = {
      clubId: input.clubId,
      sponsorId: sponsor.sponsorId,
      seasonYear: input.seasonYear,
      isCurrentSeason: true,
      sponsorshipType: sponsor.tier ?? existing?.sponsorshipType ?? null,
      sourceUrl: sponsor.sourceUrl ?? existing?.sourceUrl ?? null,
    };
    writes.push({
      entity: "club_sponsor",
      action: "upsert",
      id: existing?.id ?? input.idsFor(key),
      fields: [
        { field: "seasonYear", from: existing?.seasonYear ?? null, to: input.seasonYear },
        { field: "isCurrentSeason", from: existing?.isCurrentSeason ?? null, to: true },
        ...(sponsor.tier
          ? [{ field: "sponsorshipType", from: existing?.sponsorshipType ?? null, to: sponsor.tier }]
          : []),
      ],
      flags: [],
      link,
      planKey: key,
      note: existing ? "Current season link refreshed." : "Current season link added.",
    });
  }
  return writes;
}

export function planHunterTargets(
  sponsors: ExistingSponsor[],
  cap: number,
  alreadyDone: ReadonlySet<string>,
): ExistingSponsor[] {
  if (cap <= 0) return [];
  return sponsors
    .filter((sponsor) => !alreadyDone.has(sponsor.id) && !blankToNull(sponsor.contactEmail))
    .sort((a, b) => {
      const website = Number(Boolean(blankToNull(b.website))) - Number(Boolean(blankToNull(a.website)));
      if (website !== 0) return website;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, cap);
}

export function summariseCounts(
  writes: PlannedWrite[],
  extras: Partial<Pick<RefreshSummary, "clubsConsidered" | "clubsUnchanged" | "scrapeErrors" | "hunterCalls" | "applyErrors">> = {},
): RefreshSummary {
  const clubs = writes.filter((write) => write.entity === "club");
  return {
    clubsConsidered: extras.clubsConsidered ?? 0,
    clubsUnchanged: extras.clubsUnchanged ?? 0,
    scrapeErrors: extras.scrapeErrors ?? writes.filter((write) => write.action === "scrape_error").length,
    hunterCalls: extras.hunterCalls ?? 0,
    applyErrors: extras.applyErrors ?? 0,
    clubsUpdated: clubs.filter((write) => write.action === "update").length,
    clubsInserted: clubs.filter((write) => write.action === "insert").length,
    clubsFlaggedClosed: clubs.filter((write) =>
      write.flags.some((flag) => flag === "CLOSED_PERMANENTLY" || flag === "CLOSED_TEMPORARILY"),
    ).length,
    clubsSkippedPermanentlyClosed: clubs.filter((write) => write.action === "skip_permanently_closed").length,
    clubsPlaceNotFound: clubs.filter((write) => write.action === "place_not_found").length,
    clubsAmbiguous: writes.filter((write) => write.action === "ambiguous").length,
    sponsorsInserted: writes.filter((write) => write.entity === "sponsor" && write.action === "insert").length,
    sponsorsUpdated: writes.filter((write) => write.entity === "sponsor" && write.action === "update").length,
    linksUpserted: writes.filter((write) => write.action === "upsert").length,
    linksDemoted: writes.filter((write) => write.action === "demote").length,
  };
}
