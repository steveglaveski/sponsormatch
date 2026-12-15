/**
 * Shared types for the club and sponsor refresh.
 * Planned writes are JSON-serialisable so a dry-run report can be applied later.
 */

export const REPORT_VERSION = 1;
export const CHECKPOINT_VERSION = 1;

/** Calendar year stored in ClubSponsor.seasonYear for the 2026/2027 season. */
export const DEFAULT_SEASON_YEAR = 2026;
export const SEASON_LABEL = "2026/2027";

export type BusinessStatus =
  | "OPERATIONAL"
  | "CLOSED_TEMPORARILY"
  | "CLOSED_PERMANENTLY"
  | "UNKNOWN";

export interface ExistingClub {
  id: string;
  name: string;
  sport: string | null;
  address: string | null;
  suburb: string | null;
  state: string | null;
  postcode: string | null;
  latitude: number | null;
  longitude: number | null;
  website: string | null;
  phone: string | null;
  googlePlaceId: string | null;
  lastScraped: string | null;
  updatedAt: string | null;
}

export interface ExistingSponsor {
  id: string;
  companyName: string;
  industry: string | null;
  website: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  contactRole: string | null;
  emailVerified: boolean;
  lastVerified: string | null;
}

export interface ExistingLink {
  id: string;
  clubId: string;
  sponsorId: string;
  sponsorshipType: string | null;
  seasonYear: number;
  isCurrentSeason: boolean;
  sourceUrl: string | null;
}

export interface NormalisedPlace {
  placeId: string;
  name: string;
  address: string | null;
  suburb: string | null;
  state: string | null;
  postcode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  website: string | null;
  phone: string | null;
  types: string[];
  businessStatus: BusinessStatus;
}

export interface NearbyHit {
  placeId: string;
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  types: string[];
  businessStatus: BusinessStatus;
}

export interface FieldChange {
  field: string;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
}

export interface ClubSet {
  name?: string;
  sport?: string | null;
  address?: string | null;
  suburb?: string | null;
  state?: string | null;
  postcode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  website?: string | null;
  phone?: string | null;
  googlePlaceId?: string | null;
  lastScraped?: string | null;
}

export interface SponsorSet {
  companyName?: string;
  industry?: string | null;
  website?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  contactRole?: string | null;
  emailVerified?: boolean;
  lastVerified?: string | null;
}

export interface LinkSet {
  clubId: string;
  sponsorId: string;
  seasonYear: number;
  sponsorshipType?: string | null;
  isCurrentSeason: boolean;
  sourceUrl?: string | null;
}

export interface PlannedWrite {
  entity: "club" | "sponsor" | "club_sponsor";
  action:
    | "insert"
    | "update"
    | "upsert"
    | "demote"
    | "flag_closed"
    | "skip_permanently_closed"
    | "place_not_found"
    | "ambiguous"
    | "non_australian"
    | "non_au"
    | "suspect_non_club"
    | "scrape_error";
  id: string | null;
  fields: FieldChange[];
  flags: string[];
  note?: string;
  /** Present for insert/update/upsert/demote. Apply ignores other actions. */
  club?: ClubSet;
  sponsor?: SponsorSet;
  link?: LinkSet;
  /** Stable key so a resumed run reuses the same generated id. */
  planKey?: string;
}

export interface ExcludedPlace {
  placeId: string;
  name: string;
  reason: string;
  types: string[];
}

export interface ExcludedSponsor {
  name: string;
  reason: string;
  clubId: string;
  clubName: string;
  website: string | null;
}

export interface HunterTarget {
  sponsorId: string;
  companyName: string;
  website: string | null;
}

export interface ApiUsage {
  nearbySearch: number;
  textSearch: number;
  placeDetails: number;
}

export interface CostEstimate {
  withMonthlyFreeCapUsd: number;
  withoutMonthlyFreeCapUsd: number;
  contactEvents: number;
  atmosphereEvents: number;
}

export interface RefreshReport {
  version: number;
  mode: "dry-run" | "apply";
  generatedAt: string;
  seasonYear: number;
  seasonLabel: string;
  options: Record<string, unknown>;
  summary: RefreshSummary;
  apiUsage: ApiUsage;
  estimatedCostUsd: CostEstimate;
  schemaRecommendations: Array<{ table: string; change: string; reason: string }>;
  writes: PlannedWrite[];
  /** Places rejected before insert, with the reason. */
  excluded: ExcludedPlace[];
  /** Scraped partners that are governing bodies, programs, or junk names. Not inserted. */
  excludedSponsors: ExcludedSponsor[];
  hunterQueue: HunterTarget[];
  notes: string[];
  applyErrors: string[];
}

export interface RefreshSummary {
  clubsConsidered: number;
  clubsUpdated: number;
  clubsInserted: number;
  clubsFlaggedClosed: number;
  clubsSkippedPermanentlyClosed: number;
  clubsPlaceNotFound: number;
  clubsAmbiguous: number;
  clubsUnchanged: number;
  sponsorsInserted: number;
  sponsorsUpdated: number;
  linksUpserted: number;
  linksDemoted: number;
  scrapeErrors: number;
  hunterCalls: number;
  applyErrors: number;
}
