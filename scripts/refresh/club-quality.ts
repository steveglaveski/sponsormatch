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
  { reason: "name looks like a stand", pattern: /\bstand\b/i },
  { reason: "name looks like a pitch", pattern: /\bpitch\b/i },
  {
    reason: "name looks like a governing body",
    pattern:
      /^(?:the\s+)?(?:australian\s+)?(?:cricket|afl|football|soccer|netball|rugby(?:\s+league|\s+union)?|tennis|basketball|hockey|swimming|golf|surf(?:\s+life\s+saving)?|athletics|gymnastics)\s+(?:australia|victoria|new south wales|nsw|queensland|qld|western australia|wa|south australia|sa|tasmania|tas|northern territory|nt|act|australian capital territory)$/i,
  },
];

/** Ground words. A club token in the name beats these, including "Club @ Winter Reserve". */
const VENUE_WORD = /\b(reserve|oval|park)\b/i;

const CLUB_TOKEN =
  /\b(club|clubs|cc|fc|afc|sc|united|juniors?|association|slsc|rlfc|rufc)\b/i;

/** Team nicknames. "Geelong West Giants" is a club even without the word Club. */
const TEAM_SUFFIX =
  /\b(giants|bears|cobras|tigers|lions|hawks|magpies|cats|bombers|saints|demons|eagles|crows|swans|bulldogs|dragons|sharks|panthers|warriors|raiders|knights|titans|broncos|dolphins|roosters|scorpions|vipers|jets|falcons|hornets|rams|bulls|wolves|foxes|devils|pirates|mariners|phoenix|kangaroos|roos|emus|comets|redbacks|hurricanes|scorchers|renegades|bushrangers|rebels|waratahs|brumbies|rabbitohs|sea\s+eagles)\b/i;

const SPORTS_CLUB_TYPES = new Set([
  "sports_club",
  "sports_complex",
  "athletic_field",
  "sports_activity_location",
]);

const CLUB_WEBSITE = /club|play-?cricket|mygameday|sports?club|sportingclub/i;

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

/** Text before "@" so "Sports Club @ Winter Reserve" is judged as a club. */
export function nameBeforeAt(name: string): string {
  return name.split("@")[0]?.trim() || name.trim();
}

export function websiteLooksLikeClub(website: string | null | undefined): boolean {
  if (!website) return false;
  try {
    const host = new URL(website.startsWith("http") ? website : `https://${website}`).hostname.replace(/^www\./, "");
    return CLUB_WEBSITE.test(host) || host.endsWith(".club");
  } catch {
    return CLUB_WEBSITE.test(website);
  }
}

export function exclusionReason(
  name: string,
  types: string[] | null | undefined,
  website?: string | null,
): string | null {
  const placeTypes = types ?? [];
  const judged = nameBeforeAt(name);
  const hard = placeTypes.find((type) => HARD_PLACE_TYPES.includes(type));
  if (hard) return `places type ${hard}`;

  for (const rule of NAME_EXCLUDES) {
    if (rule.pattern.test(judged)) return rule.reason;
  }

  const clubNamed = CLUB_TOKEN.test(judged);
  if (!clubNamed && VENUE_WORD.test(judged)) return "name looks like a reserve";

  const clubLike =
    clubNamed ||
    TEAM_SUFFIX.test(judged) ||
    placeTypes.some((type) => SPORTS_CLUB_TYPES.has(type)) ||
    websiteLooksLikeClub(website);

  const specific = placeTypes.filter((type) => !GENERIC_TYPES.has(type));
  const venueOnly = specific.length > 0 && specific.every((type) => VENUE_TYPES.has(type));
  if (venueOnly && !clubLike) return "stadium or ground without a club name";
  if (!clubLike) return "name is not club-like";
  return null;
}

/** Existing rows such as "PA Reserve Cricket Oval". Report only; nothing is deleted. */
export function suspectNonClubReason(name: string): string | null {
  const reason = exclusionReason(name, [], null);
  if (!reason || reason === "name is not club-like") return null;
  return reason;
}
