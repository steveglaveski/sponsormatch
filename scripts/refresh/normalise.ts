import { AUSTRALIAN_STATES, type AustralianState } from "../../src/lib/constants";

const STATE_NAMES: Record<string, AustralianState> = {
  victoria: "VIC",
  vic: "VIC",
  "new south wales": "NSW",
  nsw: "NSW",
  queensland: "QLD",
  qld: "QLD",
  "western australia": "WA",
  wa: "WA",
  "south australia": "SA",
  sa: "SA",
  tasmania: "TAS",
  tas: "TAS",
  "northern territory": "NT",
  nt: "NT",
  "australian capital territory": "ACT",
  act: "ACT",
};

const AU_SECOND_LEVEL = new Set(["com", "net", "org", "asn", "id", "edu", "gov"]);

/**
 * Fold a club or sponsor name for comparison.
 * Legal suffixes and a leading "the" are removed. Sport words stay, so
 * "Richmond Football Club" and "Richmond Cricket Club" do not collapse together.
 */
export function normaliseName(name: string | null | undefined): string {
  if (!name) return "";
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/\b(proprietary|pty\.?|ltd\.?|limited|inc\.?|incorporated|co\.?)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\s*the\s+/, "")
    .trim();
}

export function normaliseState(input: string | null | undefined): AustralianState | null {
  if (!input) return null;
  const key = input.trim().toLowerCase().replace(/\./g, "");
  return STATE_NAMES[key] ?? null;
}

export function normalisePostcode(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.trim();
  return /^\d{4}$/.test(digits) ? digits : null;
}

/** Rough bounding box covering the states this refresh searches. */
export function isAustralianCoordinate(latitude: number, longitude: number): boolean {
  return latitude <= -10 && latitude >= -45 && longitude >= 112 && longitude <= 154;
}

export function canonicalWebsite(input: string | null | undefined): string | null {
  if (!input) return null;
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (!url.hostname || !url.hostname.includes(".")) return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = url.pathname.replace(/\/+$/, "");
    return `https://${host}${path === "/" ? "" : path}`;
  } catch {
    return null;
  }
}

export function baseDomain(input: string | null | undefined): string | null {
  const canonical = canonicalWebsite(input);
  if (!canonical) return null;
  const host = new URL(canonical).hostname;
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  const tld = parts[parts.length - 1];
  const second = parts[parts.length - 2];
  if (tld === "au" && AU_SECOND_LEVEL.has(second) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

export function comparablePhone(input: string | null | undefined): string {
  let digits = (input ?? "").replace(/\D/g, "");
  if (digits.startsWith("61") && digits.length >= 10) {
    digits = `0${digits.slice(2)}`;
  }
  return digits;
}

export function phonesEquivalent(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const a = comparablePhone(left);
  const b = comparablePhone(right);
  return a.length > 0 && a === b;
}

export function coordinatesClose(
  leftLat: number | null,
  leftLng: number | null,
  rightLat: number | null,
  rightLng: number | null,
): boolean {
  if (leftLat == null || leftLng == null || rightLat == null || rightLng == null) return false;
  return Math.abs(leftLat - rightLat) < 0.00001 && Math.abs(leftLng - rightLng) < 0.00001;
}

export interface AddressParts {
  suburb: string | null;
  state: AustralianState | null;
  postcode: string | null;
  country: string | null;
}

export interface AddressComponent {
  long_name: string;
  short_name: string;
  types: string[];
}

export function parseAddressComponents(components: AddressComponent[] | null | undefined): AddressParts {
  const list = components ?? [];
  const find = (...types: string[]) =>
    list.find((component) => types.some((type) => component.types.includes(type)));

  const suburb =
    find("locality")?.long_name ||
    find("postal_town")?.long_name ||
    find("sublocality_level_1")?.long_name ||
    find("sublocality")?.long_name ||
    null;
  const country = find("country")?.short_name?.toUpperCase() || null;
  const state = normaliseState(find("administrative_area_level_1")?.short_name);
  const postcode = normalisePostcode(find("postal_code")?.long_name);

  return {
    suburb: suburb?.trim() || null,
    state,
    postcode,
    country,
  };
}

const STATE_PATTERN = AUSTRALIAN_STATES.join("|");

/**
 * Fallback when Place Details has a formatted address but no components.
 * "45 Beach Rd, Bondi Beach NSW 2026, Australia" -> Bondi Beach / NSW / 2026.
 */
export function parseAustralianFormattedAddress(address: string | null | undefined): AddressParts {
  const empty: AddressParts = { suburb: null, state: null, postcode: null, country: null };
  if (!address) return empty;
  const trimmed = address.trim();
  const country = /australia\s*$/i.test(trimmed) ? "AU" : null;

  const withPostcode = new RegExp(
    String.raw`(?:,\s*|^)([^,\d]+?)\s+(${STATE_PATTERN})\s+(\d{4})\s*(?:,\s*Australia)?\s*$`,
    "i",
  );
  const postcodeMatch = trimmed.match(withPostcode);
  if (postcodeMatch) {
    return {
      suburb: cleanSuburb(postcodeMatch[1]),
      state: normaliseState(postcodeMatch[2]),
      postcode: postcodeMatch[3],
      country: country ?? "AU",
    };
  }

  const withoutPostcode = new RegExp(
    String.raw`(?:,\s*|^)([^,\d]+?)\s+(${STATE_PATTERN})\s*(?:,\s*Australia)?\s*$`,
    "i",
  );
  const stateMatch = trimmed.match(withoutPostcode);
  if (stateMatch) {
    return {
      suburb: cleanSuburb(stateMatch[1]),
      state: normaliseState(stateMatch[2]),
      postcode: null,
      country: country ?? "AU",
    };
  }

  return { ...empty, country };
}

function cleanSuburb(value: string | undefined): string | null {
  const suburb = value?.replace(/\s+/g, " ").trim() ?? "";
  if (!suburb || /\d/.test(suburb) || suburb.length < 2) return null;
  return suburb;
}

export function blankToNull(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}
