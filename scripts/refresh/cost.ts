import type { ApiUsage, CostEstimate } from "./types";

/**
 * Legacy Places SKUs, global list, first paid tier.
 * Source: Google Maps Platform core services pricing list, updated 10 Dec 2026.
 * https://developers.google.com/maps/billing-and-pricing/pricing
 *
 * Nearby Search and Text Search cannot take a field mask. Each successful
 * request bills the base SKU plus Contact Data and Atmosphere Data.
 * Place Details here requests contact fields (website, phone) and no atmosphere fields.
 */
export const LEGACY_PLACE_PRICES = {
  nearbySearchUsd: 0.032,
  textSearchUsd: 0.032,
  placeDetailsUsd: 0.017,
  contactDataUsd: 0.003,
  atmosphereDataUsd: 0.005,
} as const;

export const LEGACY_PLACE_FREE_CAPS = {
  nearbySearch: 5000,
  textSearch: 5000,
  placeDetails: 5000,
  contactData: 1000,
  atmosphereData: 1000,
} as const;

export function roundUsd(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function billable(count: number, freeCap: number, unitUsd: number): number {
  return Math.max(0, count - freeCap) * unitUsd;
}

export function estimateGoogleCost(usage: ApiUsage): CostEstimate {
  const contactEvents = usage.nearbySearch + usage.textSearch + usage.placeDetails;
  const atmosphereEvents = usage.nearbySearch + usage.textSearch;

  const without =
    usage.nearbySearch * LEGACY_PLACE_PRICES.nearbySearchUsd +
    usage.textSearch * LEGACY_PLACE_PRICES.textSearchUsd +
    usage.placeDetails * LEGACY_PLACE_PRICES.placeDetailsUsd +
    contactEvents * LEGACY_PLACE_PRICES.contactDataUsd +
    atmosphereEvents * LEGACY_PLACE_PRICES.atmosphereDataUsd;

  const withCap =
    billable(usage.nearbySearch, LEGACY_PLACE_FREE_CAPS.nearbySearch, LEGACY_PLACE_PRICES.nearbySearchUsd) +
    billable(usage.textSearch, LEGACY_PLACE_FREE_CAPS.textSearch, LEGACY_PLACE_PRICES.textSearchUsd) +
    billable(usage.placeDetails, LEGACY_PLACE_FREE_CAPS.placeDetails, LEGACY_PLACE_PRICES.placeDetailsUsd) +
    billable(contactEvents, LEGACY_PLACE_FREE_CAPS.contactData, LEGACY_PLACE_PRICES.contactDataUsd) +
    billable(atmosphereEvents, LEGACY_PLACE_FREE_CAPS.atmosphereData, LEGACY_PLACE_PRICES.atmosphereDataUsd);

  return {
    withMonthlyFreeCapUsd: roundUsd(withCap),
    withoutMonthlyFreeCapUsd: roundUsd(without),
    contactEvents,
    atmosphereEvents,
  };
}
