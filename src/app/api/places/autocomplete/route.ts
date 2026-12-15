import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { autocompleteAustralianPlaces } from "@/services/places-autocomplete";

const autocompleteSchema = z.object({
  input: z.string().trim().min(1).max(200),
  sessionToken: z.string().trim().min(8).max(80).optional(),
});

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = autocompleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  try {
    const suggestions = await autocompleteAustralianPlaces(
      parsed.data.input,
      parsed.data.sessionToken
    );
    return NextResponse.json({ suggestions });
  } catch (error) {
    console.error("Autocomplete error:", error);
    return NextResponse.json({ suggestions: [], unavailable: true });
  }
}
