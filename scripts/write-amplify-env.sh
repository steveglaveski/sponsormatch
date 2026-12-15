#!/bin/sh
# Amplify Hosting passes console environment variables into the build, and
# does not pass them to the Next.js server when it handles a request.
# Next.js loads .env.production for that server. This is the approach in
# https://docs.aws.amazon.com/amplify/latest/userguide/ssr-environment-variables.html
#
# grep exits 1 when nothing matches. Optional variables may be unset, so a
# miss must not fail the build. Required names are checked afterwards.
# Values are never printed.

set -eu

: > .env.production

env | grep -E '^(DATABASE_URL|NEXTAUTH_URL|NEXTAUTH_SECRET|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|GOOGLE_MAPS_API_KEY|STRIPE_SECRET_KEY|STRIPE_PUBLISHABLE_KEY|STRIPE_WEBHOOK_SECRET|STRIPE_PRICE_STARTER|STRIPE_PRICE_PRO|STRIPE_PRICE_UNLIMITED|RESEND_API_KEY|EMAIL_FROM|HUNTER_API_KEY|ANTHROPIC_API_KEY|SENTRY_DSN)=' >> .env.production || true
env | grep -E '^NEXT_PUBLIC_[A-Za-z0-9_]*=' >> .env.production || true

missing=0
for key in DATABASE_URL NEXTAUTH_URL NEXTAUTH_SECRET; do
  if ! grep -q "^${key}=" .env.production; then
    echo "Missing required Amplify environment variable: ${key}"
    missing=1
  fi
done

if [ "$missing" -ne 0 ]; then
  echo "Set the missing variables in the Amplify console, then redeploy."
  exit 1
fi

count=$(grep -c '=' .env.production || true)
echo "Wrote ${count} entries to .env.production"
