import type { NextConfig } from "next";

// Standalone output is for the Docker image (App Runner and ECS). Vercel does
// not use this mode; its builder traces files itself. The image build sets
// DOCKER_BUILD=true. A normal `next build` / `vercel-build` leaves it unset.
const dockerBuild = process.env.DOCKER_BUILD === "true";

const nextConfig: NextConfig = {
  ...(dockerBuild
    ? {
        output: "standalone" as const,
        // Load Prisma from node_modules so the query engine shipped in the
        // image is the one the server uses, instead of a bundled copy.
        serverExternalPackages: ["@prisma/client"],
        outputFileTracingIncludes: {
          "/*": [
            "./node_modules/.prisma/client/**/*",
            "./node_modules/@prisma/client/**/*",
          ],
        },
      }
    : {}),
};

export default nextConfig;
