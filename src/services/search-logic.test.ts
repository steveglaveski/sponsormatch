import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAutocompleteRequest,
  buildGeocodeUrl,
  buildLegacyAutocompleteUrl,
  calculateDistance,
  combineAttempts,
  countryFromCoordinates,
  filterPlacesByRadius,
  formatLocationLabel,
  inferSportType,
  isLikelySportsClub,
  nearbySearchBody,
  parseAutocompleteSuggestions,
  parseNewPlacesResponse,
  parseSearchInput,
  textQueriesForCountry,
} from "./search-logic.ts";

describe("parseSearchInput", () => {
  it("accepts a short Australian suburb", () => {
    const parsed = parseSearchInput({ address: "Kew", radiusKm: 10 });
    assert.equal(parsed.ok, true);
    if (parsed.ok) assert.equal(parsed.value.address, "Kew");
  });

  it("rejects an address that is too short", () => {
    const parsed = parseSearchInput({ address: "ab" });
    assert.equal(parsed.ok, false);
  });

  it("rejects latitude without longitude", () => {
    const parsed = parseSearchInput({ address: "Richmond VIC", latitude: -37.8 });
    assert.equal(parsed.ok, false);
  });

  it("keeps coordinates chosen from autocomplete", () => {
    const parsed = parseSearchInput({
      address: "Richmond VIC, Australia",
      latitude: -37.818,
      longitude: 144.998,
      placeId: "ChIJtest",
      radiusKm: 5,
    });
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.value.latitude, -37.818);
      assert.equal(parsed.value.placeId, "ChIJtest");
      assert.equal(parsed.value.radiusKm, 5);
    }
  });
});

describe("geocoding requests", () => {
  it("restricts the first lookup to Australia and biases the region", () => {
    const url = buildGeocodeUrl("test-key", {
      address: "Richmond",
      restrictToAustralia: true,
    });
    assert.equal(url.searchParams.get("components"), "country:AU");
    assert.equal(url.searchParams.get("region"), "au");
    assert.equal(url.searchParams.get("address"), "Richmond");
  });

  it("can look up a US address when the Australian search misses", () => {
    const url = buildGeocodeUrl("test-key", { address: "Richmond, VA" });
    assert.equal(url.searchParams.get("components"), null);
    assert.equal(url.searchParams.get("region"), "au");
  });
});

describe("places search", () => {
  it("asks the new nearby search for sports places, ranked by distance", () => {
    const body = nearbySearchBody(-37.8136, 144.9631, 10, "AU");
    assert.equal(body.rankPreference, "DISTANCE");
    assert.equal(body.regionCode, "AU");
    assert.ok(body.includedTypes.includes("sports_club"));
    assert.equal(body.locationRestriction.circle.radius, 10000);
  });

  it("uses a short Australian query list instead of dozens of sequential keywords", () => {
    const queries = textQueriesForCountry("AU");
    assert.ok(queries.length <= 6);
    assert.ok(queries.includes("football club"));
    assert.ok(queries.includes("netball club"));
    assert.equal(textQueriesForCountry("US").includes("little league"), true);
  });

  it("parses Places API (New) results and drops incomplete rows", () => {
    const places = parseNewPlacesResponse({
      places: [
        {
          id: "abc",
          displayName: { text: "Richmond Football Club" },
          formattedAddress: "Punt Rd, Richmond VIC",
          location: { latitude: -37.82, longitude: 145 },
          types: ["sports_club"],
          websiteUri: "https://example.com",
        },
        { id: "missing-location", displayName: { text: "Nope" } },
      ],
    });
    assert.equal(places.length, 1);
    assert.equal(places[0]?.name, "Richmond Football Club");
    assert.equal(places[0]?.website, "https://example.com");
  });

  it("treats a successful empty response differently from a total failure", () => {
    assert.equal(combineAttempts([{ ok: true, places: [] }]).outcome, "empty");
    assert.equal(
      combineAttempts([{ ok: false, places: [], accessDenied: true }]).outcome,
      "fail"
    );
  });

  it("drops clubs outside the radius and hotels that are not clubs", () => {
    const places = filterPlacesByRadius(-37.8136, 144.9631, 5, [
      {
        placeId: "near",
        name: "Richmond Football Club",
        address: "Richmond",
        latitude: -37.82,
        longitude: 144.99,
        types: ["sports_club"],
      },
      {
        placeId: "far",
        name: "Geelong Football Club",
        address: "Geelong",
        latitude: -38.15,
        longitude: 144.35,
        types: ["sports_club"],
      },
      {
        placeId: "hotel",
        name: "Richmond Club Hotel",
        address: "Richmond",
        latitude: -37.82,
        longitude: 144.99,
        types: ["lodging"],
      },
    ]);
    assert.deepEqual(
      places.map((place) => place.placeId),
      ["near"]
    );
  });

  it("keeps an RSL and rejects a plain hotel", () => {
    assert.equal(isLikelySportsClub("Richmond RSL", ["bar"]), true);
    assert.equal(isLikelySportsClub("Grand Hotel", ["lodging"]), false);
  });
});

describe("sport labels", () => {
  it("does not treat Gympie or Box Hill as gymnastics or boxing", () => {
    assert.equal(inferSportType("Gympie Sports Club", []), "Multi-Sport");
    assert.equal(inferSportType("Box Hill Sports Club", []), "Multi-Sport");
  });

  it("still recognises the sport in the club name", () => {
    assert.equal(inferSportType("Carlton Football Club", []), "Football");
    assert.equal(inferSportType("Richmond Cricket Club", []), "Cricket");
    assert.equal(inferSportType("Bondi Surf Club", []), "Surf");
    assert.equal(inferSportType("Hawthorn Gymnastics", []), "Gymnastics");
  });
});

describe("autocomplete", () => {
  it("restricts suggestions to Australia", () => {
    const body = buildAutocompleteRequest("Rich", "session-token");
    assert.deepEqual(body.includedRegionCodes, ["au"]);
    assert.equal(body.languageCode, "en-AU");
    assert.ok(body.includedPrimaryTypes?.includes("locality"));
    assert.ok((body.includedPrimaryTypes?.length ?? 0) <= 5);

    const legacy = buildLegacyAutocompleteUrl("Rich", "test-key", "session-token");
    assert.equal(legacy.searchParams.get("components"), "country:au");
    assert.equal(legacy.searchParams.get("types"), "geocode");
  });

  it("parses new and legacy suggestion payloads", () => {
    const modern = parseAutocompleteSuggestions({
      suggestions: [
        {
          placePrediction: {
            placeId: "ChIJrichmond",
            text: { text: "Richmond VIC, Australia" },
            structuredFormat: {
              mainText: { text: "Richmond" },
              secondaryText: { text: "VIC, Australia" },
            },
            types: ["locality", "political"],
          },
        },
        {
          placePrediction: {
            placeId: "business",
            text: { text: "Richmond Cafe" },
            types: ["cafe", "establishment"],
          },
        },
      ],
    });
    assert.equal(modern.length, 1);
    assert.equal(modern[0]?.mainText, "Richmond");

    const legacy = parseAutocompleteSuggestions({
      predictions: [
        {
          place_id: "legacy-id",
          description: "Richmond VIC, Australia",
          structured_formatting: {
            main_text: "Richmond",
            secondary_text: "VIC, Australia",
          },
        },
      ],
    });
    assert.equal(legacy[0]?.placeId, "legacy-id");
  });
});

describe("location helpers", () => {
  it("recognises Australian and US coordinates", () => {
    assert.equal(countryFromCoordinates(-37.8136, 144.9631), "AU");
    assert.equal(countryFromCoordinates(37.54, -77.46), "US");
    assert.equal(countryFromCoordinates(51.5, -0.12), null);
  });

  it("measures a short Melbourne distance in kilometres", () => {
    const distance = calculateDistance(-37.8136, 144.9631, -37.82, 144.983);
    assert.ok(distance > 1 && distance < 3);
  });

  it("falls back to the formatted address when a suburb is missing", () => {
    assert.equal(
      formatLocationLabel({ suburb: "", state: "", formattedAddress: "Punt Rd, Richmond VIC" }),
      "Punt Rd, Richmond VIC"
    );
    assert.equal(
      formatLocationLabel({ suburb: "Richmond", state: "VIC", formattedAddress: "ignored" }),
      "Richmond, VIC"
    );
  });
});
