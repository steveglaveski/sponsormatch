import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Liveness check for App Runner, ECS, and the Docker HEALTHCHECK.
 * Does not touch the database: a database blip should not fail the
 * process check and roll the service.
 */
export function GET() {
  return NextResponse.json(
    { status: "ok" },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
