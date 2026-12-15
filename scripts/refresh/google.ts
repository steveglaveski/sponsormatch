import {
  isAustralianCoordinate,
  parseAddressComponents,
  parseAustralianFormattedAddress,
  type AddressComponent,
} from "./normalise";
import type { BusinessStatus, NearbyHit, NormalisedPlace } from "./types";

/** Basic fields plus contact fields. Atmosphere fields (rating, reviews, photos) are omitted. */
export const PLACE_DETAIL_FIELDS = [
  "place_id",
  "name",
  "formatted_address",
  "address_components",
  "geometry",
  "type",
  "business_status",
  "permanently_closed",
  "website",
  "formatted_phone_number",
].join(",");

const ATMOSPHERE_FIELDS = ["rating", "review", "user_ratings_total", "price_level", "photo"];

export function detailFieldsAvoidAtmosphere(fields: string = PLACE_DETAIL_FIELDS): boolean {
  return ATMOSPHERE_FIELDS.every((field) => !fields.split(",").includes(field));
}

export function redactSecrets(value: string): string {
  return value
    .replace(/([?&]key=)[^&\s]+/gi, "$1REDACTED")
    .replace(/([?&]api_key=)[^&\s]+/gi, "$1REDACTED");
}

export class GoogleAccessError extends Error {
  constructor(message: string) {
    super(
      `${redactSecrets(message)} Enable Places API (the legacy Places API) on the Google Cloud project for this server key: Nearby Search, Place Details, and Text Search. ` +
        "Use GOOGLE_MAPS_API_KEY, not the browser key. As of October 2026, Places API (Legacy) cannot be turned on for a brand new Cloud project; a project that already has it enabled keeps working.",
    );
    this.name = "GoogleAccessError";
  }
}

export interface GoogleClientOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  limiter: { wait(): Promise<void> };
  sleep?: (ms: number) => Promise<void>;
}

export function nearbySearchUrl(options: {
  apiKey: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  keyword: string;
  pageToken?: string;
}): string {
  const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
  url.searchParams.set("key", options.apiKey);
  if (options.pageToken) {
    url.searchParams.set("pagetoken", options.pageToken);
    return url.toString();
  }
  url.searchParams.set("location", `${options.latitude},${options.longitude}`);
  url.searchParams.set("radius", String(options.radiusMeters));
  url.searchParams.set("keyword", options.keyword);
  return url.toString();
}

export function placeDetailsUrl(apiKey: string, placeId: string): string {
  const url = new URL("https://maps.googleapis.com/maps/api/place/details/json");
  url.searchParams.set("place_id", placeId);
  url.searchParams.set("fields", PLACE_DETAIL_FIELDS);
  url.searchParams.set("key", apiKey);
  return url.toString();
}

export function textSearchUrl(apiKey: string, query: string): string {
  const url = new URL("https://maps.googleapis.com/maps/api/place/textsearch/json");
  url.searchParams.set("query", query);
  url.searchParams.set("region", "au");
  url.searchParams.set("key", apiKey);
  return url.toString();
}

export function businessStatusOf(raw: {
  business_status?: string;
  permanently_closed?: boolean;
}): BusinessStatus {
  if (raw.permanently_closed === true || raw.business_status === "CLOSED_PERMANENTLY") {
    return "CLOSED_PERMANENTLY";
  }
  if (raw.business_status === "CLOSED_TEMPORARILY") return "CLOSED_TEMPORARILY";
  if (raw.business_status === "OPERATIONAL") return "OPERATIONAL";
  return "UNKNOWN";
}

interface GooglePlaceJson {
  place_id?: string;
  name?: string;
  vicinity?: string;
  formatted_address?: string;
  formatted_phone_number?: string;
  website?: string;
  business_status?: string;
  permanently_closed?: boolean;
  types?: string[];
  geometry?: { location?: { lat?: number; lng?: number } };
  address_components?: AddressComponent[];
}

export function parseNearbyResults(body: unknown): { hits: NearbyHit[]; nextPageToken: string | null; status: string } {
  const data = asRecord(body);
  const status = String(data.status ?? "");
  const results = Array.isArray(data.results) ? data.results : [];
  const hits = results
    .map((result) => parseNearbyHit(result))
    .filter((hit): hit is NearbyHit => hit != null);
  const token = typeof data.next_page_token === "string" ? data.next_page_token : null;
  return { hits, nextPageToken: token, status };
}

export function parseDetailsBody(body: unknown): { place: NormalisedPlace | null; status: string; errorMessage?: string } {
  const data = asRecord(body);
  const status = String(data.status ?? "");
  if (status !== "OK") {
    return {
      place: null,
      status,
      errorMessage: typeof data.error_message === "string" ? data.error_message : undefined,
    };
  }
  const place = parseDetailsResult(data.result);
  return { place, status, errorMessage: place ? undefined : "Place details had no place id" };
}

function parseNearbyHit(value: unknown): NearbyHit | null {
  const raw = asRecord(value) as GooglePlaceJson;
  if (!raw.place_id || !raw.name) return null;
  const latitude = raw.geometry?.location?.lat;
  const longitude = raw.geometry?.location?.lng;
  return {
    placeId: raw.place_id,
    name: raw.name,
    address: raw.vicinity ?? raw.formatted_address ?? null,
    latitude: typeof latitude === "number" ? latitude : null,
    longitude: typeof longitude === "number" ? longitude : null,
    types: Array.isArray(raw.types) ? raw.types.filter((type) => typeof type === "string") : [],
    businessStatus: businessStatusOf(raw),
  };
}

function parseDetailsResult(value: unknown): NormalisedPlace | null {
  const raw = asRecord(value) as GooglePlaceJson;
  if (!raw.place_id || !raw.name) return null;
  const components = parseAddressComponents(raw.address_components);
  const fallback = parseAustralianFormattedAddress(raw.formatted_address);
  const latitude = raw.geometry?.location?.lat;
  const longitude = raw.geometry?.location?.lng;
  const lat = typeof latitude === "number" ? latitude : null;
  const lng = typeof longitude === "number" ? longitude : null;
  return {
    placeId: raw.place_id,
    name: raw.name,
    address: raw.formatted_address ?? raw.vicinity ?? null,
    suburb: components.suburb ?? fallback.suburb,
    state: components.state ?? fallback.state,
    postcode: components.postcode ?? fallback.postcode,
    country: components.country ?? fallback.country ?? (lat != null && lng != null && isAustralianCoordinate(lat, lng) ? "AU" : null),
    latitude: lat,
    longitude: lng,
    website: raw.website ?? null,
    phone: raw.formatted_phone_number ?? null,
    types: Array.isArray(raw.types) ? raw.types.filter((type) => typeof type === "string") : [],
    businessStatus: businessStatusOf(raw),
  };
}

export async function searchNearbyPages(
  client: GoogleClientOptions & {
    latitude: number;
    longitude: number;
    radiusMeters: number;
    keyword: string;
    pages: number;
  },
): Promise<{ hits: NearbyHit[]; requests: number }> {
  const hits: NearbyHit[] = [];
  let pageToken: string | undefined;
  let requests = 0;
  for (let page = 0; page < client.pages; page++) {
    if (page > 0) {
      if (!pageToken) break;
      await (client.sleep ?? delay)(2000);
    }
    const url = nearbySearchUrl({
      apiKey: client.apiKey,
      latitude: client.latitude,
      longitude: client.longitude,
      radiusMeters: client.radiusMeters,
      keyword: client.keyword,
      pageToken,
    });
    const body = await googleGet(url, client);
    requests += 1;
    const parsed = parseNearbyResults(body);
    if (parsed.status === "INVALID_REQUEST" && page > 0) {
      await (client.sleep ?? delay)(2000);
      const retry = await googleGet(url, client);
      requests += 1;
      const retried = parseNearbyResults(retry);
      hits.push(...retried.hits);
      break;
    }
    assertGoogleStatus(parsed.status, body);
    hits.push(...parsed.hits);
    pageToken = parsed.nextPageToken ?? undefined;
    if (!pageToken) break;
  }
  return { hits, requests };
}

export async function fetchPlaceDetails(
  client: GoogleClientOptions,
  placeId: string,
): Promise<{ place: NormalisedPlace | null; status: string }> {
  const body = await googleGet(placeDetailsUrl(client.apiKey, placeId), client);
  const parsed = parseDetailsBody(body);
  if (parsed.status !== "OK" && parsed.status !== "NOT_FOUND" && parsed.status !== "ZERO_RESULTS" && parsed.status !== "INVALID_REQUEST") {
    assertGoogleStatus(parsed.status, body);
  }
  return { place: parsed.place, status: parsed.status };
}

export async function searchText(
  client: GoogleClientOptions,
  query: string,
): Promise<{ hits: NearbyHit[]; status: string }> {
  const body = await googleGet(textSearchUrl(client.apiKey, query), client);
  const parsed = parseNearbyResults(body);
  if (parsed.status !== "OK" && parsed.status !== "ZERO_RESULTS") {
    assertGoogleStatus(parsed.status, body);
  }
  return { hits: parsed.hits, status: parsed.status };
}

async function googleGet(url: string, client: GoogleClientOptions): Promise<unknown> {
  const fetchImpl = client.fetchImpl ?? fetch;
  const sleep = client.sleep ?? delay;
  let lastError = "unknown";
  for (let attempt = 0; attempt < 4; attempt++) {
    await client.limiter.wait();
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
      const text = await response.text();
      let body: Record<string, unknown>;
      try {
        body = asRecord(JSON.parse(text));
      } catch {
        body = { status: "INVALID_RESPONSE", error_message: text.slice(0, 180) };
      }
      const status = String(body.status ?? (response.ok ? "OK" : response.status));
      if (status === "REQUEST_DENIED") {
        throw new GoogleAccessError(String(body.error_message || "REQUEST_DENIED"));
      }
      if (
        response.ok &&
        status !== "OVER_QUERY_LIMIT" &&
        status !== "UNKNOWN_ERROR" &&
        status !== "RESOURCE_EXHAUSTED" &&
        status !== "INVALID_RESPONSE"
      ) {
        return body;
      }
      lastError = String(body.error_message || status);
    } catch (error) {
      if (error instanceof GoogleAccessError) throw error;
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`Google Places failed after retries: ${redactSecrets(lastError)}`);
}

function assertGoogleStatus(status: string, body: unknown): void {
  if (status === "OK" || status === "ZERO_RESULTS") return;
  const message = typeof asRecord(body).error_message === "string" ? String(asRecord(body).error_message) : status;
  if (status === "REQUEST_DENIED") throw new GoogleAccessError(message);
  throw new Error(`Google Places ${status}: ${redactSecrets(message)}`);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function textQueryForClub(club: { name: string; suburb: string | null; state: string | null }): string {
  return [club.name, club.suburb, club.state, "Australia"].filter(Boolean).join(" ");
}
