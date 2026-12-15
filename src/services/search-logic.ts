import { z } from "zod";

export const MAX_CLUBS_PER_SEARCH = 40;
export const MAX_DETAIL_LOOKUPS = 12;
export const PLACES_FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.location",
  "places.types",
  "places.websiteUri",
  "places.nationalPhoneNumber",
].join(",");

export const NEARBY_SPORT_TYPES = [
  "sports_club",
  "sports_complex",
  "stadium",
  "athletic_field",
  "golf_course",
  "arena",
] as const;

export const AUTOCOMPLETE_PRIMARY_TYPES = [
  "street_address",
  "route",
  "locality",
  "sublocality",
  "postal_code",
] as const;

const ADDRESS_TYPES = new Set([
  "street_address",
  "route",
  "intersection",
  "premise",
  "subpremise",
  "locality",
  "sublocality",
  "sublocality_level_1",
  "sublocality_level_2",
  "postal_code",
  "neighborhood",
  "postal_town",
  "colloquial_area",
  "geocode",
  "administrative_area_level_1",
  "administrative_area_level_2",
]);

const SPORT_PLACE_TYPES = new Set([
  "sports_club",
  "sports_complex",
  "stadium",
  "athletic_field",
  "golf_course",
  "indoor_golf_course",
  "arena",
  "sports_activity_location",
  "sports_coaching",
  "sports_school",
  "tennis_court",
  "swimming_pool",
]);

export class PlacesError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "PlacesError";
    this.code = code;
  }
}

export function googleMapsApiKey(): string | null {
  const key =
    process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const trimmed = key?.trim();
  return trimmed ? trimmed : null;
}

export function clampRadiusMeters(radiusKm: number): number {
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) return 1000;
  return Math.min(Math.round(radiusKm * 1000), 50000);
}

export function textQueriesForCountry(country: string): string[] {
  if (country === "US") {
    return ["sports club", "little league", "soccer club", "youth baseball", "basketball club"];
  }
  return [
    "sports club",
    "football club",
    "cricket club",
    "netball club",
    "rugby club",
    "tennis club",
  ];
}

export function nearbySearchBody(
  latitude: number,
  longitude: number,
  radiusKm: number,
  country: string
) {
  return {
    includedTypes: [...NEARBY_SPORT_TYPES],
    maxResultCount: 20,
    rankPreference: "DISTANCE" as const,
    languageCode: country === "US" ? "en" : "en-AU",
    regionCode: country === "US" ? "US" : "AU",
    locationRestriction: {
      circle: {
        center: { latitude, longitude },
        radius: clampRadiusMeters(radiusKm),
      },
    },
  };
}

export function textSearchBody(
  query: string,
  latitude: number,
  longitude: number,
  radiusKm: number,
  country: string
) {
  return {
    textQuery: query,
    pageSize: 20,
    languageCode: country === "US" ? "en" : "en-AU",
    regionCode: country === "US" ? "US" : "AU",
    locationBias: {
      circle: {
        center: { latitude, longitude },
        radius: clampRadiusMeters(radiusKm),
      },
    },
  };
}

export function buildGeocodeUrl(
  apiKey: string,
  options: {
    address?: string;
    latitude?: number;
    longitude?: number;
    restrictToAustralia?: boolean;
  }
): URL {
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  if (options.latitude != null && options.longitude != null) {
    url.searchParams.set("latlng", `${options.latitude},${options.longitude}`);
  } else if (options.address) {
    url.searchParams.set("address", options.address);
    if (options.restrictToAustralia) {
      url.searchParams.set("components", "country:AU");
    }
  }
  // Amplify runs in the US, so an unbiased geocode prefers American
  // places that share a name with Australian suburbs.
  url.searchParams.set("region", "au");
  url.searchParams.set("language", "en-AU");
  url.searchParams.set("key", apiKey);
  return url;
}

export function buildLegacyAutocompleteUrl(
  input: string,
  apiKey: string,
  sessionToken?: string
): URL {
  const url = new URL("https://maps.googleapis.com/maps/api/place/autocomplete/json");
  url.searchParams.set("input", input);
  url.searchParams.set("components", "country:au");
  url.searchParams.set("types", "geocode");
  url.searchParams.set("language", "en-AU");
  if (sessionToken) url.searchParams.set("sessiontoken", sessionToken);
  url.searchParams.set("key", apiKey);
  return url;
}

export function buildAutocompleteRequest(input: string, sessionToken?: string, includeTypes = true) {
  return {
    input,
    includedRegionCodes: ["au"],
    languageCode: "en-AU",
    ...(includeTypes ? { includedPrimaryTypes: [...AUTOCOMPLETE_PRIMARY_TYPES] } : {}),
    ...(sessionToken ? { sessionToken } : {}),
  };
}

export interface RawPlace {
  placeId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  types: string[];
  website?: string;
  phone?: string;
}

export interface AddressSuggestion {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
}

export interface PlaceAttempt {
  ok: boolean;
  places: RawPlace[];
  accessDenied?: boolean;
  message?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function normalizePlaceId(placeId: string): string {
  return placeId.replace(/^places\//, "").trim();
}

export function parseNewPlacesResponse(body: unknown): RawPlace[] {
  if (!isRecord(body) || !Array.isArray(body.places)) return [];
  const places: RawPlace[] = [];

  for (const entry of body.places) {
    if (!isRecord(entry)) continue;
    const placeId = stringField(entry.id);
    const displayName = isRecord(entry.displayName) ? stringField(entry.displayName.text) : "";
    const location = isRecord(entry.location) ? entry.location : null;
    const latitude = location && typeof location.latitude === "number" ? location.latitude : null;
    const longitude = location && typeof location.longitude === "number" ? location.longitude : null;
    if (!placeId || !displayName || latitude == null || longitude == null) continue;

    places.push({
      placeId,
      name: displayName,
      address: stringField(entry.formattedAddress),
      latitude,
      longitude,
      types: stringArray(entry.types),
      website: stringField(entry.websiteUri) || undefined,
      phone: stringField(entry.nationalPhoneNumber) || undefined,
    });
  }

  return places;
}

export function parseLegacyNearbyResponse(body: unknown): {
  status: string;
  errorMessage?: string;
  places: RawPlace[];
} {
  if (!isRecord(body)) return { status: "UNKNOWN", places: [] };
  const status = stringField(body.status) || "UNKNOWN";
  const errorMessage = stringField(body.error_message) || undefined;
  const places: RawPlace[] = [];

  for (const entry of Array.isArray(body.results) ? body.results : []) {
    if (!isRecord(entry)) continue;
    const geometry = isRecord(entry.geometry) ? entry.geometry : null;
    const location = geometry && isRecord(geometry.location) ? geometry.location : null;
    const latitude = location && typeof location.lat === "number" ? location.lat : null;
    const longitude = location && typeof location.lng === "number" ? location.lng : null;
    const placeId = stringField(entry.place_id);
    const name = stringField(entry.name);
    if (!placeId || !name || latitude == null || longitude == null) continue;
    places.push({
      placeId,
      name,
      address: stringField(entry.vicinity) || stringField(entry.formatted_address),
      latitude,
      longitude,
      types: stringArray(entry.types),
    });
  }

  return { status, errorMessage, places };
}

export function isAddressSuggestion(types: string[]): boolean {
  return types.some((type) => ADDRESS_TYPES.has(type));
}

export function parseAutocompleteSuggestions(body: unknown): AddressSuggestion[] {
  if (!isRecord(body)) return [];

  if (Array.isArray(body.suggestions)) {
    const suggestions: AddressSuggestion[] = [];
    for (const entry of body.suggestions) {
      if (!isRecord(entry) || !isRecord(entry.placePrediction)) continue;
      const prediction = entry.placePrediction;
      const placeId = normalizePlaceId(
        stringField(prediction.placeId) || stringField(prediction.place)
      );
      const description = isRecord(prediction.text) ? stringField(prediction.text.text) : "";
      if (!placeId || !description) continue;
      const types = stringArray(prediction.types);
      if (types.length > 0 && !isAddressSuggestion(types)) continue;
      const structured = isRecord(prediction.structuredFormat) ? prediction.structuredFormat : null;
      const mainText =
        structured && isRecord(structured.mainText) ? stringField(structured.mainText.text) : "";
      const secondaryText =
        structured && isRecord(structured.secondaryText)
          ? stringField(structured.secondaryText.text)
          : "";
      suggestions.push({
        placeId,
        description,
        mainText: mainText || description,
        secondaryText,
      });
    }
    return suggestions;
  }

  if (Array.isArray(body.predictions)) {
    const suggestions: AddressSuggestion[] = [];
    for (const entry of body.predictions) {
      if (!isRecord(entry)) continue;
      const placeId = stringField(entry.place_id);
      const description = stringField(entry.description);
      if (!placeId || !description) continue;
      const structured = isRecord(entry.structured_formatting) ? entry.structured_formatting : null;
      suggestions.push({
        placeId,
        description,
        mainText: structured ? stringField(structured.main_text) || description : description,
        secondaryText: structured ? stringField(structured.secondary_text) : "",
      });
    }
    return suggestions;
  }

  return [];
}

export function googleErrorMessage(body: unknown, status: number): string {
  if (isRecord(body) && isRecord(body.error) && typeof body.error.message === "string") {
    return body.error.message;
  }
  if (isRecord(body) && typeof body.error_message === "string") return body.error_message;
  if (isRecord(body) && typeof body.status === "string" && body.status !== "OK" && body.status !== "ZERO_RESULTS") {
    return `Places API error: ${body.status}`;
  }
  return `Places API error (${status})`;
}

export function isPlacesAccessError(status: number | string, message = ""): boolean {
  const normalized = String(status).toUpperCase();
  const lower = message.toLowerCase();
  return (
    normalized === "403" ||
    normalized === "PERMISSION_DENIED" ||
    normalized === "REQUEST_DENIED" ||
    lower.includes("not been used") ||
    lower.includes("has not been used") ||
    lower.includes("not authorized") ||
    lower.includes("service_disabled") ||
    lower.includes("api is not activated")
  );
}

export function dedupePlaces(places: RawPlace[]): RawPlace[] {
  const seen = new Set<string>();
  const unique: RawPlace[] = [];
  for (const place of places) {
    if (!place.placeId || seen.has(place.placeId)) continue;
    seen.add(place.placeId);
    unique.push(place);
  }
  return unique;
}

export function combineAttempts(attempts: PlaceAttempt[]): {
  places: RawPlace[];
  outcome: "results" | "empty" | "fail";
} {
  const successes = attempts.filter((attempt) => attempt.ok);
  const places = dedupePlaces(successes.flatMap((attempt) => attempt.places));
  if (places.length > 0) return { places, outcome: "results" };
  if (successes.length > 0) return { places: [], outcome: "empty" };
  return { places: [], outcome: "fail" };
}

export function isLikelySportsClub(name: string, types: string[]): boolean {
  if (/\b(hotel|motel)\b/i.test(name) && !/\b(rsl|slsc|surf life)\b/i.test(name)) {
    return false;
  }
  if (
    /\b(apartment|apartments|real estate|realty|church|hospital|pharmacy|supermarket)\b/i.test(name)
  ) {
    return false;
  }
  if (types.some((type) => SPORT_PLACE_TYPES.has(type))) return true;
  return /\b(club|slsc|surf life|rsl|ymca|little league|sporting|sports|football|cricket|netball|rugby|tennis|afl|soccer|hockey|golf)\b/i.test(
    name
  );
}

export function calculateDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const earthRadiusKm = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return earthRadiusKm * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function filterPlacesByRadius<T extends RawPlace>(
  originLat: number,
  originLng: number,
  radiusKm: number,
  places: T[]
): Array<T & { distanceKm: number }> {
  const within: Array<T & { distanceKm: number }> = [];
  for (const place of places) {
    if (!isLikelySportsClub(place.name, place.types)) continue;
    const distance = calculateDistance(originLat, originLng, place.latitude, place.longitude);
    if (distance > radiusKm + 0.05) continue;
    within.push({
      ...place,
      distanceKm: Math.round(distance * 10) / 10,
    });
  }
  within.sort((a, b) => a.distanceKm - b.distanceKm);
  return within.slice(0, MAX_CLUBS_PER_SEARCH);
}

export function countryFromCoordinates(latitude: number, longitude: number): "AU" | "US" | null {
  if (latitude <= -9 && latitude >= -44.5 && longitude >= 112 && longitude <= 154.5) {
    return "AU";
  }
  if (latitude >= 24 && latitude <= 49.5 && longitude >= -125 && longitude <= -66) {
    return "US";
  }
  if (latitude >= 51 && latitude <= 72 && longitude >= -170 && longitude <= -129) {
    return "US";
  }
  if (latitude >= 18 && latitude <= 23 && longitude >= -161 && longitude <= -154) {
    return "US";
  }
  return null;
}

export function formatLocationLabel(address: {
  suburb?: string;
  state?: string;
  formattedAddress?: string;
}): string {
  const place = [address.suburb, address.state]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(", ");
  if (place) return place;
  return address.formattedAddress?.trim() || "your search area";
}

const sportPatterns: Array<{ pattern: RegExp; sport: string }> = [
  { pattern: /\bafl\b|aussie rules|australian football/i, sport: "Football" },
  { pattern: /\brugby league\b|league club/i, sport: "Rugby League" },
  { pattern: /\brugby union\b|\brugby club\b/i, sport: "Rugby Union" },
  { pattern: /\bcricket\b/i, sport: "Cricket" },
  { pattern: /\bnetball\b/i, sport: "Netball" },
  { pattern: /\bsurf\b|\bslsc\b|surf life/i, sport: "Surf" },
  { pattern: /\bamerican football\b|pop warner|youth football|gridiron/i, sport: "American Football" },
  { pattern: /\blacrosse\b/i, sport: "Lacrosse" },
  { pattern: /\bice hockey\b/i, sport: "Ice Hockey" },
  { pattern: /\bfield hockey\b/i, sport: "Field Hockey" },
  { pattern: /\bwrestling\b/i, sport: "Wrestling" },
  { pattern: /\bcheer(?:leading)?\b/i, sport: "Cheerleading" },
  { pattern: /\blittle league\b/i, sport: "Baseball" },
  { pattern: /\bsoccer\b|\bfootball club\b/i, sport: "Football" },
  { pattern: /\btennis\b/i, sport: "Tennis" },
  { pattern: /\bbasketball\b/i, sport: "Basketball" },
  { pattern: /\bhockey\b/i, sport: "Hockey" },
  { pattern: /\bswim/i, sport: "Swimming" },
  { pattern: /\bathletic/i, sport: "Athletics" },
  { pattern: /\bgymnastics\b|\bgym\b/i, sport: "Gymnastics" },
  { pattern: /\bbowling\b|\bbowls?\b/i, sport: "Bowling" },
  { pattern: /\bgolf\b/i, sport: "Golf" },
  { pattern: /\bvolleyball\b/i, sport: "Volleyball" },
  { pattern: /\bbaseball\b/i, sport: "Baseball" },
  { pattern: /\bsoftball\b/i, sport: "Softball" },
  { pattern: /\btable tennis\b|ping pong/i, sport: "Table Tennis" },
  { pattern: /\bbadminton\b/i, sport: "Badminton" },
  { pattern: /\bsquash\b/i, sport: "Squash" },
  { pattern: /\bmartial art|karate|judo|taekwondo|jiu.?jitsu/i, sport: "Martial Arts" },
  { pattern: /\bboxing\b/i, sport: "Boxing" },
  { pattern: /\bdance\b/i, sport: "Dance" },
];

export function inferSportType(name: string, types: string[] = []): string | null {
  for (const { pattern, sport } of sportPatterns) {
    if (pattern.test(name)) return sport;
  }

  if (/sports? club|recreation|rsl|ymca|boys and girls club/i.test(name)) {
    return "Multi-Sport";
  }

  if (types.includes("golf_course") || types.includes("indoor_golf_course")) return "Golf";
  if (types.includes("swimming_pool")) return "Swimming";
  if (types.includes("tennis_court")) return "Tennis";
  if (types.includes("ice_skating_rink")) return "Ice Hockey";
  if (
    types.some((type) =>
      ["sports_club", "sports_complex", "stadium", "athletic_field", "arena"].includes(type)
    )
  ) {
    return "Multi-Sport";
  }

  return null;
}

const searchInputSchema = z
  .object({
    address: z.string().trim().min(3, "Enter a suburb or address (at least 3 characters)"),
    radiusKm: z.number().min(1).max(50).optional(),
    latitude: z.number().gte(-90).lte(90).optional(),
    longitude: z.number().gte(-180).lte(180).optional(),
    placeId: z.string().trim().min(1).max(300).optional(),
  })
  .refine(
    (value) =>
      (value.latitude == null && value.longitude == null) ||
      (value.latitude != null && value.longitude != null),
    { message: "Latitude and longitude must be provided together" }
  );

export interface SearchInput {
  address: string;
  radiusKm: number;
  latitude?: number;
  longitude?: number;
  placeId?: string;
}

export function parseSearchInput(
  body: unknown,
  defaultRadius = 10
): { ok: true; value: SearchInput } | { ok: false; error: string } {
  const parsed = searchInputSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Validation error" };
  }
  return {
    ok: true,
    value: {
      address: parsed.data.address,
      radiusKm: parsed.data.radiusKm ?? defaultRadius,
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      placeId: parsed.data.placeId,
    },
  };
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const current = next;
      next += 1;
      results[current] = await mapper(items[current], current);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new PlacesError("The location service took too long to respond", "TIMEOUT");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error_message: text.slice(0, 300) };
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
