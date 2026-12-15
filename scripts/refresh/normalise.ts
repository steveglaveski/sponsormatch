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

/**
 * Australia Post ranges. Used when Club.state is null and the address only
 * has a postcode, which is how the current production rows are stored.
 */
export function stateFromAustralianPostcode(postcode: string | null | undefined): AustralianState | null {
  const digits = normalisePostcode(postcode ?? null);
  if (!digits) return null;
  const value = Number(digits);
  if ((value >= 200 && value <= 299) || (value >= 2600 && value <= 2618) || (value >= 2900 && value <= 2920)) {
    return "ACT";
  }
  if (value >= 800 && value <= 999) return "NT";
  if ((value >= 1000 && value <= 2599) || (value >= 2619 && value <= 2899) || (value >= 2921 && value <= 2999)) {
    return "NSW";
  }
  if ((value >= 3000 && value <= 3999) || (value >= 8000 && value <= 8999)) return "VIC";
  if ((value >= 4000 && value <= 4999) || (value >= 9000 && value <= 9999)) return "QLD";
  if (value >= 5000 && value <= 5999) return "SA";
  if (value >= 6000 && value <= 6999) return "WA";
  if (value >= 7000 && value <= 7999) return "TAS";
  return null;
}

const FOREIGN_COUNTRY =
  /\b(united states|u\.s\.a\.?|usa|united kingdom|u\.k\.|great britain|england|scotland|wales|new zealand|canada|india|south africa|singapore|ireland|germany|france|japan|china)\b/i;
const US_ZIP = /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/;

export interface DerivedAddress {
  country: "AU" | "non_au" | "unknown";
  state: AustralianState | null;
  suburb: string | null;
  postcode: string | null;
  reason: string | null;
}

/**
 * Club.state, suburb, and postcode are null on the current production rows.
 * The formatted address still contains "Richmond VIC 3121" or a state name.
 */
export function deriveAddressLocation(
  address: string | null | undefined,
  latitude?: number | null,
  longitude?: number | null,
): DerivedAddress {
  const text = address?.replace(/\s+/g, " ").trim() ?? "";
  const mentionsAustralia = /\baustralia\b/i.test(text);
  if (!mentionsAustralia && text && (FOREIGN_COUNTRY.test(text) || US_ZIP.test(text))) {
    return {
      country: "non_au",
      state: null,
      suburb: null,
      postcode: null,
      reason: "Address is outside Australia. The row was left in place.",
    };
  }
  const parsed = parseAustralianAddress(text);
  const postcode = parsed.postcode ?? findAustralianPostcode(text);
  const state = parsed.state ?? stateFromAustralianPostcode(postcode);
  const looksAustralian = mentionsAustralia || state != null;

  if (looksAustralian) {
    return { country: "AU", state, suburb: parsed.suburb, postcode, reason: null };
  }
  if ((text && FOREIGN_COUNTRY.test(text)) || US_ZIP.test(text)) {
    return {
      country: "non_au",
      state: null,
      suburb: null,
      postcode: null,
      reason: "Address is outside Australia. The row was left in place.",
    };
  }
  if (latitude != null && longitude != null && !isAustralianCoordinate(latitude, longitude)) {
    return {
      country: "non_au",
      state: null,
      suburb: null,
      postcode: null,
      reason: "Coordinates are outside Australia. The row was left in place.",
    };
  }
  return { country: "unknown", state: null, suburb: null, postcode: null, reason: null };
}

const STATE_WORDS: Array<[string, AustralianState]> = [
  ["australian capital territory", "ACT"],
  ["new south wales", "NSW"],
  ["western australia", "WA"],
  ["south australia", "SA"],
  ["northern territory", "NT"],
  ["victoria", "VIC"],
  ["queensland", "QLD"],
  ["tasmania", "TAS"],
  ["nsw", "NSW"],
  ["qld", "QLD"],
  ["vic", "VIC"],
  ["wa", "WA"],
  ["sa", "SA"],
  ["tas", "TAS"],
  ["nt", "NT"],
  ["act", "ACT"],
];

function parseAustralianAddress(address: string): AddressParts {
  const fromCodes = parseAustralianFormattedAddress(address);
  if (fromCodes.state) return fromCodes;
  if (!address) return fromCodes;
  const pattern = STATE_WORDS.map(([word]) => word.replace(/\s+/g, "\\s+")).join("|");
  const commaForm = new RegExp(String.raw`([^,\d][^,]*?)\s*,\s*(${pattern})\b(?:\s+(\d{4}))?`, "i");
  const spaceForm = new RegExp(String.raw`(?:,\s*|^)([^,\d]+?)\s+(${pattern})\b(?:\s+(\d{4}))?`, "i");
  const match = address.match(commaForm) ?? address.match(spaceForm);
  if (!match) return fromCodes;
  const word = match[2].toLowerCase().replace(/\s+/g, " ");
  const state = STATE_WORDS.find(([name]) => name === word)?.[1] ?? null;
  return {
    suburb: cleanSuburb(match[1]),
    state,
    postcode: normalisePostcode(match[3]),
    country: /\baustralia\b/i.test(address) ? "AU" : fromCodes.country,
  };
}

function findAustralianPostcode(address: string): string | null {
  const codes = [...address.matchAll(/\b(\d{4})\b/g)]
    .map((match) => match[1])
    .filter((code) => stateFromAustralianPostcode(code));
  return codes.at(-1) ?? null;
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
