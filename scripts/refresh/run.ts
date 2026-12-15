import { readFile } from "node:fs/promises";
import { scrapeClubSponsors } from "../../src/services/scraper";
import type { AustralianState } from "../../src/lib/constants";
import { HELP, UsageError, filterFingerprint, parseArgs, type RefreshArgs } from "./args";
import { isMutating, rememberReturnedId, remapWrite, sortWrites, statementFor, type IdMaps } from "./apply";
import { emptyCheckpoint, loadCheckpoint, saveCheckpoint, type CachedScrape, type Checkpoint } from "./checkpoint";
import { explainDatabaseError, withDatabase, type RefreshDatabase } from "./db";
import { considerPlace, exclusionReason, suspectNonClubReason } from "./club-quality";
import { centresFor, cellKey, queriesFor, type SearchCentre, type SportQuery } from "./grid";
import {
  fetchPlaceDetails,
  searchNearbyPages,
  searchText,
  textQueryForClub,
  type GoogleClientOptions,
} from "./google";
import { lookupHunterContact, planHunterUpdate, type HunterBudget } from "./hunter";
import { createId } from "./ids";
import {
  ClubIndex,
  SponsorIndex,
  acceptTextSearchMatch,
  attachLastScraped,
  classifyDiscoveryHit,
  dedupeNearbyHits,
  planExistingClub,
  planHunterTargets,
  planNewClub,
  planNonAuClub,
  planScrapedSponsor,
  planSeasonLinks,
  selectPendingClubs,
  sponsorPlanKey,
  summariseCounts,
} from "./match";
import { canonicalWebsite, deriveAddressLocation, normaliseState } from "./normalise";
import { decideSponsor, isGoverningBodyWebsite } from "./sponsors";
import { RateLimiter } from "./rate-limit";
import { buildReport, readReport, writeReportFiles } from "./report";
import type { ApiUsage, ExcludedPlace, ExcludedSponsor, ExistingClub, ExistingLink, ExistingSponsor, HunterTarget, NormalisedPlace, PlannedWrite } from "./types";
import { SEASON_LABEL } from "./types";

interface ClubWork {
  id: string;
  existing: ExistingClub | null;
  place: NormalisedPlace | null;
  write: PlannedWrite | null;
  website: string | null;
  placeId: string | null;
  isNew: boolean;
}

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(HELP);
    return 0;
  }

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new UsageError("DATABASE_URL is required. Use the Neon connection string. The script connects with the Neon serverless driver on port 443.");
  }
  if (!args.fromReport && !env.GOOGLE_MAPS_API_KEY) {
    throw new UsageError("GOOGLE_MAPS_API_KEY is required. Use the server key, not NEXT_PUBLIC_GOOGLE_MAPS_API_KEY.");
  }
  if (args.apply && args.enrichContacts && !env.HUNTER_API_KEY) {
    throw new UsageError("HUNTER_API_KEY is required when --apply --enrich-contacts is set.");
  }

  if (args.fromReport) {
    return applyFromReport(args, databaseUrl, env.HUNTER_API_KEY);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const fingerprint = filterFingerprint(args);
  const checkpoint = await openCheckpoint(args, fingerprint, nowIso);
  const runUsage: ApiUsage = { nearbySearch: 0, textSearch: 0, placeDetails: 0 };
  let saveQueue: Promise<void> = Promise.resolve();
  const queueSave = () => {
    saveQueue = saveQueue.then(() => saveCheckpoint(args.checkpointPath, checkpoint)).catch((error) => {
      log(`Checkpoint save failed: ${error instanceof Error ? error.message : error}`);
    });
  };
  process.once("SIGINT", () => {
    void saveCheckpoint(args.checkpointPath, checkpoint).finally(() => process.exit(130));
  });

  log(args.apply ? "Apply mode. Upserts run after the report is built." : "Dry-run. Google and club websites are contacted. The database is not written.");
  log(`Season ${args.seasonYear} (${args.seasonYear === 2026 ? SEASON_LABEL : "custom"}). Checkpoint ${args.checkpointPath}.`);

  let clubs: ExistingClub[];
  let sponsors: ExistingSponsor[];
  let links: ExistingLink[];
  try {
    const loaded = await withDatabase(databaseUrl, async (db) => ({
      clubs: await db.loadClubs(),
      sponsors: await db.loadSponsors(),
      links: await db.loadLinks(),
    }));
    clubs = loaded.clubs;
    sponsors = loaded.sponsors;
    links = loaded.links;
  } catch (error) {
    throw new Error(explainDatabaseError(error));
  }
  log(`Loaded ${clubs.length} clubs, ${sponsors.length} sponsors, ${links.length} sponsorship links.`);
  const nonAuClubs = clubs.filter(
    (club) => deriveAddressLocation(club.address, club.latitude, club.longitude).country === "non_au",
  );
  log(`${nonAuClubs.length} clubs have an address outside Australia. They are flagged and not deleted.`);
  const suspectClubs = clubs.filter((club) => {
    if (args.sports?.length && club.sport && !args.sports.includes(club.sport)) return false;
    if (args.sports?.length && !club.sport && !args.sports.some((sport) => club.name.toLowerCase().includes(sport.toLowerCase()))) {
      return false;
    }
    return suspectNonClubReason(club.name) != null;
  });
  log(`${suspectClubs.length} existing clubs look like grounds or other non-clubs. They are flagged and not deleted.`);

  const index = new ClubIndex(clubs);
  const sponsorIndex = new SponsorIndex(sponsors);
  const appliedClubIds = new Set(checkpoint.appliedClubIds);
  const resolvedPlaceIds = new Set([...checkpoint.resolvedPlaceIds, ...checkpoint.appliedPlaceIds]);
  const pending = args.skipExisting
    ? []
    : selectPendingClubs(clubs, appliedClubIds, {
        states: args.states,
        sports: args.sports,
        limit: args.limit,
      });
  log(`Refreshing ${pending.length} existing clubs${args.limit ? ` (limit ${args.limit})` : ""}.`);

  const limiter = new RateLimiter(Math.round(1000 / args.googleQps));
  const google: GoogleClientOptions = {
    apiKey: env.GOOGLE_MAPS_API_KEY as string,
    limiter,
  };
  const work: ClubWork[] = [];
  const reportWrites: PlannedWrite[] = [
    ...nonAuClubs.map((club) => planNonAuClub(club)),
    ...suspectClubs.map((club) => ({
      entity: "club" as const,
      action: "suspect_non_club" as const,
      id: club.id,
      fields: [],
      flags: ["suspect_non_club"],
      planKey: club.id,
      note: `${suspectNonClubReason(club.name)}. The row was left in place.`,
    })),
  ];
  const toResolve: string[] = [];
  let unchanged = 0;

  for (const club of pending) {
    const place = await placeForExistingClub(club, google, checkpoint, index, runUsage, queueSave);
    const planned = planExistingClub(club, place, { sportFallback: null, missingStatus: place ? undefined : "no confident match" });
    if (!planned) unchanged += 1;
    const website = canonicalWebsite(planned?.club?.website ?? place?.website ?? club.website);
    work.push({
      id: club.id,
      existing: club,
      place,
      write: planned,
      website,
      placeId: place?.placeId ?? club.googlePlaceId,
      isNew: false,
    });
    if (work.length % 25 === 0) log(`Checked ${work.length} of ${pending.length} existing clubs.`);
  }

  let discovered = 0;
  let excluded: ExcludedPlace[] = [];
  let excludedSponsors: ExcludedSponsor[] = [];
  if (!args.skipDiscovery) {
    const discovery = await discoverClubs({
      args,
      google,
      checkpoint,
      index,
      resolvedPlaceIds,
      work,
      reportWrites,
      toResolve,
      runUsage,
      queueSave,
    });
    discovered = discovery.accepted;
    excluded = discovery.excluded;
  }

  const extraNotes: string[] = [];
  if (!args.skipSponsors) {
    const scraped = await scrapeAndPlanSponsors({
      args,
      work,
      links,
      sponsorIndex,
      checkpoint,
      reportWrites,
      queueSave,
      nowIso,
    });
    extraNotes.push(...scraped.notes);
    excludedSponsors = scraped.excludedSponsors;
  }

  for (const item of work) {
    if (item.write) reportWrites.push(item.write);
  }

  const consideredClubIds = work.map((item) => item.id);
  const clubIdsWithChanges = new Set(
    reportWrites.filter((write) => write.entity === "club" && write.id && write.action !== "scrape_error").map((write) => write.id),
  );
  unchanged = work.filter((item) => !clubIdsWithChanges.has(item.id)).length;
  const hunterQueue = hunterQueueFor(args, work, links, reportWrites, sponsorIndex, new Set(checkpoint.hunterDoneIds));
  const notes = [...standardNotes(args, checkpoint), ...extraNotes];
  let applyErrors: string[] = [];
  let failedClubs = new Set<string>();
  let hunterCalls = 0;

  if (args.apply) {
    try {
      const applied = await withDatabase(databaseUrl, async (db) => {
        const result = await applyPlanned(db, reportWrites, args.batchSize, nowIso);
        if (args.enrichContacts) {
          const hunter = await runHunter({
            queue: hunterQueue,
            maps: result.maps,
            sponsors: sponsorIndex.all(),
            apiKey: env.HUNTER_API_KEY as string,
            budget: { remaining: args.hunterCap },
            checkpoint,
            db,
            nowIso,
            batchSize: args.batchSize,
          });
          hunterCalls = hunter.calls;
          result.errors.push(...hunter.errors);
          reportWrites.push(...hunter.writes);
        }
        return result;
      });
      applyErrors = applied.errors;
      failedClubs = applied.failedClubs;
    } catch (error) {
      await saveCheckpoint(args.checkpointPath, checkpoint);
      throw new Error(explainDatabaseError(error));
    }
    for (const id of consideredClubIds) {
      if (!failedClubs.has(id) && !checkpoint.appliedClubIds.includes(id)) checkpoint.appliedClubIds.push(id);
    }
    for (const item of work) {
      if (item.isNew && item.placeId && !failedClubs.has(item.id) && !checkpoint.appliedPlaceIds.includes(item.placeId)) {
        checkpoint.appliedPlaceIds.push(item.placeId);
      }
    }
  }

  for (const placeId of toResolve) {
    if (!checkpoint.resolvedPlaceIds.includes(placeId)) checkpoint.resolvedPlaceIds.push(placeId);
  }
  await saveCheckpoint(args.checkpointPath, checkpoint);
  await saveQueue;

  const summary = summariseCounts(reportWrites, {
    clubsConsidered: work.length,
    clubsUnchanged: unchanged,
    hunterCalls,
    applyErrors: applyErrors.length,
  });
  const report = buildReport({
    mode: args.apply ? "apply" : "dry-run",
    generatedAt: nowIso,
    seasonYear: args.seasonYear,
    runOptions: publicOptions(args),
    writes: reportWrites,
    excluded,
    excludedSponsors,
    summary,
    apiUsage: runUsage,
    hunterQueue: args.enrichContacts ? hunterQueue : [],
    notes,
    applyErrors,
  });
  const stamp = nowIso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const paths = await writeReportFiles(args.reportDir, stamp, report);
  log(
    `Clubs updated ${summary.clubsUpdated}, inserted ${summary.clubsInserted}, flagged closed ${summary.clubsFlaggedClosed}, new discoveries planned ${discovered}, excluded ${excluded.length}, excluded sponsors ${excludedSponsors.length}, suspect non-clubs ${suspectClubs.length}, non-AU ${nonAuClubs.length}.`,
  );
  log(
    `This run called Nearby ${runUsage.nearbySearch}, Text ${runUsage.textSearch}, Details ${runUsage.placeDetails}. ` +
      `Estimated cost if monthly free caps are still unused: USD ${report.estimatedCostUsd.withMonthlyFreeCapUsd}. ` +
      `If those caps are already used: USD ${report.estimatedCostUsd.withoutMonthlyFreeCapUsd}.`,
  );
  log(`Report: ${paths.jsonPath}`);
  log(`CSV: ${paths.csvPath}`);
  if (!args.apply) {
    log(`Review the report, then apply this batch with the same filters: npx tsx scripts/refresh-data.ts --apply${flagEcho(args)}`);
  }
  return applyErrors.length > 0 ? 2 : 0;
}

async function applyFromReport(args: RefreshArgs, databaseUrl: string, hunterKey: string | undefined): Promise<number> {
  const report = readReport(await readFile(args.fromReport as string, "utf8"));
  const nowIso = new Date().toISOString();
  const applied = await withDatabase(databaseUrl, async (db) => {
    const result = await applyPlanned(db, report.writes, args.batchSize, nowIso);
    const hunterWrites: PlannedWrite[] = [];
    let calls = 0;
    if (args.enrichContacts) {
      const sponsors = await db.loadSponsors();
      const hunter = await runHunter({
        queue: report.hunterQueue ?? [],
        maps: result.maps,
        sponsors,
        apiKey: hunterKey as string,
        budget: { remaining: args.hunterCap },
        checkpoint: { hunterDoneIds: [] },
        db,
        nowIso,
        batchSize: args.batchSize,
      });
      calls = hunter.calls;
      result.errors.push(...hunter.errors);
      hunterWrites.push(...hunter.writes);
    }
    return { errors: result.errors, calls, hunterWrites };
  }).catch((error) => {
    throw new Error(explainDatabaseError(error));
  });

  const stamp = nowIso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const written = buildReport({
    mode: "apply",
    generatedAt: nowIso,
    seasonYear: report.seasonYear,
    runOptions: { fromReport: args.fromReport, enrichContacts: args.enrichContacts, hunterCap: args.hunterCap },
    writes: [...report.writes, ...applied.hunterWrites],
    summary: summariseCounts([...report.writes, ...applied.hunterWrites], {
      hunterCalls: applied.calls,
      applyErrors: applied.errors.length,
    }),
    apiUsage: { nearbySearch: 0, textSearch: 0, placeDetails: 0 },
    hunterQueue: [],
    notes: ["Applied from a reviewed report. Google was not called."],
    applyErrors: applied.errors,
  });
  const paths = await writeReportFiles(args.reportDir, `${stamp}-applied`, written);
  log(`Applied ${args.fromReport}. Errors: ${applied.errors.length}. Report: ${paths.jsonPath}`);
  return applied.errors.length > 0 ? 2 : 0;
}

async function openCheckpoint(
  args: RefreshArgs,
  fingerprint: { hash: string; label: string },
  nowIso: string,
): Promise<Checkpoint> {
  if (args.fresh) return emptyCheckpoint(fingerprint.hash, fingerprint.label, nowIso);
  const existing = await loadCheckpoint(args.checkpointPath);
  if (!existing) return emptyCheckpoint(fingerprint.hash, fingerprint.label, nowIso);
  if (existing.filterHash !== fingerprint.hash) {
    throw new UsageError(
      `Checkpoint filters differ (${existing.filterLabel}). Pass --fresh to ignore it, or rerun with the same --state, --sport, --pages, --radius-km, and skip flags.`,
    );
  }
  log(`Resuming checkpoint started ${existing.startedAt}. ${existing.appliedClubIds.length} clubs already applied.`);
  return existing;
}

async function placeForExistingClub(
  club: ExistingClub,
  google: GoogleClientOptions,
  checkpoint: Checkpoint,
  index: ClubIndex,
  usage: ApiUsage,
  queueSave: () => void,
): Promise<NormalisedPlace | null> {
  if (club.googlePlaceId) {
    return cachedOrFetchDetails(club.googlePlaceId, google, checkpoint, usage, queueSave);
  }
  const cached = checkpoint.textSearchByClubId[club.id];
  if (cached) {
    return cached.placeId ? cachedOrFetchDetails(cached.placeId, google, checkpoint, usage, queueSave) : null;
  }
  const text = await searchText(google, textQueryForClub(club));
  countCall(usage, checkpoint, "textSearch");
  const hit = text.hits.find((candidate) => acceptTextSearchMatch(club.name, candidate.name));
  const owner = hit ? index.match({ placeId: hit.placeId, name: hit.name, suburb: null, state: null }) : null;
  const stolen = owner?.kind === "place_id" && owner.club.id !== club.id;
  checkpoint.textSearchByClubId[club.id] = {
    status: stolen ? "AMBIGUOUS" : hit ? "OK" : text.status,
    placeId: hit && !stolen ? hit.placeId : null,
  };
  queueSave();
  if (!hit || stolen) return null;
  return cachedOrFetchDetails(hit.placeId, google, checkpoint, usage, queueSave);
}

async function cachedOrFetchDetails(
  placeId: string,
  google: GoogleClientOptions,
  checkpoint: Checkpoint,
  usage: ApiUsage,
  queueSave: () => void,
): Promise<NormalisedPlace | null> {
  const cached = checkpoint.detailsByPlaceId[placeId];
  if (cached) return cached.place;
  const fetched = await fetchPlaceDetails(google, placeId);
  countCall(usage, checkpoint, "placeDetails");
  checkpoint.detailsByPlaceId[placeId] = fetched;
  queueSave();
  return fetched.place;
}

async function discoverClubs(options: {
  args: RefreshArgs;
  google: GoogleClientOptions;
  checkpoint: Checkpoint;
  index: ClubIndex;
  resolvedPlaceIds: Set<string>;
  work: ClubWork[];
  reportWrites: PlannedWrite[];
  toResolve: string[];
  runUsage: ApiUsage;
  queueSave: () => void;
}): Promise<{ accepted: number; excluded: ExcludedPlace[] }> {
  const centres = centresFor(options.args.states);
  const queries = queriesFor(options.args.sports);
  const limit = options.args.discoveryLimit;
  const plannedIds = new Set(options.work.map((item) => item.id));
  const seenPlaceIds = new Set<string>();
  const excluded: ExcludedPlace[] = [];
  let accepted = 0;
  log(`Discovery grid: ${centres.length} centres x ${queries.length} keywords x ${options.args.pages} page(s).`);

  for (const centre of centres) {
    for (const query of queries) {
      if (limit != null && accepted >= limit) return { accepted, excluded };
      const hits = await cellHits(centre, query, options);
      for (const hit of hits) {
        if (limit != null && accepted >= limit) return { accepted, excluded };
        const decision = considerPlace(hit, seenPlaceIds);
        if (decision.action === "duplicate") continue;
        const classification = classifyDiscoveryHit(hit, options.index, options.resolvedPlaceIds);
        if (classification === "permanently_closed") {
          options.reportWrites.push(
            planNewClub({
              id: "",
              place: hitToPlace(hit, centre.state),
              sportFallback: query.sport,
              stateFallback: centre.state,
            }),
          );
          options.toResolve.push(hit.placeId);
          continue;
        }
        if (classification !== "candidate") continue;
        if (decision.action === "exclude") {
          excluded.push({ placeId: hit.placeId, name: hit.name, reason: decision.reason, types: hit.types });
          options.toResolve.push(hit.placeId);
          continue;
        }
        const place = await cachedOrFetchDetails(hit.placeId, options.google, options.checkpoint, options.runUsage, options.queueSave);
        if (!place) {
          options.toResolve.push(hit.placeId);
          continue;
        }
        const detailedReason = exclusionReason(
          place.name,
          place.types.length > 0 ? place.types : hit.types,
          place.website,
        );
        if (detailedReason) {
          excluded.push({ placeId: place.placeId, name: place.name, reason: detailedReason, types: place.types });
          options.toResolve.push(place.placeId);
          continue;
        }
        const state = normaliseState(place.state);
        if (options.args.states && state && !options.args.states.includes(state)) {
          options.toResolve.push(place.placeId);
          continue;
        }
        const match = options.index.match(place);
        if ((match.kind === "place_id" || match.kind === "name_suburb") && plannedIds.has(match.club.id)) {
          continue;
        }
        if (match.kind === "place_id" || match.kind === "name_suburb") {
          const write = planExistingClub(match.club, place, { sportFallback: query.sport });
          if (match.kind === "name_suburb" && match.alternatePlaceId && write) {
            write.note = `${write.note ?? ""} Alternate place id ${match.alternatePlaceId} was not written onto ${match.club.id}.`.trim();
          }
          options.work.push({
            id: match.club.id,
            existing: match.club,
            place,
            write,
            website: canonicalWebsite(write?.club?.website ?? place.website ?? match.club.website),
            placeId: place.placeId,
            isNew: false,
          });
          plannedIds.add(match.club.id);
          continue;
        }
        if (match.kind === "ambiguous") {
          options.reportWrites.push({
            entity: "club",
            action: "ambiguous",
            id: null,
            fields: [],
            flags: [],
            planKey: place.placeId,
            note: `${place.name} in ${place.suburb ?? "an unknown suburb"} matches ${match.clubs.map((club) => club.id).join(", ")}. No row was changed.`,
          });
          options.toResolve.push(place.placeId);
          continue;
        }
        const id = stableId(options.checkpoint, `club:${place.placeId}`);
        const write = planNewClub({
          id,
          place,
          sportFallback: query.sport,
          stateFallback: centre.state,
        });
        if (write.action !== "insert") {
          options.reportWrites.push(write);
          options.toResolve.push(place.placeId);
          continue;
        }
        options.index.add({
          id,
          name: place.name,
          sport: write.club?.sport ?? null,
          address: place.address,
          suburb: place.suburb,
          state: write.club?.state ?? null,
          postcode: place.postcode,
          latitude: place.latitude,
          longitude: place.longitude,
          website: place.website,
          phone: place.phone,
          googlePlaceId: place.placeId,
          lastScraped: null,
          updatedAt: null,
        });
        options.work.push({
          id,
          existing: null,
          place,
          write,
          website: canonicalWebsite(place.website),
          placeId: place.placeId,
          isNew: true,
        });
        plannedIds.add(id);
        accepted += 1;
      }
    }
  }
  return { accepted, excluded };
}

async function cellHits(
  centre: SearchCentre,
  query: SportQuery,
  options: {
    args: RefreshArgs;
    google: GoogleClientOptions;
    checkpoint: Checkpoint;
    runUsage: ApiUsage;
    queueSave: () => void;
  },
): Promise<ReturnType<typeof dedupeNearbyHits>["kept"]> {
  const key = cellKey(centre, query.keyword);
  const cached = options.checkpoint.nearbyByCell[key];
  if (cached) return dedupeNearbyHits(cached).kept;
  const searched = await searchNearbyPages({
    ...options.google,
    latitude: centre.latitude,
    longitude: centre.longitude,
    radiusMeters: Math.round(options.args.radiusKm * 1000),
    keyword: query.keyword,
    pages: options.args.pages,
  });
  countCall(options.runUsage, options.checkpoint, "nearbySearch", searched.requests);
  const deduped = dedupeNearbyHits(searched.hits);
  options.checkpoint.nearbyByCell[key] = deduped.kept;
  options.queueSave();
  return deduped.kept;
}

function hitToPlace(hit: { placeId: string; name: string; address: string | null; latitude: number | null; longitude: number | null; types: string[]; businessStatus: NormalisedPlace["businessStatus"] }, state: AustralianState): NormalisedPlace {
  return {
    placeId: hit.placeId,
    name: hit.name,
    address: hit.address,
    suburb: null,
    state,
    postcode: null,
    country: "AU",
    latitude: hit.latitude,
    longitude: hit.longitude,
    website: null,
    phone: null,
    types: hit.types,
    businessStatus: hit.businessStatus,
  };
}

async function scrapeAndPlanSponsors(options: {
  args: RefreshArgs;
  work: ClubWork[];
  links: ExistingLink[];
  sponsorIndex: SponsorIndex;
  checkpoint: Checkpoint;
  reportWrites: PlannedWrite[];
  queueSave: () => void;
  nowIso: string;
}): Promise<{ notes: string[]; excludedSponsors: ExcludedSponsor[] }> {
  const notes: string[] = [];
  const excludedSponsors: ExcludedSponsor[] = [];
  let missingWebsite = 0;
  const targets = options.work.filter((item) => item.website && !isGoverningBodyWebsite(item.website));
  log(`Scraping sponsor pages for ${targets.length} clubs with a website.`);
  await mapPool(targets, options.args.scrapeConcurrency, async (item) => {
    const website = item.website as string;
    const cached = options.checkpoint.scrapesByClubId[item.id];
    if (cached && cached.website === website) return;
    try {
      const result = await scrapeClubSponsors(website);
      const snapshot: CachedScrape = {
        website,
        ok: result.sponsors.length > 0 || result.errors.length === 0,
        sponsors: result.sponsors.map((sponsor) => ({
          name: sponsor.name,
          websiteUrl: sponsor.websiteUrl,
          tier: sponsor.tier,
          sourceUrl: sponsor.sourceUrl,
        })),
        errors: result.errors,
      };
      options.checkpoint.scrapesByClubId[item.id] = snapshot;
    } catch (error) {
      options.checkpoint.scrapesByClubId[item.id] = {
        website,
        ok: false,
        sponsors: [],
        errors: [error instanceof Error ? error.message : String(error)],
      };
    }
    options.queueSave();
  });

  for (const item of options.work) {
    if (!item.website) {
      missingWebsite += 1;
      continue;
    }
    if (isGoverningBodyWebsite(item.website)) {
      const label = item.existing?.name ?? item.place?.name ?? item.id;
      notes.push(`${label}: skipped sponsor scrape because the website is a national or state governing body.`);
      continue;
    }
    const snapshot = options.checkpoint.scrapesByClubId[item.id];
    if (!snapshot) continue;
    if (!snapshot.ok) {
      options.reportWrites.push({
        entity: "club",
        action: "scrape_error",
        id: item.id,
        fields: [],
        flags: [],
        note: snapshot.errors.join("; ") || "Sponsor scrape failed. Existing sponsorships were left unchanged.",
      });
      continue;
    }
    if (item.existing && (!item.write || item.write.action === "place_not_found" || item.write.action === "non_australian")) {
      options.reportWrites.push(attachLastScraped(null, item.existing, options.nowIso));
    } else if (item.existing) {
      item.write = attachLastScraped(item.write, item.existing, options.nowIso);
    } else if (item.write?.club) {
      item.write.club.lastScraped = options.nowIso;
      item.write.fields.push({ field: "lastScraped", from: null, to: options.nowIso });
    }
    if (snapshot.errors.length > 0) {
      options.reportWrites.push({
        entity: "club",
        action: "scrape_error",
        id: item.id,
        fields: [],
        flags: [],
        note: `Scrape warnings: ${snapshot.errors.join("; ")}`,
      });
    }
    const linkedIds = new Set(options.links.filter((link) => link.clubId === item.id).map((link) => link.sponsorId));
    const matched: Array<{ sponsorId: string; tier?: string | null; sourceUrl?: string | null }> = [];
    let unresolved = false;
    const clubName = item.existing?.name ?? item.place?.name ?? "";
    for (const scraped of snapshot.sponsors) {
      const decision = decideSponsor(scraped.name, scraped.websiteUrl, clubName);
      if (decision.action === "exclude") {
        excludedSponsors.push({
          name: scraped.name,
          reason: decision.reason ?? "excluded",
          clubId: item.id,
          clubName,
          website: decision.website,
        });
        continue;
      }
      const scrapedSponsor = { ...scraped, name: decision.name, websiteUrl: decision.website ?? scraped.websiteUrl };
      const key = sponsorPlanKey(scrapedSponsor.name, canonicalWebsite(scrapedSponsor.websiteUrl));
      const planned = planScrapedSponsor(scrapedSponsor, options.sponsorIndex, linkedIds, stableId(options.checkpoint, `sponsor:${key}`));
      if (planned.write) options.reportWrites.push(planned.write);
      if (planned.note) notes.push(planned.note);
      if (planned.unresolved) unresolved = true;
      if (planned.sponsorId) {
        matched.push({ sponsorId: planned.sponsorId, tier: scraped.tier, sourceUrl: scraped.sourceUrl });
      }
    }
    const season = planSeasonLinks({
      clubId: item.id,
      seasonYear: options.args.seasonYear,
      scrapeOk: true,
      matched,
      unresolved,
      links: options.links,
      idsFor: (key) => stableId(options.checkpoint, `link:${key}`),
    });
    options.reportWrites.push(...season.writes);
    if (season.note) {
      const label = item.existing?.name ?? item.place?.name ?? item.id;
      notes.push(`${label}: ${season.note}`);
    }
  }
  if (missingWebsite > 0) {
    notes.push(`${missingWebsite} clubs have no website, so their sponsors were not scraped.`);
  }
  return { notes, excludedSponsors };
}

function hunterQueueFor(
  args: RefreshArgs,
  work: ClubWork[],
  links: ExistingLink[],
  writes: PlannedWrite[],
  sponsors: SponsorIndex,
  done: ReadonlySet<string>,
): HunterTarget[] {
  if (!args.enrichContacts) return [];
  const clubIds = new Set(work.map((item) => item.id));
  const sponsorIds = new Set<string>();
  for (const link of links) {
    if (clubIds.has(link.clubId)) sponsorIds.add(link.sponsorId);
  }
  for (const write of writes) {
    if (write.entity === "sponsor" && write.id) sponsorIds.add(write.id);
    if (write.link && clubIds.has(write.link.clubId)) sponsorIds.add(write.link.sponsorId);
  }
  const ordered = sponsors.all().filter((sponsor) => sponsorIds.has(sponsor.id));
  return planHunterTargets(ordered, args.hunterCap, done).map((sponsor) => ({
    sponsorId: sponsor.id,
    companyName: sponsor.companyName,
    website: sponsor.website,
  }));
}

async function runHunter(options: {
  queue: HunterTarget[];
  sponsors: ExistingSponsor[];
  apiKey: string;
  maps: IdMaps;
  budget: HunterBudget;
  checkpoint: { hunterDoneIds: string[] };
  db: RefreshDatabase;
  nowIso: string;
  batchSize: number;
}): Promise<{ calls: number; errors: string[]; writes: PlannedWrite[] }> {
  const writes: PlannedWrite[] = [];
  const errors: string[] = [];
  let calls = 0;
  const byId = new Map(options.sponsors.map((sponsor) => [sponsor.id, sponsor]));
  for (const target of options.queue) {
    if (options.budget.remaining <= 0) break;
    if (options.checkpoint.hunterDoneIds.includes(target.sponsorId)) continue;
    const lookup = await lookupHunterContact({
      companyName: target.companyName,
      website: target.website,
      apiKey: options.apiKey,
      budget: options.budget,
      fetchImpl: fetch,
    });
    calls += lookup.calls;
    options.checkpoint.hunterDoneIds.push(target.sponsorId);
    if (lookup.error) errors.push(`${target.companyName}: ${lookup.error}`);
    const sponsor = byId.get(target.sponsorId);
    if (sponsor && lookup.contact) {
      const actualId = options.maps.sponsors.get(target.sponsorId) ?? target.sponsorId;
      const write = planHunterUpdate({ ...sponsor, id: actualId }, lookup.contact, options.nowIso);
      if (write) writes.push(write);
    }
    if (lookup.stopped) break;
  }
  if (writes.length > 0) {
    const applied = await applyPlanned(options.db, writes, options.batchSize, options.nowIso);
    errors.push(...applied.errors);
  }
  log(`Hunter calls: ${calls}. Contact updates planned: ${writes.length}.`);
  return { calls, errors, writes };
}

async function applyPlanned(
  db: RefreshDatabase,
  writes: PlannedWrite[],
  batchSize: number,
  nowIso: string,
): Promise<{ errors: string[]; failedClubs: Set<string>; maps: IdMaps }> {
  const maps: IdMaps = { clubs: new Map(), sponsors: new Map() };
  const mutating = sortWrites(writes.filter(isMutating));
  const errors: string[] = [];
  const failedClubs = new Set<string>();
  const failedSponsors = new Set<string>();
  for (let offset = 0; offset < mutating.length; offset += batchSize) {
    const batch = mutating.slice(offset, offset + batchSize);
    await db.transaction(async (query) => {
      for (let index = 0; index < batch.length; index++) {
        const original = batch[index];
        const write = remapWrite(original, maps);
        if (
          original.link &&
          (failedClubs.has(original.link.clubId) || failedSponsors.has(original.link.sponsorId))
        ) {
          failedClubs.add(original.link.clubId);
          errors.push(`Skipped link ${original.id ?? ""} because an earlier write failed.`);
          continue;
        }
        const statement = statementFor(write, nowIso);
        if (!statement) continue;
        const savepoint = `row_sp_${index}`;
        await query({ text: `SAVEPOINT ${savepoint}`, values: [] });
        try {
          const result = await query(statement);
          await query({ text: `RELEASE SAVEPOINT ${savepoint}`, values: [] });
          const returned = result.rows[0]?.id;
          rememberReturnedId(original, typeof returned === "string" ? returned : null, maps);
        } catch (error) {
          await query({ text: `ROLLBACK TO SAVEPOINT ${savepoint}`, values: [] });
          await query({ text: `RELEASE SAVEPOINT ${savepoint}`, values: [] });
          const message = error instanceof Error ? error.message : String(error);
          errors.push(`${original.entity} ${original.action} ${original.id ?? ""}: ${message}`);
          if (original.entity === "club" && original.id) failedClubs.add(original.id);
          if (original.entity === "sponsor" && original.id) failedSponsors.add(original.id);
          if (original.link) failedClubs.add(original.link.clubId);
        }
      }
    });
    log(`Applied ${Math.min(offset + batch.length, mutating.length)} of ${mutating.length} writes.`);
  }
  return { errors, failedClubs, maps };
}

function countCall(usage: ApiUsage, checkpoint: Checkpoint, key: keyof ApiUsage, amount = 1): void {
  usage[key] += amount;
  checkpoint.sweepApiUsage[key] += amount;
}

function stableId(checkpoint: Checkpoint, key: string): string {
  const existing = checkpoint.plannedIds[key];
  if (existing) return existing;
  const id = createId();
  checkpoint.plannedIds[key] = id;
  return id;
}

function standardNotes(args: RefreshArgs, checkpoint: Checkpoint): string[] {
  return [
    "No rows are deleted. User, Account, Payment, Search, SearchResult, and EmailOutreach are not read or written.",
    `Current season is ClubSponsor.seasonYear ${args.seasonYear}, which is the ${args.seasonYear === 2026 ? SEASON_LABEL : args.seasonYear} season.`,
    "isCurrentSeason is cleared only when a scrape succeeds and every scraped sponsor was matched. An empty or failed scrape leaves current links as they are.",
    "Closed clubs stay in the database. Permanently closed places that are not already stored are listed and not inserted.",
    "Hunter is not called during a dry-run. --apply --enrich-contacts spends at most --hunter-cap Hunter requests.",
    `Sweep totals so far, including earlier resumed calls: Nearby ${checkpoint.sweepApiUsage.nearbySearch}, Text ${checkpoint.sweepApiUsage.textSearch}, Details ${checkpoint.sweepApiUsage.placeDetails}.`,
    "Monthly Google free caps are shared with the live app. The with-cap estimate assumes this run is the first billable Places usage of the month.",
    "The checkpoint caches Places and scrape responses. Pass --fresh to ignore that cache and call the APIs again.",
  ];
}

function publicOptions(args: RefreshArgs): Record<string, unknown> {
  return {
    apply: args.apply,
    limit: args.limit,
    discoveryLimit: args.discoveryLimit,
    states: args.states,
    sports: args.sports,
    seasonYear: args.seasonYear,
    pages: args.pages,
    radiusKm: args.radiusKm,
    googleQps: args.googleQps,
    enrichContacts: args.enrichContacts,
    hunterCap: args.hunterCap,
    skipExisting: args.skipExisting,
    skipDiscovery: args.skipDiscovery,
    skipSponsors: args.skipSponsors,
    fresh: args.fresh,
  };
}

function flagEcho(args: RefreshArgs): string {
  const parts: string[] = [];
  if (args.limit) parts.push(`--limit ${args.limit}`);
  if (args.states) parts.push(`--state ${args.states.join(",")}`);
  if (args.sports) {
    for (const sport of args.sports) parts.push(`--sport ${sport.includes(" ") ? `"${sport}"` : sport}`);
  }
  if (args.skipSponsors) parts.push("--skip-sponsors");
  if (args.skipDiscovery) parts.push("--skip-discovery");
  if (args.skipExisting) parts.push("--skip-existing");
  if (args.enrichContacts) parts.push("--enrich-contacts");
  return parts.length ? ` ${parts.join(" ")}` : "";
}

async function mapPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await worker(current);
    }
  });
  await Promise.all(runners);
}

function log(message: string): void {
  console.log(`[refresh] ${message}`);
}

export { UsageError };
