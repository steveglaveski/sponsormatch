import { NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";

function publicOrigin(request: NextRequest): string {
  // Behind App Runner, an ALB, or Vercel the connection to the Node process
  // is not the public URL. NEXTAUTH_URL is the canonical origin for both
  // deployments. When it is unset (local dev), use the incoming request.
  const configured = process.env.NEXTAUTH_URL?.replace(/\/$/, "");
  if (configured) return configured;
  return request.nextUrl.origin;
}

export async function middleware(request: NextRequest) {
  const token = await getToken({ req: request });

  if (!token) {
    const loginUrl = new URL("/login", publicOrigin(request));
    loginUrl.searchParams.set("callbackUrl", request.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/search/:path*",
    "/sponsors/:path*",
    "/email/:path*",
    "/settings/:path*",
  ],
};
