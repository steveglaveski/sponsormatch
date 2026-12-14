#!/bin/sh
# Container entrypoint.
#
#   node server.js              start the app (default)
#   migrate                     apply pending Prisma migrations and exit
#   RUN_MIGRATIONS=true         apply migrations, then start the app
#
# Migrations are opt-in. `prisma migrate deploy` is safe to repeat (it only
# applies pending migrations and takes a lock), but a failed migration should
# not crash-loop every replica. Run `migrate` once per deploy, or set
# RUN_MIGRATIONS=true on a single instance.
#
# Docker sets HOSTNAME to the container id. Next.js standalone would then
# bind that name instead of every interface, so App Runner and ECS cannot
# reach the process. Always listen on 0.0.0.0 and on $PORT (App Runner
# injects the port it routes to).

set -eu

export HOSTNAME=0.0.0.0
export PORT="${PORT:-3000}"

cd /app

if [ "${1:-}" = "migrate" ]; then
  echo "Applying Prisma migrations"
  exec prisma migrate deploy
fi

if [ "${RUN_MIGRATIONS:-}" = "true" ]; then
  echo "RUN_MIGRATIONS=true: applying Prisma migrations before start"
  prisma migrate deploy
fi

exec "$@"
