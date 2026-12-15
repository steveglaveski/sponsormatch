/**
 * Nearby Search for "cricket club" also returns hotels, stands, pitches,
 * reserves, academies, and Cricket Australia. Those are not clubs to insert.
 */

const HARD_PLACE_TYPES = [
  "bar",
  "restaurant",
  "lodging",
  "cafe",
  "night_club",
  "meal_takeaway",
  "meal_delivery",
  "liquor_store",
];

const GENERIC_TYPES = new Set([
  "point_of_interest",
  "establishment",
  "premise",
  "political",
  "geocode",
  "locality",
]);

const VENUE_TYPES = new Set(["stadium", "park", "tourist_attraction", "campground"]);

const NAME_EXCLUDES: Array<{ reason: string; pattern: RegExp }> = [
  { reason: "name looks like an academy or coaching business", pattern: /\b(academ(?:y|ies)|coaching|coach)\b/i },
  { reason: "name looks like an indoor centre", pattern: /\bindoor\b/i },
  { reason: "name looks like a hotel", pattern: /\b(hotel|motel|inn)\b/i },
  { reason: "name looks like a restaurant or bar", pattern: /\b(restaurant|cafe|café|bistro|tavern|brewery)\b/i },
  { reason: "name looks like a reserve", pattern: /\breserve\b/i },
  { reason: "name looks like a stand", pattern: /\bstand\b/i },
  { reason: "name looks like a pitch", pattern: /\bpitch\b/i },
  {
    reason: "name looks like a governing body",
    pattern:
      /^(?:the\s+)?(?:australian\s+)?(?:cricket|afl|football|soccer|netball|rugby(?:\s+league|\s+union)?|tennis|basketball|hockey|swimming|golf|surf(?:\s+life\s+saving)?|athletics|gymnastics)\s+(?:australia|victoria|new south wales|nsw|queensland|qld|western australia|wa|south australia|sa|tasmania|tas|northern territory|nt|act|australian capital territory)$/i,
  },
];

const CLUB_TOKEN =
  /\b(club|clubs|cc|fc|afc|sc|united|juniors?|association|slsc|rlfc|rufc)\b/i;

export function considerPlace(
  hit: { placeId: string; name: string; types?: string[] | null },
  seen: Set<string>,
): { action: "duplicate" } | { action: "exclude"; reason: string } | { action: "keep" } {
  if (!hit.placeId || seen.has(hit.placeId)) return { action: "duplicate" };
  seen.add(hit.placeId);
  const reason = exclusionReason(hit.name, hit.types);
  if (reason) return { action: "exclude", reason };
  return { action: "keep" };
}

export function exclusionReason(name: string, types: string[] | null | undefined): string | null {
  const placeTypes = types ?? [];
  const hard = placeTypes.find((type) => HARD_PLACE_TYPES.includes(type));
  if (hard) return `places type ${hard}`;

  for (const rule of NAME_EXCLUDES) {
    if (rule.pattern.test(name)) return rule.reason;
  }

  const specific = placeTypes.filter((type) => !GENERIC_TYPES.has(type));
  const venueOnly = specific.length > 0 && specific.every((type) => VENUE_TYPES.has(type));
  if (venueOnly && !CLUB_TOKEN.test(name)) return "stadium or ground without a club name";
  if (!CLUB_TOKEN.test(name)) return "name is not club-like";
  return null;
}
