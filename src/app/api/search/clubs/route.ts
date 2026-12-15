import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { DEFAULT_SEARCH_RADIUS_KM } from "@/lib/constants";
import { GeocodingError, resolveSearchLocation } from "@/services/geocoding";
import { inferSportType, PlacesError, searchNearbyClubs } from "@/services/places";
import { mapWithConcurrency, parseSearchInput } from "@/services/search-logic";

export const maxDuration = 60;

function placesErrorMessage(error: PlacesError): string {
  if (error.code === "MISSING_API_KEY") return "Location search is not configured yet.";
  if (error.code === "PLACES_UNAVAILABLE") {
    return "Club search is unavailable. Enable Places API (New) for the Google Maps key used by this site.";
  }
  if (error.code === "TIMEOUT") {
    return "The location service took too long to respond. Please try again.";
  }
  return "Failed to search for clubs. Please try again.";
}

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const parsed = parseSearchInput(await request.json(), DEFAULT_SEARCH_RADIUS_KM);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const { address, radiusKm, latitude, longitude, placeId } = parsed.value;
    const geocoded = await resolveSearchLocation({
      address,
      latitude,
      longitude,
      placeId,
    });

    const places = await searchNearbyClubs(
      geocoded.latitude,
      geocoded.longitude,
      radiusKm,
      geocoded.country
    );

    const clubsData = (
      await mapWithConcurrency(places, 6, async (place) => {
        try {
          const sport = inferSportType(place.name, place.types);
          const club = await prisma.club.upsert({
            where: { googlePlaceId: place.placeId },
            update: {
              name: place.name,
              address: place.address,
              latitude: place.latitude,
              longitude: place.longitude,
              website: place.website,
              phone: place.phone,
              sport,
            },
            create: {
              googlePlaceId: place.placeId,
              name: place.name,
              address: place.address,
              latitude: place.latitude,
              longitude: place.longitude,
              website: place.website,
              phone: place.phone,
              sport,
            },
          });

          return {
            ...club,
            distanceKm: place.distanceKm,
          };
        } catch (error) {
          console.error(`Failed to save club ${place.placeId}:`, error);
          return null;
        }
      })
    ).filter((club) => club != null);

    if (places.length > 0 && clubsData.length === 0) {
      return NextResponse.json(
        { error: "Clubs were found but could not be saved. Please try again." },
        { status: 500 }
      );
    }

    const search = await prisma.search.create({
      data: {
        userId: session.user.id,
        searchAddress: geocoded.formattedAddress,
        searchLatitude: geocoded.latitude,
        searchLongitude: geocoded.longitude,
        radiusKm,
        clubsFound: clubsData.length,
        results: {
          create: clubsData.map((club) => ({
            clubId: club.id,
            distanceKm: club.distanceKm,
          })),
        },
      },
    });

    return NextResponse.json({
      searchId: search.id,
      address: geocoded,
      clubs: clubsData.map((club) => ({
        id: club.id,
        name: club.name,
        sport: club.sport,
        address: club.address,
        website: club.website,
        phone: club.phone,
        distanceKm: club.distanceKm,
        latitude: club.latitude,
        longitude: club.longitude,
      })),
      totalFound: clubsData.length,
    });
  } catch (error) {
    if (error instanceof GeocodingError) {
      const status =
        error.code === "MISSING_API_KEY" || error.code === "GEOCODING_DENIED" ? 503 : 400;
      return NextResponse.json({ error: error.message }, { status });
    }

    if (error instanceof PlacesError) {
      const status =
        error.code === "MISSING_API_KEY" || error.code === "PLACES_UNAVAILABLE" ? 503 : 502;
      return NextResponse.json({ error: placesErrorMessage(error) }, { status });
    }

    console.error("Search error:", error);
    return NextResponse.json(
      { error: "Failed to search for clubs. Please try again." },
      { status: 500 }
    );
  }
}
