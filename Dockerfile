# SponsorMatch production image.
# Multi-stage build for AWS App Runner and ECS Fargate.
# Vercel does not use this file. `vercel-build` is unchanged.
#
#   docker build -t sponsormatch .
#   docker run --rm -e DATABASE_URL=... sponsormatch migrate
#   docker run --rm -p 3000:3000 -e DATABASE_URL=... -e NEXTAUTH_URL=... -e NEXTAUTH_SECRET=... sponsormatch

FROM node:22-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# --- dependencies (includes devDependencies required to compile) ---
FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
# `prisma generate` (postinstall) reads DATABASE_URL from the schema but does
# not connect. Playwright is a devDependency; skip its browser download.
ENV DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public"
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm ci

# --- compile the standalone server ---
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public"
ENV DOCKER_BUILD=true
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
# Inlined into the client bundle. Empty is fine; the map shows its existing
# "API key not configured" state until you rebuild with the key.
ARG NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=""
ENV NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=$NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
RUN npm run build

# --- runtime ---
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV HOME=/tmp

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --home-dir /tmp --shell /usr/sbin/nologin nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma

# Standalone file tracing sometimes omits the Prisma query engine.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma/client ./node_modules/@prisma/client

# Prisma CLI for the opt-in migrate command. Copied from the builder so the
# version stays locked to package-lock.json. The CLI's own dependencies all
# live under node_modules/@prisma.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/prisma /opt/prisma/node_modules/prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma /opt/prisma/node_modules/@prisma
RUN printf '%s\n' '#!/bin/sh' 'exec node /opt/prisma/node_modules/prisma/build/index.js "$@"' > /usr/local/bin/prisma \
  && chmod 755 /usr/local/bin/prisma

COPY --chown=nextjs:nodejs docker/entrypoint.sh ./entrypoint.sh
RUN chmod 755 ./entrypoint.sh

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./entrypoint.sh"]
CMD ["node", "server.js"]
