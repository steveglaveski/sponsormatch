import type { NextConfig } from "next";

// Standalone output is for the Docker image (App Runner and ECS). Vercel and
// Amplify Hosting run a normal `next build` and do not use this mode. The
// image build sets DOCKER_BUILD=true. Leave that variable unset everywhere
// else. Amplify in particular deploys the `.next` directory, not standalone.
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
