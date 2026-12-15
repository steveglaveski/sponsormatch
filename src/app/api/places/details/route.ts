import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { fetchPlaceLocation } from "@/services/places-autocomplete";
import { SUPPORTED_COUNTRIES } from "@/lib/constants";

const detailsSchema = z.object({
  placeId: z.string().trim().min(1).max(300),
  sessionToken: z.string().trim().min(8).max(80).optional(),
});

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = detailsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  try {
    const place = await fetchPlaceLocation(parsed.data.placeId, parsed.data.sessionToken);
    if (!place) {
      return NextResponse.json({ error: "Could not confirm that address" }, { status: 404 });
    }

    if (
      place.country &&
      !SUPPORTED_COUNTRIES.includes(place.country as (typeof SUPPORTED_COUNTRIES)[number])
    ) {
      return NextResponse.json(
        { error: "Choose an address in Australia or the United States." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      placeId: place.placeId,
      address: place.formattedAddress,
      latitude: place.latitude,
      longitude: place.longitude,
      suburb: place.suburb,
      state: place.state,
      country: place.country,
    });
  } catch (error) {
    console.error("Place details error:", error);
    return NextResponse.json({ error: "Could not confirm that address" }, { status: 502 });
  }
}
