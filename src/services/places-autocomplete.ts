import {
  buildAutocompleteRequest,
  buildLegacyAutocompleteUrl,
  fetchWithTimeout,
  googleErrorMessage,
  googleMapsApiKey,
  isAddressSuggestion,
  isPlacesAccessError,
  normalizePlaceId,
  parseAutocompleteSuggestions,
  PlacesError,
  readJson,
  type AddressSuggestion,
} from "./search-logic";

export type { AddressSuggestion };

const DETAILS_FIELD_MASK = [
  "id",
  "displayName",
  "formattedAddress",
  "location",
  "types",
  "websiteUri",
  "nationalPhoneNumber",
  "addressComponents",
].join(",");

export interface ResolvedPlace {
  placeId: string;
  name: string;
  formattedAddress: string;
  latitude: number;
  longitude: number;
  types: string[];
  website?: string;
  phone?: string;
  suburb: string;
  state: string;
  postcode: string;
  country: string;
}

interface AddressComponent {
  longText?: string;
  shortText?: string;
  long_name?: string;
  short_name?: string;
  types?: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requireApiKey(): string {
  const apiKey = googleMapsApiKey();
  if (!apiKey) {
    throw new PlacesError("Google Maps API key not configured", "MISSING_API_KEY");
  }
  return apiKey;
}

function componentValue(
  components: AddressComponent[],
  type: string,
  form: "long" | "short" = "long"
): string {
  const match = components.find((entry) => entry.types?.includes(type));
  if (!match) return "";
  if (form === "short") return match.shortText || match.short_name || "";
  return match.longText || match.long_name || "";
}

export function readAddressParts(components: AddressComponent[]): {
  suburb: string;
  state: string;
  postcode: string;
  country: string;
} {
  return {
    suburb:
      componentValue(components, "locality") ||
      componentValue(components, "postal_town") ||
      componentValue(components, "sublocality") ||
      componentValue(components, "sublocality_level_1"),
    state: componentValue(components, "administrative_area_level_1", "short"),
    postcode: componentValue(components, "postal_code"),
    country: componentValue(components, "country", "short"),
  };
}

async function autocompleteNew(
  input: string,
  apiKey: string,
  sessionToken: string | undefined,
  includeTypes: boolean
): Promise<{ ok: true; suggestions: AddressSuggestion[] } | { ok: false; accessDenied: boolean; status: number; message: string }> {
  const response = await fetchWithTimeout("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
    },
    body: JSON.stringify(buildAutocompleteRequest(input, sessionToken, includeTypes)),
  });
  const body = await readJson(response);
  if (!response.ok) {
    const message = googleErrorMessage(body, response.status);
    return {
      ok: false,
      accessDenied: isPlacesAccessError(response.status, message),
      status: response.status,
      message,
    };
  }
  return { ok: true, suggestions: parseAutocompleteSuggestions(body) };
}

async function autocompleteLegacy(
  input: string,
  apiKey: string,
  sessionToken?: string
): Promise<{ ok: true; suggestions: AddressSuggestion[] } | { ok: false; accessDenied: boolean; message: string }> {
  const response = await fetchWithTimeout(
    buildLegacyAutocompleteUrl(input, apiKey, sessionToken).toString()
  );
  const body = await readJson(response);
  const status = isRecord(body) && typeof body.status === "string" ? body.status : "";
  if (!response.ok || (status && status !== "OK" && status !== "ZERO_RESULTS")) {
    const message = googleErrorMessage(body, response.status);
    return {
      ok: false,
      accessDenied: isPlacesAccessError(status || response.status, message),
      message,
    };
  }
  return { ok: true, suggestions: parseAutocompleteSuggestions(body) };
}

/**
 * Australian suburb and address suggestions.
 * Uses Places API (New) autocomplete, then the legacy Autocomplete API
 * when the new API is not enabled for the key.
 */
export async function autocompleteAustralianPlaces(
  input: string,
  sessionToken?: string
): Promise<AddressSuggestion[]> {
  const query = input.trim();
  if (query.length < 2) return [];

  const apiKey = requireApiKey();
  const primary = await autocompleteNew(query, apiKey, sessionToken, true);
  if (primary.ok) return primary.suggestions;

  if (primary.status === 400) {
    const withoutTypes = await autocompleteNew(query, apiKey, sessionToken, false);
    if (withoutTypes.ok) {
      return withoutTypes.suggestions.filter((suggestion) => suggestion.placeId);
    }
  }

  const legacy = await autocompleteLegacy(query, apiKey, sessionToken);
  if (legacy.ok) return legacy.suggestions;

  if (primary.accessDenied && legacy.accessDenied) {
    throw new PlacesError(
      "Places autocomplete is not enabled for this API key",
      "PLACES_UNAVAILABLE"
    );
  }

  throw new PlacesError(primary.message || legacy.message, "AUTOCOMPLETE_FAILED");
}

function parseModernPlace(body: unknown, placeId: string): ResolvedPlace | null {
  if (!isRecord(body) || !isRecord(body.location)) return null;
  const latitude = typeof body.location.latitude === "number" ? body.location.latitude : null;
  const longitude = typeof body.location.longitude === "number" ? body.location.longitude : null;
  if (latitude == null || longitude == null) return null;

  const components = Array.isArray(body.addressComponents)
    ? body.addressComponents.filter(isRecord).map((entry) => ({
        longText: typeof entry.longText === "string" ? entry.longText : undefined,
        shortText: typeof entry.shortText === "string" ? entry.shortText : undefined,
        types: Array.isArray(entry.types)
          ? entry.types.filter((type): type is string => typeof type === "string")
          : [],
      }))
    : [];
  const parts = readAddressParts(components);
  const name = isRecord(body.displayName) && typeof body.displayName.text === "string"
    ? body.displayName.text
    : "";

  return {
    placeId: typeof body.id === "string" ? body.id : placeId,
    name,
    formattedAddress: typeof body.formattedAddress === "string" ? body.formattedAddress : "",
    latitude,
    longitude,
    types: Array.isArray(body.types)
      ? body.types.filter((type): type is string => typeof type === "string")
      : [],
    website: typeof body.websiteUri === "string" ? body.websiteUri : undefined,
    phone: typeof body.nationalPhoneNumber === "string" ? body.nationalPhoneNumber : undefined,
    ...parts,
  };
}

function parseLegacyPlace(body: unknown, placeId: string): ResolvedPlace | null {
  if (!isRecord(body) || !isRecord(body.result)) return null;
  const result = body.result;
  const geometry = isRecord(result.geometry) ? result.geometry : null;
  const location = geometry && isRecord(geometry.location) ? geometry.location : null;
  const latitude = location && typeof location.lat === "number" ? location.lat : null;
  const longitude = location && typeof location.lng === "number" ? location.lng : null;
  if (latitude == null || longitude == null) return null;

  const components = Array.isArray(result.address_components)
    ? result.address_components.filter(isRecord).map((entry) => ({
        long_name: typeof entry.long_name === "string" ? entry.long_name : undefined,
        short_name: typeof entry.short_name === "string" ? entry.short_name : undefined,
        types: Array.isArray(entry.types)
          ? entry.types.filter((type): type is string => typeof type === "string")
          : [],
      }))
    : [];

  return {
    placeId: typeof result.place_id === "string" ? result.place_id : placeId,
    name: typeof result.name === "string" ? result.name : "",
    formattedAddress: typeof result.formatted_address === "string" ? result.formatted_address : "",
    latitude,
    longitude,
    types: Array.isArray(result.types)
      ? result.types.filter((type): type is string => typeof type === "string")
      : [],
    website: typeof result.website === "string" ? result.website : undefined,
    phone: typeof result.formatted_phone_number === "string" ? result.formatted_phone_number : undefined,
    ...readAddressParts(components),
  };
}

export async function fetchPlaceLocation(
  placeId: string,
  sessionToken?: string
): Promise<ResolvedPlace | null> {
  const apiKey = googleMapsApiKey();
  if (!apiKey) {
    throw new PlacesError("Google Maps API key not configured", "MISSING_API_KEY");
  }

  const id = normalizePlaceId(placeId);
  if (!id) return null;

  const detailsUrl = new URL(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}`);
  if (sessionToken) detailsUrl.searchParams.set("sessionToken", sessionToken);

  try {
    const response = await fetchWithTimeout(detailsUrl.toString(), {
      headers: {
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": DETAILS_FIELD_MASK,
      },
    });
    const body = await readJson(response);
    if (response.ok) {
      const parsed = parseModernPlace(body, id);
      if (parsed) return parsed;
    } else {
      const message = googleErrorMessage(body, response.status);
      if (!isPlacesAccessError(response.status, message) && response.status !== 404) {
        console.error("Place details (new) failed:", message);
      }
    }
  } catch (error) {
    console.error("Place details (new) request failed:", error);
  }

  const legacyUrl = new URL("https://maps.googleapis.com/maps/api/place/details/json");
  legacyUrl.searchParams.set("place_id", id);
  legacyUrl.searchParams.set(
    "fields",
    "place_id,name,formatted_address,formatted_phone_number,website,geometry,types,address_component"
  );
  if (sessionToken) legacyUrl.searchParams.set("sessiontoken", sessionToken);
  legacyUrl.searchParams.set("key", apiKey);

  try {
    const response = await fetchWithTimeout(legacyUrl.toString());
    const body = await readJson(response);
    const status = isRecord(body) && typeof body.status === "string" ? body.status : "";
    if (response.ok && (status === "OK" || status === "")) {
      return parseLegacyPlace(body, id);
    }
  } catch (error) {
    console.error("Place details (legacy) request failed:", error);
  }

  return null;
}

export { isAddressSuggestion };
