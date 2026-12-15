import { fetchPlaceLocation } from "./places-autocomplete";
import {
  combineAttempts,
  fetchWithTimeout,
  filterPlacesByRadius,
  googleErrorMessage,
  googleMapsApiKey,
  inferSportType,
  isPlacesAccessError,
  mapWithConcurrency,
  MAX_DETAIL_LOOKUPS,
  nearbySearchBody,
  parseLegacyNearbyResponse,
  parseNewPlacesResponse,
  PLACES_FIELD_MASK,
  PlacesError,
  readJson,
  textQueriesForCountry,
  textSearchBody,
  type PlaceAttempt,
  type RawPlace,
} from "./search-logic";

export { inferSportType, PlacesError };

export interface PlaceResult {
  placeId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  types: string[];
  website?: string;
  phone?: string;
  distanceKm: number;
}

function requireApiKey(): string {
  const apiKey = googleMapsApiKey();
  if (!apiKey) {
    throw new PlacesError("Google Maps API key not configured", "MISSING_API_KEY");
  }
  return apiKey;
}

async function postNewPlaces(
  endpoint: "places:searchNearby" | "places:searchText",
  body: unknown,
  apiKey: string
): Promise<PlaceAttempt> {
  try {
    const response = await fetchWithTimeout(`https://places.googleapis.com/v1/${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": PLACES_FIELD_MASK,
      },
      body: JSON.stringify(body),
    });
    const payload = await readJson(response);
    if (!response.ok) {
      const message = googleErrorMessage(payload, response.status);
      return {
        ok: false,
        places: [],
        accessDenied: isPlacesAccessError(response.status, message),
        message,
      };
    }
    return { ok: true, places: parseNewPlacesResponse(payload) };
  } catch (error) {
    return {
      ok: false,
      places: [],
      message: error instanceof Error ? error.message : "Places request failed",
    };
  }
}

async function searchWithNewApi(
  latitude: number,
  longitude: number,
  radiusKm: number,
  country: string,
  apiKey: string
): Promise<PlaceAttempt[]> {
  const queries = textQueriesForCountry(country);
  return Promise.all([
    postNewPlaces(
      "places:searchNearby",
      nearbySearchBody(latitude, longitude, radiusKm, country),
      apiKey
    ),
    ...queries.map((query) =>
      postNewPlaces(
        "places:searchText",
        textSearchBody(query, latitude, longitude, radiusKm, country),
        apiKey
      )
    ),
  ]);
}

async function searchWithLegacy(
  latitude: number,
  longitude: number,
  radiusKm: number,
  country: string,
  apiKey: string
): Promise<PlaceAttempt[]> {
  const keywords = textQueriesForCountry(country);
  return mapWithConcurrency(keywords, 3, async (keyword) => {
    const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
    url.searchParams.set("location", `${latitude},${longitude}`);
    url.searchParams.set("radius", String(Math.min(radiusKm * 1000, 50000)));
    url.searchParams.set("keyword", keyword);
    url.searchParams.set("key", apiKey);

    try {
      const response = await fetchWithTimeout(url.toString());
      const payload = await readJson(response);
      const parsed = parseLegacyNearbyResponse(payload);
      if (parsed.status !== "OK" && parsed.status !== "ZERO_RESULTS") {
        const message = parsed.errorMessage || `Places API error: ${parsed.status}`;
        return {
          ok: false,
          places: [],
          accessDenied: isPlacesAccessError(parsed.status, message),
          message,
        };
      }
      return { ok: true, places: parsed.places };
    } catch (error) {
      return {
        ok: false,
        places: [],
        message: error instanceof Error ? error.message : "Places request failed",
      };
    }
  });
}

async function enrichMissingDetails(places: PlaceResult[]): Promise<PlaceResult[]> {
  const needsDetails = places.filter((place) => !place.website && !place.phone).slice(0, MAX_DETAIL_LOOKUPS);
  if (needsDetails.length === 0) return places;

  const details = await mapWithConcurrency(needsDetails, 4, async (place) => {
    try {
      const resolved = await fetchPlaceLocation(place.placeId);
      return resolved;
    } catch (error) {
      console.error(`Place details failed for ${place.name}:`, error);
      return null;
    }
  });

  const byId = new Map(
    details.filter((place) => place != null).map((place) => [place.placeId, place])
  );

  return places.map((place) => {
    const extra = byId.get(place.placeId);
    if (!extra) return place;
    return {
      ...place,
      website: extra.website || place.website,
      phone: extra.phone || place.phone,
      address: extra.formattedAddress || place.address,
    };
  });
}

/**
 * Find sports clubs near a point.
 * Places API (New) nearby + text search run together. If that API is not
 * enabled, a short parallel legacy Nearby Search is used instead. A total
 * failure is reported instead of looking like "no clubs nearby".
 */
export async function searchNearbyClubs(
  latitude: number,
  longitude: number,
  radiusKm: number = 10,
  country: string = "AU"
): Promise<PlaceResult[]> {
  const apiKey = requireApiKey();
  const modern = combineAttempts(
    await searchWithNewApi(latitude, longitude, radiusKm, country, apiKey)
  );

  let raw: RawPlace[];
  let source: "places-new" | "places-legacy";
  if (modern.outcome === "fail") {
    const legacy = combineAttempts(
      await searchWithLegacy(latitude, longitude, radiusKm, country, apiKey)
    );
    if (legacy.outcome === "fail") {
      throw new PlacesError(
        "Club search is unavailable. Enable Places API (New) for this Google Cloud key. The legacy Places API also works as a fallback.",
        "PLACES_UNAVAILABLE"
      );
    }
    raw = legacy.places;
    source = "places-legacy";
  } else {
    raw = modern.places;
    source = "places-new";
  }

  const filtered = filterPlacesByRadius(latitude, longitude, radiusKm, raw);
  console.info(
    `[Places] ${filtered.length} clubs within ${radiusKm}km via ${source} (${raw.length} before distance filter)`
  );

  const results: PlaceResult[] = filtered.map((place) => ({
    placeId: place.placeId,
    name: place.name,
    address: place.address,
    latitude: place.latitude,
    longitude: place.longitude,
    types: place.types,
    website: place.website,
    phone: place.phone,
    distanceKm: place.distanceKm,
  }));

  return enrichMissingDetails(results);
}

export async function getPlaceDetails(placeId: string): Promise<PlaceResult | null> {
  const place = await fetchPlaceLocation(placeId);
  if (!place) return null;
  return {
    placeId: place.placeId,
    name: place.name,
    address: place.formattedAddress,
    latitude: place.latitude,
    longitude: place.longitude,
    types: place.types,
    website: place.website,
    phone: place.phone,
    distanceKm: 0,
  };
}
