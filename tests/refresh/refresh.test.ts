import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { filterFingerprint, parseArgs, UsageError } from "../../scripts/refresh/args";
import { emptyCheckpoint, saveCheckpoint } from "../../scripts/refresh/checkpoint";
import { considerPlace, exclusionReason, suspectNonClubReason } from "../../scripts/refresh/club-quality";
import { statementFor } from "../../scripts/refresh/apply";
import { estimateGoogleCost } from "../../scripts/refresh/cost";
import { discoveryRequestCount, everyStateHasACentre, SEARCH_CENTRES, SPORT_QUERIES } from "../../scripts/refresh/grid";
import {
  businessStatusOf,
  detailFieldsAvoidAtmosphere,
  fetchPlaceDetails,
  nearbySearchUrl,
  parseDetailsBody,
  parseNearbyResults,
  PLACE_DETAIL_FIELDS,
  redactSecrets,
  searchNearbyPages,
} from "../../scripts/refresh/google";
import { lookupHunterContact, parseHunterBody, planHunterUpdate, sortHunterEmails } from "../../scripts/refresh/hunter";
import {
  acceptTextSearchMatch,
  classifyDiscoveryHit,
  ClubIndex,
  dedupeNearbyHits,
  inferIndustry,
  planExistingClub,
  planHunterTargets,
  planIndustry,
  planNewClub,
  planNonAuClub,
  planScrapedSponsor,
  planSeasonLinks,
  selectPendingClubs,
  SponsorIndex,
  sportForPlace,
} from "../../scripts/refresh/match";
import {
  canonicalWebsite,
  deriveAddressLocation,
  normaliseName,
  parseAddressComponents,
  parseAustralianFormattedAddress,
  phonesEquivalent,
  stateFromAustralianPostcode,
} from "../../scripts/refresh/normalise";
import { decideSponsor, isGoverningBodyWebsite, sanitiseSponsorIdentity } from "../../scripts/refresh/sponsors";
import { RateLimiter } from "../../scripts/refresh/rate-limit";
import { writesToCsv } from "../../scripts/refresh/report";
import { assertSafeSql, buildClubInsert, buildClubUpdate, buildSponsorUpdate, SELECT_CLUBS } from "../../scripts/refresh/sql";
import type { ExistingClub, ExistingLink, ExistingSponsor, NearbyHit, NormalisedPlace } from "../../scripts/refresh/types";

const DETAILS_FIXTURE = {
  status: "OK",
  result: {
    place_id: "ChIJrichmond",
    name: "Richmond Football Club",
    formatted_address: "Punt Rd, Richmond VIC 3121, Australia",
    formatted_phone_number: "(03) 9429 0300",
    website: "http://www.richmondfc.com.au/",
    business_status: "OPERATIONAL",
    types: ["stadium", "point_of_interest", "establishment"],
    geometry: { location: { lat: -37.82, lng: 144.99 } },
    address_components: [
      { long_name: "Richmond", short_name: "Richmond", types: ["locality", "political"] },
      { long_name: "Victoria", short_name: "VIC", types: ["administrative_area_level_1", "political"] },
      { long_name: "3121", short_name: "3121", types: ["postal_code"] },
      { long_name: "Australia", short_name: "AU", types: ["country", "political"] },
    ],
  },
};

const HUNTER_FIXTURE = {
  data: {
    domain: "acmeplumbing.com.au",
    industry: "Construction",
    emails: [
      { value: "support@acmeplumbing.com.au", confidence: 95, department: "support", verification: { status: "valid" } },
      {
        value: "marketing@acmeplumbing.com.au",
        confidence: 70,
        department: "marketing",
        first_name: "Ada",
        last_name: "Ng",
        position: "Partnerships",
        verification: { status: "accept_all" },
      },
    ],
  },
};

function club(overrides: Partial<ExistingClub> = {}): ExistingClub {
  return {
    id: "club-1",
    name: "Richmond Football Club",
    sport: "Football",
    address: "Punt Rd, Richmond VIC 3121",
    suburb: "Richmond",
    state: "VIC",
    postcode: "3121",
    latitude: -37.82,
    longitude: 144.99,
    website: "https://richmondfc.com.au",
    phone: "0394290300",
    googlePlaceId: "ChIJrichmond",
    lastScraped: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function place(overrides: Partial<NormalisedPlace> = {}): NormalisedPlace {
  return {
    placeId: "ChIJrichmond",
    name: "Richmond Football Club",
    address: "Punt Rd, Richmond VIC 3121, Australia",
    suburb: "Richmond",
    state: "VIC",
    postcode: "3121",
    country: "AU",
    latitude: -37.82,
    longitude: 144.99,
    website: "https://richmondfc.com.au",
    phone: "(03) 9429 0300",
    types: ["stadium"],
    businessStatus: "OPERATIONAL",
    ...overrides,
  };
}

function sponsor(overrides: Partial<ExistingSponsor> = {}): ExistingSponsor {
  return {
    id: "sponsor-1",
    companyName: "Acme Plumbing",
    industry: null,
    website: null,
    contactName: null,
    contactEmail: null,
    contactPhone: null,
    contactRole: null,
    emailVerified: false,
    lastVerified: null,
    ...overrides,
  };
}

describe("address and name parsing", () => {
  it("parses an Australian formatted address", () => {
    assert.deepEqual(parseAustralianFormattedAddress("45 Beach Rd, Bondi Beach NSW 2026, Australia"), {
      suburb: "Bondi Beach",
      state: "NSW",
      postcode: "2026",
      country: "AU",
    });
    assert.equal(parseAustralianFormattedAddress("Richmond VIC 3121, Australia").suburb, "Richmond");
    assert.equal(parseAustralianFormattedAddress("100 Smith Street, Melbourne VIC, Australia").suburb, "Melbourne");
  });

  it("prefers locality, state, and postcode from address components", () => {
    const parsed = parseDetailsBody(DETAILS_FIXTURE);
    assert.equal(parsed.place?.suburb, "Richmond");
    assert.equal(parsed.place?.state, "VIC");
    assert.equal(parsed.place?.postcode, "3121");
    assert.equal(parsed.place?.country, "AU");
    assert.equal(canonicalWebsite(parsed.place?.website), "https://richmondfc.com.au");
  });

  it("reads components when the formatted address has no suburb comma", () => {
    const parts = parseAddressComponents([
      { long_name: "Southbank", short_name: "Southbank", types: ["sublocality_level_1"] },
      { long_name: "Victoria", short_name: "Victoria", types: ["administrative_area_level_1"] },
    ]);
    assert.equal(parts.suburb, "Southbank");
    assert.equal(parts.state, "VIC");
  });

  it("normalises names without collapsing different sports", () => {
    assert.equal(normaliseName("The Richmond Football Club Pty Ltd"), "richmond football club");
    assert.equal(normaliseName("Bob's Plumbing Pty. Ltd."), "bobs plumbing");
    assert.notEqual(normaliseName("Richmond Football Club"), normaliseName("Richmond Cricket Club"));
  });

  it("treats Australian phone formats as the same number", () => {
    assert.equal(phonesEquivalent("(03) 9429 0300", "+61 3 9429 0300"), true);
    assert.equal(phonesEquivalent("(03) 9429 0300", "03 9000 0000"), false);
  });
});

describe("club de-duplication and matching", () => {
  it("matches an existing club by place id before name", () => {
    const index = new ClubIndex([
      club({ id: "by-place", name: "Old Name", suburb: "Richmond" }),
      club({ id: "by-name", googlePlaceId: "other", name: "Richmond Football Club", suburb: "Richmond" }),
    ]);
    const match = index.match({ placeId: "ChIJrichmond", name: "Richmond Football Club", suburb: "Richmond", state: "VIC" });
    assert.equal(match.kind, "place_id");
    if (match.kind === "place_id") assert.equal(match.club.id, "by-place");
  });

  it("matches by normalised name and suburb, and keeps a different place id", () => {
    const index = new ClubIndex([club({ googlePlaceId: "ChIJexisting", state: null })]);
    const match = index.match({
      placeId: "ChIJnew",
      name: "Richmond Football Club Pty Ltd",
      suburb: "Richmond",
      state: "VIC",
    });
    assert.equal(match.kind, "name_suburb");
    if (match.kind === "name_suburb") assert.equal(match.alternatePlaceId, "ChIJnew");
  });

  it("does not merge the same name in a different state", () => {
    const index = new ClubIndex([club({ state: "NSW", suburb: "Richmond" })]);
    const match = index.match({ placeId: "ChIJother", name: "Richmond Football Club", suburb: "Richmond", state: "VIC" });
    assert.equal(match.kind, "new");
  });

  it("reports an ambiguous name and suburb", () => {
    const index = new ClubIndex([
      club({ id: "a", googlePlaceId: null }),
      club({ id: "b", googlePlaceId: null, name: "Richmond Football Club" }),
    ]);
    const match = index.match({ placeId: "ChIJnew", name: "Richmond Football Club", suburb: "Richmond", state: "VIC" });
    assert.equal(match.kind, "ambiguous");
  });

  it("drops duplicate nearby hits and skips a new permanently closed place", () => {
    const hit = (placeId: string, status: NearbyHit["businessStatus"]): NearbyHit => ({
      placeId,
      name: "Example Club",
      address: null,
      latitude: -37.8,
      longitude: 144.9,
      types: [],
      businessStatus: status,
    });
    const deduped = dedupeNearbyHits([hit("same", "OPERATIONAL"), hit("same", "OPERATIONAL"), hit("other", "OPERATIONAL")]);
    assert.equal(deduped.kept.length, 2);
    assert.equal(deduped.duplicateCount, 1);

    const index = new ClubIndex([club()]);
    assert.equal(classifyDiscoveryHit(hit("ChIJrichmond", "CLOSED_PERMANENTLY"), index, new Set()), "existing");
    assert.equal(classifyDiscoveryHit(hit("brand-new", "CLOSED_PERMANENTLY"), index, new Set()), "permanently_closed");
    assert.equal(classifyDiscoveryHit(hit("brand-new", "OPERATIONAL"), index, new Set(["brand-new"])), "resolved");
  });

  it("flags a closed club and does not plan a delete", () => {
    const write = planExistingClub(club(), place({ businessStatus: "CLOSED_PERMANENTLY", phone: "0390001111" }), {
      sportFallback: null,
    });
    assert.equal(write?.action, "update");
    assert.deepEqual(write?.flags, ["CLOSED_PERMANENTLY"]);
    assert.equal(JSON.stringify(write).includes("DELETE"), false);
  });

  it("does not insert a permanently closed place that is not already stored", () => {
    const write = planNewClub({
      id: "new-1",
      place: place({ placeId: "closed", businessStatus: "CLOSED_PERMANENTLY" }),
      sportFallback: "Cricket",
      stateFallback: "VIC",
    });
    assert.equal(write.action, "skip_permanently_closed");
    assert.equal(write.club, undefined);
  });

  it("fills sport from the place name, then from the search keyword", () => {
    assert.equal(sportForPlace("Carlton Cricket Club", [], "Football"), "Cricket");
    assert.equal(sportForPlace("Lions", [], "Football"), "Football");
  });

  it("accepts only a confident text-search name", () => {
    assert.equal(acceptTextSearchMatch("Richmond Football Club", "Richmond Football Club"), true);
    assert.equal(acceptTextSearchMatch("Richmond Football Club", "Richmond FC"), false);
    assert.equal(acceptTextSearchMatch("Lions", "Lions Club"), false);
  });

  it("refreshes the stalest matching clubs and skips ones already applied", () => {
    const rows = [
      club({ id: "new", updatedAt: "2026-11-01T00:00:00.000Z", state: "Victoria" }),
      club({ id: "old", updatedAt: "2026-02-01T00:00:00.000Z", state: "VIC", sport: "Cricket" }),
      club({ id: "done", updatedAt: "2026-01-01T00:00:00.000Z", state: "VIC", sport: "Cricket" }),
      club({ id: "nsw", updatedAt: "2026-01-01T00:00:00.000Z", state: "NSW", sport: "Cricket" }),
    ];
    const selected = selectPendingClubs(rows, new Set(["done"]), { states: ["VIC"], sports: ["Cricket"], limit: 10 });
    assert.deepEqual(selected.map((row) => row.id), ["old"]);
  });

  it("derives VIC from the address when state and suburb columns are null", () => {
    const located = deriveAddressLocation("Kennington Oval, Richmond VIC 3121, Australia");
    assert.equal(located.country, "AU");
    assert.equal(located.state, "VIC");
    assert.equal(located.suburb, "Richmond");
    assert.equal(located.postcode, "3121");
    assert.equal(deriveAddressLocation("Melbourne, Victoria, Australia").state, "VIC");
    assert.equal(stateFromAustralianPostcode("3121"), "VIC");
    assert.equal(stateFromAustralianPostcode("2000"), "NSW");
    assert.equal(stateFromAustralianPostcode("0800"), "NT");

    const rows = [
      club({
        id: "from-address",
        state: null,
        suburb: null,
        postcode: null,
        sport: "Cricket",
        address: "Kennington Oval, Richmond VIC 3121, Australia",
        updatedAt: "2026-03-01T00:00:00.000Z",
      }),
      club({
        id: "foreign",
        state: null,
        suburb: null,
        postcode: null,
        sport: "Cricket",
        address: "123 Main St, Austin, TX 78701, USA",
        latitude: 30.27,
        longitude: -97.74,
      }),
    ];
    const selected = selectPendingClubs(rows, new Set(), { states: ["VIC"], sports: ["Cricket"], limit: 25 });
    assert.deepEqual(selected.map((row) => row.id), ["from-address"]);
    assert.equal(planNonAuClub(rows[1]).action, "non_au");
    assert.equal(deriveAddressLocation(rows[1].address, rows[1].latitude, rows[1].longitude).country, "non_au");

    const backfill = planExistingClub(rows[0], null, { sportFallback: null });
    assert.equal(backfill?.action, "update");
    assert.equal(backfill?.club?.state, "VIC");
    assert.equal(backfill?.club?.suburb, "Richmond");
    assert.equal(backfill?.club?.postcode, "3121");
  });
});

describe("sponsor matching and the current season", () => {
  it("infers an industry without replacing one already stored", () => {
    assert.equal(inferIndustry("Harbour Real Estate"), "Real Estate");
    assert.equal(inferIndustry("City Toyota"), "Automotive");
    assert.equal(inferIndustry("Smith Plumbing"), "Trades");
    assert.equal(inferIndustry("Random"), null);
    assert.equal(planIndustry("Legal", "Trades"), "Legal");
    assert.equal(planIndustry(null, "Trades"), "Trades");
  });

  it("matches one normalised name and refuses two", () => {
    const index = new SponsorIndex([
      sponsor({ id: "a", companyName: "Acme Plumbing Pty Ltd" }),
      sponsor({ id: "b", companyName: "Other Co", website: "https://other.com.au" }),
    ]);
    const one = index.match({ name: "Acme Plumbing", websiteUrl: "https://acme.example" }, new Set());
    assert.equal(one.kind, "existing");

    const ambiguous = new SponsorIndex([
      sponsor({ id: "a", companyName: "Acme Plumbing" }),
      sponsor({ id: "b", companyName: "Acme Plumbing Pty Ltd" }),
    ]);
    const many = ambiguous.match({ name: "Acme Plumbing" }, new Set());
    assert.equal(many.kind, "ambiguous");
    const linked = ambiguous.match({ name: "Acme Plumbing" }, new Set(["b"]));
    assert.equal(linked.kind, "existing");
    if (linked.kind === "existing") assert.equal(linked.sponsor.id, "b");
  });

  it("matches a shared domain when the names still overlap", () => {
    const index = new SponsorIndex([sponsor({ companyName: "Acme Group", website: "https://www.acmeplumbing.com.au/about" })]);
    const match = index.match({ name: "Acme Plumbing", websiteUrl: "http://acmeplumbing.com.au" }, new Set());
    assert.equal(match.kind, "existing");
  });

  it("plans a new sponsor and will not overwrite a different website", () => {
    const index = new SponsorIndex([sponsor({ website: "https://kept.example", industry: "Legal" })]);
    const update = planScrapedSponsor(
      { name: "Acme Plumbing", websiteUrl: "https://other.example", sourceUrl: "https://club.test/sponsors" },
      index,
      new Set(),
      "new-id",
    );
    assert.equal(update.sponsorId, "sponsor-1");
    assert.equal(update.write, null);
    assert.match(update.note ?? "", /Kept website/);

    const empty = new SponsorIndex();
    const created = planScrapedSponsor(
      { name: "Harbour Real Estate", websiteUrl: "https://harbour.example", sourceUrl: "https://club.test/sponsors" },
      empty,
      new Set(),
      "sponsor-new",
    );
    assert.equal(created.write?.action, "insert");
    assert.equal(created.write?.sponsor?.industry, "Real Estate");
    assert.equal(created.sponsorId, "sponsor-new");
  });

  it("upserts the 2026 season and only demotes links the scrape did not see", () => {
    const links: ExistingLink[] = [
      { id: "seen", clubId: "club-1", sponsorId: "s1", seasonYear: 2026, isCurrentSeason: true, sponsorshipType: "Gold", sourceUrl: null },
      { id: "missing", clubId: "club-1", sponsorId: "s2", seasonYear: 2026, isCurrentSeason: true, sponsorshipType: "Silver", sourceUrl: null },
      { id: "old", clubId: "club-1", sponsorId: "s1", seasonYear: 2025, isCurrentSeason: true, sponsorshipType: "Gold", sourceUrl: null },
      { id: "other-club", clubId: "club-2", sponsorId: "s2", seasonYear: 2026, isCurrentSeason: true, sponsorshipType: null, sourceUrl: null },
    ];
    const planned = planSeasonLinks({
      clubId: "club-1",
      seasonYear: 2026,
      scrapeOk: true,
      unresolved: false,
      matched: [{ sponsorId: "s1", tier: "Major", sourceUrl: "https://club.test/sponsors" }],
      links,
      idsFor: (key) => `id:${key}`,
    });
    const actions = planned.writes.map((write) => `${write.action}:${write.id}`);
    assert.deepEqual(actions.sort(), ["demote:missing", "demote:old", "upsert:seen"]);
    assert.equal(planned.writes.find((write) => write.id === "other-club"), undefined);

    const empty = planSeasonLinks({
      clubId: "club-1",
      seasonYear: 2026,
      scrapeOk: true,
      unresolved: false,
      matched: [],
      links,
      idsFor: () => "unused",
    });
    assert.equal(empty.writes.length, 0);

    const failed = planSeasonLinks({
      clubId: "club-1",
      seasonYear: 2026,
      scrapeOk: false,
      unresolved: false,
      matched: [{ sponsorId: "s1" }],
      links,
      idsFor: () => "unused",
    });
    assert.equal(failed.writes.length, 0);

    const unresolved = planSeasonLinks({
      clubId: "club-1",
      seasonYear: 2026,
      scrapeOk: true,
      unresolved: true,
      matched: [{ sponsorId: "s1", tier: "Gold" }],
      links,
      idsFor: () => "unused",
    });
    assert.equal(unresolved.writes.some((write) => write.action === "demote"), false);
    assert.equal(unresolved.writes.some((write) => write.action === "upsert"), true);
  });
});

describe("new club quality and sponsor names", () => {
  it("rejects the non-clubs from the cricket dry run and keeps a club", () => {
    const cases: Array<[string, string[] | undefined, string | null]> = [
      ["Cricketers Arms Hotel", ["lodging", "bar"], "places type lodging"],
      ["Committee Room Restaurant", ["restaurant"], "places type restaurant"],
      ["Shane Warne Stand", ["stadium", "point_of_interest"], "name looks like a stand"],
      ["MCG Warm Up Cricket Pitch", ["stadium"], "name looks like a pitch"],
      ["Cricket Australia", ["point_of_interest"], "name looks like a governing body"],
      ["Ramsden Street Reserve", ["park"], "name looks like a reserve"],
      ["Concept Cricket Academy", [], "name looks like an academy or coaching business"],
      ["MCCA", [], "name is not club-like"],
      ["Maddy Bisht", [], "name is not club-like"],
      ["Alix & Jones", [], "name is not club-like"],
      ["Legends Indoor Sports", [], "name looks like an indoor centre"],
      ["CrickZilla", [], "name is not club-like"],
      ["Richmond Cricket Club", ["stadium", "point_of_interest"], null],
      ["Hawthorn CC", [], null],
      ["Geelong West Giants", [], null],
      ["Belmont Lions Sports Club @ Winter Reserve", ["park"], null],
      ["PA Reserve Cricket Oval", [], "name looks like a reserve"],
    ];
    for (const [name, types, reason] of cases) {
      assert.equal(exclusionReason(name, types), reason, name);
    }
    assert.equal(exclusionReason("Westside", ["sports_club"]), null);
    assert.equal(exclusionReason("Westside", [], "https://westside.play-cricket.com.au"), null);
    assert.equal(suspectNonClubReason("PA Reserve Cricket Oval"), "name looks like a reserve");
    assert.equal(suspectNonClubReason("Geelong West Giants"), null);
    assert.equal(suspectNonClubReason("Richmond Cricket Club"), null);
  });

  it("dedupes a repeated place id inside one run", () => {
    const seen = new Set<string>();
    const first = considerPlace({ placeId: "same", name: "Concept Cricket Academy", types: [] }, seen);
    const second = considerPlace({ placeId: "same", name: "Concept Cricket Academy", types: [] }, seen);
    assert.equal(first.action, "exclude");
    assert.equal(second.action, "duplicate");
  });

  it("strips link boilerplate and falls back to the sponsor domain", () => {
    assert.deepEqual(sanitiseSponsorIdentity("(opens new window)", "https://hola.health"), {
      name: "Hola",
      website: "https://hola.health",
    });
    assert.deepEqual(sanitiseSponsorIdentity("Hola Health (opens new window)", "https://hola.health"), {
      name: "Hola Health",
      website: "https://hola.health",
    });
    assert.equal(sanitiseSponsorIdentity("opens new window", null), null);
    assert.equal(sanitiseSponsorIdentity("X", null), null);
    assert.deepEqual(sanitiseSponsorIdentity("click here", "https://hola.health"), {
      name: "Hola",
      website: "https://hola.health",
    });
    assert.equal(isGoverningBodyWebsite("https://www.cricket.com.au/sponsors"), true);
    assert.equal(isGoverningBodyWebsite("https://carlton.cricket.com.au"), false);

    const club = "Collendina Cobras Cricket Club";
    assert.equal(
      decideSponsor("Collendina Cobras with a fierce cobra and bold text.", "https://cdn.example/logo.png", club).reason,
      "name looks like a sentence",
    );
    assert.equal(decideSponsor("Logo of Mission Foods", "https://missionfoods.com").reason, "name starts with Logo of");
    assert.equal(decideSponsor("Collendina Cobras home ground", null, club).reason, "name contains the club name");
    for (const body of ["Cricket Australia", "Cricket Victoria", "Football Victoria", "Geelong Cricket Association", "Good Sports", "AFL", "NRL"]) {
      const decision = decideSponsor(body, "https://cricket.com.au", club);
      assert.equal(decision.action, "exclude", body);
      assert.equal(decision.reason, "governing body or program");
    }
    assert.equal(decideSponsor("Bendigo Bank", "https://bendigobank.com.au", club).action, "keep");
  });
});

describe("Google Places client", () => {
  it("requests contact fields and no atmosphere fields", () => {
    assert.equal(detailFieldsAvoidAtmosphere(), true);
    assert.equal(PLACE_DETAIL_FIELDS.includes("website"), true);
    assert.equal(PLACE_DETAIL_FIELDS.includes("business_status"), true);
    assert.equal(PLACE_DETAIL_FIELDS.includes("rating"), false);
    const url = nearbySearchUrl({ apiKey: "secret", latitude: -37.8, longitude: 144.9, radiusMeters: 30000, keyword: "cricket club" });
    assert.match(url, /nearbysearch/);
    assert.equal(redactSecrets(url).includes("secret"), false);
  });

  it("parses a closed place and a not-found details response", () => {
    assert.equal(businessStatusOf({ permanently_closed: true }), "CLOSED_PERMANENTLY");
    const closed = parseNearbyResults({
      status: "OK",
      results: [{ place_id: "x", name: "Gone Club", business_status: "CLOSED_TEMPORARILY", geometry: { location: { lat: -33.8, lng: 151.2 } }, types: [] }],
    });
    assert.equal(closed.hits[0]?.businessStatus, "CLOSED_TEMPORARILY");
    assert.equal(parseDetailsBody({ status: "NOT_FOUND" }).place, null);
  });

  it("paginates only when asked, and retries a quota error", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      const page = urls.length === 1 ? { next_page_token: "token-1", results: [{ place_id: "a", name: "A Club", geometry: { location: { lat: 1, lng: 1 } }, types: [] }] } : { results: [] };
      return Response.json({ status: "OK", ...page });
    };
    const sleeps: number[] = [];
    await searchNearbyPages({
      apiKey: "k",
      latitude: -37,
      longitude: 144,
      radiusMeters: 1000,
      keyword: "cricket club",
      pages: 1,
      fetchImpl,
      limiter: { async wait() {} },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.equal(urls.length, 1);
    assert.equal(sleeps.length, 0);

    urls.length = 0;
    await searchNearbyPages({
      apiKey: "k",
      latitude: -37,
      longitude: 144,
      radiusMeters: 1000,
      keyword: "cricket club",
      pages: 2,
      fetchImpl,
      limiter: { async wait() {} },
      sleep: async () => {},
    });
    assert.match(urls[1], /pagetoken=token-1/);
    assert.equal(urls[1].includes("keyword="), false);

    let attempts = 0;
    const retrying: typeof fetch = async () => {
      attempts += 1;
      if (attempts === 1) return Response.json({ status: "OVER_QUERY_LIMIT", error_message: "quota key=secret" });
      return Response.json(DETAILS_FIXTURE);
    };
    const result = await fetchPlaceDetails(
      { apiKey: "secret", fetchImpl: retrying, limiter: { async wait() {} }, sleep: async () => {} },
      "ChIJrichmond",
    );
    assert.equal(attempts, 2);
    assert.equal(result.place?.name, "Richmond Football Club");
  });
});

describe("Hunter enrichment", () => {
  it("prefers a marketing contact and does not call Hunter when the budget is zero", async () => {
    const parsed = parseHunterBody(HUNTER_FIXTURE);
    assert.equal(parsed?.email, "marketing@acmeplumbing.com.au");
    assert.equal(parsed?.contactName, "Ada Ng");
    assert.equal(parsed?.verified, false);
    assert.equal(parsed?.industry, "Construction");
    const sorted = sortHunterEmails([
      { value: "a@x.com", confidence: 99, department: "support" },
      { value: "b@x.com", confidence: 10, department: "executive" },
    ]);
    assert.equal(sorted[0]?.value, "b@x.com");

    const calls: string[] = [];
    const blocked = await lookupHunterContact({
      companyName: "Acme",
      website: "https://acme.test",
      apiKey: "hunter-secret",
      budget: { remaining: 0 },
      fetchImpl: async (input) => {
        calls.push(String(input));
        return Response.json({});
      },
    });
    assert.equal(blocked.calls, 0);
    assert.equal(calls.length, 0);

    const budget = { remaining: 1 };
    const used = await lookupHunterContact({
      companyName: "Acme Plumbing",
      website: "https://acmeplumbing.com.au",
      apiKey: "hunter-secret",
      budget,
      fetchImpl: async () => Response.json(HUNTER_FIXTURE),
    });
    assert.equal(used.calls, 1);
    assert.equal(budget.remaining, 0);
    assert.equal(used.contact?.email, "marketing@acmeplumbing.com.au");
  });

  it("fills an empty email and leaves an existing one", () => {
    const now = "2026-12-15T00:00:00.000Z";
    const contact = parseHunterBody(HUNTER_FIXTURE);
    const write = planHunterUpdate(sponsor(), contact, now);
    assert.equal(write?.sponsor?.contactEmail, "marketing@acmeplumbing.com.au");
    assert.equal(write?.sponsor?.website, "https://acmeplumbing.com.au");
    assert.equal(write?.sponsor?.industry, "Construction");
    const kept = planHunterUpdate(sponsor({ contactEmail: "ada@acme.test", industry: "Legal" }), contact, now);
    assert.equal(kept?.sponsor?.contactEmail, undefined);
    assert.equal(kept?.sponsor?.industry, undefined);
  });

  it("caps the queue and skips sponsors that already have an email", () => {
    const queued = planHunterTargets(
      [
        sponsor({ id: "has", contactEmail: "a@b.com", website: "https://a.test" }),
        sponsor({ id: "b", website: "https://b.test" }),
        sponsor({ id: "a", website: null }),
      ],
      1,
      new Set(["b"]),
    );
    assert.deepEqual(queued.map((row) => row.id), ["a"]);
  });
});

describe("SQL guard and reports", () => {
  it("allows club reads and upserts, and refuses deletes and other tables", () => {
    assert.doesNotThrow(() => assertSafeSql(SELECT_CLUBS.text));
    const update = buildClubUpdate("club-1", { phone: "03 9000 0000", lastScraped: "2026-12-15T00:00:00.000Z" }, "2026-12-15T00:00:00.000Z");
    assert.ok(update);
    assert.doesNotThrow(() => assertSafeSql(update.text));
    assert.match(update.text, /"phone" = \$1/);
    assert.match(update.text, /"lastScraped" = \$2::timestamptz/);
    assert.equal(update.text.toLowerCase().includes("delete"), false);

    const insert = buildClubInsert("club-2", { name: "New Club", googlePlaceId: "ChIJnew", state: "VIC" }, "2026-12-15T00:00:00.000Z");
    assert.match(insert.text, /ON CONFLICT \("googlePlaceId"\)/);
    assert.doesNotThrow(() => assertSafeSql(insert.text));

    const sponsorUpdate = buildSponsorUpdate("s1", { contactEmail: "a@b.com", emailVerified: true, lastVerified: "2026-12-15T00:00:00.000Z" }, "2026-12-15T00:00:00.000Z");
    assert.equal(sponsorUpdate?.values.length, 5);
    assert.match(sponsorUpdate?.text ?? "", /\$4::timestamptz/);

    assert.throws(() => assertSafeSql('DELETE FROM "Club" WHERE id = $1'), /SELECT, INSERT, and UPDATE/);
    assert.throws(() => assertSafeSql('UPDATE "User" SET name = $1'), /User/);
    assert.throws(() => assertSafeSql('SELECT id FROM "Search"'), /Search/);
    assert.throws(() => assertSafeSql('TRUNCATE "Sponsor"'), /SELECT, INSERT, and UPDATE/);

    const statement = statementFor(
      { entity: "club_sponsor", action: "demote", id: "link-1", fields: [], flags: [], link: { clubId: "c", sponsorId: "s", seasonYear: 2026, isCurrentSeason: false } },
      "2026-12-15T00:00:00.000Z",
    );
    assert.match(statement?.text ?? "", /"isCurrentSeason" = false/);
    assert.doesNotThrow(() => assertSafeSql(statement?.text ?? ""));
  });

  it("escapes CSV and keeps the closed flag visible", () => {
    const csv = writesToCsv([
      {
        entity: "club",
        action: "update",
        id: "club-1",
        fields: [{ field: "name", from: 'Richmond "Tigers"', to: "Richmond Football Club" }],
        flags: ["CLOSED_TEMPORARILY"],
        note: "kept",
        club: { name: "Richmond Football Club" },
      },
    ]);
    assert.match(csv, /""Tigers""/);
    assert.match(csv, /flag_closed/);
    assert.match(csv, /CLOSED_TEMPORARILY/);
  });
});

describe("cost, grid, and CLI defaults", () => {
  it("prices a full one-page sweep from the December 2026 legacy SKUs", () => {
    assert.equal(SEARCH_CENTRES.length, 48);
    assert.equal(SPORT_QUERIES.length, 12);
    assert.equal(everyStateHasACentre(), true);
    assert.equal(discoveryRequestCount({ states: null, sports: null, pages: 1 }), 576);
    assert.equal(discoveryRequestCount({ states: ["VIC"], sports: ["Cricket"], pages: 1 }), 10);

    const illustrated = estimateGoogleCost({ nearbySearch: 576, textSearch: 0, placeDetails: 2844 });
    assert.equal(illustrated.withMonthlyFreeCapUsd, 7.26);
    assert.equal(illustrated.withoutMonthlyFreeCapUsd, 79.92);

    const withNewClubs = estimateGoogleCost({ nearbySearch: 576, textSearch: 0, placeDetails: 4344 });
    assert.equal(withNewClubs.withMonthlyFreeCapUsd, 11.76);
    assert.equal(withNewClubs.withoutMonthlyFreeCapUsd, 109.92);
  });

  it("dry-runs unless --apply is set, and checks state and sport aliases", () => {
    const dry = parseArgs(["--limit", "25", "--state", "victoria", "--sport", "afl"]);
    assert.equal(dry.apply, false);
    assert.deepEqual(dry.states, ["VIC"]);
    assert.deepEqual(dry.sports, ["Football"]);
    assert.equal(dry.discoveryLimit, 25);
    assert.equal(dry.hunterCap, 25);
    assert.equal(parseArgs(["--apply"]).apply, true);
    assert.throws(() => parseArgs(["--apply", "--dry-run"]), UsageError);
    assert.throws(() => parseArgs(["--from-report", "report.json"]), UsageError);
    const fingerprint = filterFingerprint(parseArgs(["--state", "NSW", "--limit", "5"]));
    const again = filterFingerprint(parseArgs(["--limit", "50", "--state", "NSW"]));
    assert.equal(fingerprint.hash, again.hash);
  });

  it("serialises concurrent checkpoint saves", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "refresh-checkpoint-"));
    const file = path.join(directory, "refresh-checkpoint.json");
    const checkpoint = emptyCheckpoint("hash", "label", "2026-12-15T00:00:00.000Z");
    await Promise.all([
      saveCheckpoint(file, checkpoint),
      saveCheckpoint(file, checkpoint),
      saveCheckpoint(file, checkpoint),
    ]);
    const saved = JSON.parse(await readFile(file, "utf8")) as { version: number };
    assert.equal(saved.version, 1);
  });

  it("spaces Google calls", async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const limiter = new RateLimiter(200, async (ms) => {
      sleeps.push(ms);
      clock += ms;
    }, () => clock);
    await limiter.wait();
    await limiter.wait();
    assert.deepEqual(sleeps, [200]);
  });
});
