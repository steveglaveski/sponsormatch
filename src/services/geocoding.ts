import { SUPPORTED_COUNTRIES, type SupportedCountry } from "@/lib/constants";
import { fetchPlaceLocation } from "./places-autocomplete";
import {
  buildGeocodeUrl,
  calculateDistance,
  countryFromCoordinates,
  fetchWithTimeout,
  googleMapsApiKey,
  readJson,
} from "./search-logic";

export { calculateDistance };

export interface GeocodingResult {
  formattedAddress: string;
  latitude: number;
  longitude: number;
  suburb: string;
  state: string;
  postcode: string;
  country: string;
}

interface GoogleGeocodingResponse {
  results: Array<{
    formatted_address: string;
    geometry: {
      location: {
        lat: number;
        lng: number;
      };
    };
    address_components: Array<{
      long_name: string;
      short_name: string;
      types: string[];
    }>;
  }>;
  status: string;
  error_message?: string;
}

export class GeocodingError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "GeocodingError";
    this.code = code;
  }
}

export interface SearchLocationInput {
  address: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
}

function requireApiKey(): string {
  const apiKey = googleMapsApiKey();
  if (!apiKey) {
    throw new GeocodingError(
      "Address lookup is not configured yet.",
      "MISSING_API_KEY"
    );
  }
  return apiKey;
}

function isSupportedCountry(country: string): country is SupportedCountry {
  return SUPPORTED_COUNTRIES.includes(country as SupportedCountry);
}

function unsupportedCountry(): never {
  throw new GeocodingError(
    "We currently support Australia and the United States. Please enter an address in one of these countries.",
    "UNSUPPORTED_COUNTRY"
  );
}

function component(
  components: GoogleGeocodingResponse["results"][number]["address_components"],
  type: string,
  form: "long_name" | "short_name" = "long_name"
): string {
  return components.find((entry) => entry.types.includes(type))?.[form] || "";
}

function toGeocodingResult(
  result: GoogleGeocodingResponse["results"][number],
  coordinates?: { latitude: number; longitude: number }
): GeocodingResult {
  const components = result.address_components || [];
  const country = component(components, "country", "short_name");
  if (!isSupportedCountry(country)) unsupportedCountry();

  const suburb =
    component(components, "locality") ||
    component(components, "postal_town") ||
    component(components, "sublocality") ||
    component(components, "sublocality_level_1");

  return {
    formattedAddress: result.formatted_address,
    latitude: coordinates?.latitude ?? result.geometry.location.lat,
    longitude: coordinates?.longitude ?? result.geometry.location.lng,
    suburb,
    state: component(components, "administrative_area_level_1", "short_name"),
    postcode: component(components, "postal_code"),
    country,
  };
}

async function requestGeocode(
  apiKey: string,
  options: {
    address?: string;
    latitude?: number;
    longitude?: number;
    restrictToAustralia?: boolean;
  }
): Promise<GeocodingResult | null> {
  const response = await fetchWithTimeout(buildGeocodeUrl(apiKey, options).toString());
  const data = (await readJson(response)) as GoogleGeocodingResponse;

  if (data.status === "ZERO_RESULTS") return null;
  if (data.status === "REQUEST_DENIED") {
    throw new GeocodingError(
      "Address lookup was rejected. Enable the Geocoding API for this Google Maps key.",
      "GEOCODING_DENIED"
    );
  }
  if (data.status !== "OK") {
    throw new GeocodingError(
      data.error_message || "Failed to look up that address",
      data.status || "GEOCODING_FAILED"
    );
  }

  const result = data.results?.[0];
  if (!result) return null;
  return toGeocodingResult(
    result,
    options.latitude != null && options.longitude != null
      ? { latitude: options.latitude, longitude: options.longitude }
      : undefined
  );
}

/**
 * Geocode a typed address. Australian matches are preferred because the
 * app is hosted in the US, where an unbiased lookup returns the American
 * place of the same name.
 */
export async function geocodeAddress(address: string): Promise<GeocodingResult> {
  const apiKey = requireApiKey();
  const australian = await requestGeocode(apiKey, {
    address,
    restrictToAustralia: true,
  });
  if (australian) return australian;

  try {
    const fallback = await requestGeocode(apiKey, { address });
    if (fallback) return fallback;
  } catch (error) {
    if (error instanceof GeocodingError && error.code === "UNSUPPORTED_COUNTRY") {
      throw new GeocodingError(
        "Address not found in Australia or the United States. Please enter a valid address.",
        "NOT_FOUND"
      );
    }
    throw error;
  }

  throw new GeocodingError(
    "Address not found. Please enter a valid Australian or US address.",
    "NOT_FOUND"
  );
}

async function reverseGeocode(
  latitude: number,
  longitude: number,
  apiKey: string
): Promise<GeocodingResult> {
  const result = await requestGeocode(apiKey, { latitude, longitude });
  if (!result) {
    throw new GeocodingError("Address not found for that location.", "NOT_FOUND");
  }
  return { ...result, latitude, longitude };
}

/**
 * Prefer coordinates from Places autocomplete. Fall back to AU-first
 * geocoding when the user types an address without choosing a suggestion.
 */
export async function resolveSearchLocation(
  input: SearchLocationInput
): Promise<GeocodingResult> {
  let latitude = input.latitude;
  let longitude = input.longitude;
  let fromPlace: Awaited<ReturnType<typeof fetchPlaceLocation>> = null;

  if (input.placeId && (latitude == null || longitude == null)) {
    fromPlace = await fetchPlaceLocation(input.placeId);
    if (fromPlace) {
      latitude = fromPlace.latitude;
      longitude = fromPlace.longitude;
    }
  }

  if (latitude != null && longitude != null) {
    if (fromPlace?.country && isSupportedCountry(fromPlace.country)) {
      return {
        formattedAddress: fromPlace.formattedAddress || input.address,
        latitude,
        longitude,
        suburb: fromPlace.suburb,
        state: fromPlace.state,
        postcode: fromPlace.postcode,
        country: fromPlace.country,
      };
    }

    const apiKey = requireApiKey();
    try {
      return await reverseGeocode(latitude, longitude, apiKey);
    } catch (error) {
      if (error instanceof GeocodingError && error.code === "UNSUPPORTED_COUNTRY") {
        throw error;
      }
      if (error instanceof GeocodingError && error.code === "MISSING_API_KEY") throw error;
      if (error instanceof GeocodingError && error.code === "GEOCODING_DENIED") throw error;

      const guessed = countryFromCoordinates(latitude, longitude);
      if (!guessed) unsupportedCountry();
      return {
        formattedAddress: fromPlace?.formattedAddress || input.address,
        latitude,
        longitude,
        suburb: fromPlace?.suburb || "",
        state: fromPlace?.state || "",
        postcode: fromPlace?.postcode || "",
        country: guessed,
      };
    }
  }

  return geocodeAddress(input.address);
}
