# Deploy SponsorMatch on AWS Amplify Hosting

Amplify Hosting builds this repository from GitHub and runs it as Next.js SSR. That is a separate path from the Docker image used by App Runner ([DEPLOY_AWS.md](DEPLOY_AWS.md)). Vercel is unchanged: it still uses `vercel.json` and `npm run vercel-build`.

Leave `DOCKER_BUILD` unset in Amplify. When that variable is `true`, `next.config.ts` emits a standalone bundle for the container. Amplify deploys the normal `.next` output and will not start a standalone server.

## What the build does

`amplify.yml` at the repo root:

1. Selects Node.js 22.
2. Runs `npm ci` (which also runs `prisma generate` from `postinstall`).
3. Writes the console environment variables into `.env.production`.
4. Runs `prisma generate` again, then `npm run build` (`prisma generate && next build`).
5. Publishes `.next` as the artifact and caches `node_modules` and `.next/cache`.

Amplify gives those console variables to the **build**. It does not give them to the Next.js server that handles requests. Next.js reads `.env.production` for that server. `scripts/write-amplify-env.sh` copies the names this app uses, which is the approach in Amplify's [SSR environment variables](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-environment-variables.html) guide. The file is gitignored. A new build is required after any variable change, because the values are copied at build time.

`DATABASE_URL`, `NEXTAUTH_URL`, and `NEXTAUTH_SECRET` must be set or the build stops. The other names are copied when they are present.

Prisma's `binaryTargets` include `rhel-openssl-3.0.x`, the query engine for Amazon Linux 2023 (Amplify's SSR compute), plus `debian-openssl-3.0.x` for the App Runner image. `prisma generate` on the Amplify builder produces the engine that compute will load.

## 1. Create the app

1. Sign in to the AWS console and open **AWS Amplify**.
2. Choose **Create new app** (or **Deploy an app** / **Host web app**, depending on the console).
3. Choose **GitHub** as the source. Authorize the Amplify GitHub app if AWS asks, and grant it the `sponsormatch` repository.
4. Select repository **steveglaveski/sponsormatch**.
5. Select the branch to deploy. Use **master** after this pull request is merged. To try the branch first, select **cursor/aws-app-runner-03b3**.
6. Confirm Amplify detected **Next.js** and SSR (`WEB_COMPUTE`). The build settings must use the `amplify.yml` in the repository. Do not replace it with a generated spec. A generated spec omits the `.env.production` step, and the live server then sees empty environment variables.
7. If the wizard offers a service role, create one or pick the existing Amplify service role. Amplify needs it to build and deploy.
8. Continue to environment variables in the next section before you start the first build, if the wizard lets you add them now. Otherwise save the app and add them before the first deploy (step 2).
9. Choose **Save and deploy** only after the variables and Node version below are set.

## 2. Environment variables

In the create wizard this is **Advanced settings**. On an existing app: **Hosting** → **Environment variables** (or **App settings** → **Environment variables**). Add them for the branch you are deploying. Amplify can mark a variable as a secret in the console; do that for the keys and the database URL. They are still written into `.env.production` inside the deployment artifact, which anyone who can download that artifact can read. That is how Amplify's Next.js SSR runtime receives them.

| Name | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Same Postgres Vercel uses, or a new one. Must be reachable from the public internet. Use a direct (non-pooled) URL if you run migrations with this same string. |
| `NEXTAUTH_URL` | Yes | Public origin, `https://`, no trailing slash. See below for the first deploy. |
| `NEXTAUTH_SECRET` | Yes | `openssl rand -base64 32`. Use the same value as Vercel if both deployments share one database. |
| `GOOGLE_CLIENT_ID` | For Google sign-in and Gmail | |
| `GOOGLE_CLIENT_SECRET` | For Google sign-in and Gmail | |
| `GOOGLE_MAPS_API_KEY` | For search | Geocoding and Places. Server-side. |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | For the map | Inlined into the browser bundle at build time. |
| `STRIPE_SECRET_KEY` | For payments | |
| `STRIPE_WEBHOOK_SECRET` | For the webhook | The signing secret of the **Amplify** endpoint, not the Vercel one. |
| `STRIPE_PRICE_STARTER` | For checkout | `price_...` |
| `STRIPE_PRICE_PRO` | For checkout | `price_...` |
| `STRIPE_PRICE_UNLIMITED` | For checkout | `price_...` |
| `STRIPE_PUBLISHABLE_KEY` | No | Not read by the current source. Copied if you set it. |
| `RESEND_API_KEY` | No | Sending mail fails closed without it. |
| `EMAIL_FROM` | No | Defaults to the Resend onboarding sender. |
| `HUNTER_API_KEY` | No | Contact discovery skips Hunter without it. |
| `ANTHROPIC_API_KEY` | No | Email generation uses a template without it. |
| `SENTRY_DSN` | No | Not read by the current source. Copied if you set it. |

Do not add `DOCKER_BUILD`.

You will not know the default Amplify hostname until the app exists. It looks like `https://master.d1234abcd.amplifyapp.com` (branch name, then the app id). It is shown on the app overview as soon as the app is created, including before the first build succeeds.

1. Create the app and copy that hostname.
2. Set `NEXTAUTH_URL` to `https://` plus that hostname, with no path and no trailing slash.
3. Start the build.

If the first build already ran with a wrong `NEXTAUTH_URL`, edit the variable and choose **Redeploy this version** is not enough: the value is copied during the build. Use **Redeploy** / **Run build** so `amplify.yml` runs again.

## 3. Node.js version

Next.js 16 needs Node.js 20.9 or newer. This repo pins **22** in `.nvmrc`, and `amplify.yml` runs `nvm use 22`, installing 22 if the build image does not have it.

On the build settings step, or later under **Hosting** → **Build settings** → **Build image settings**, set the Node.js version to **22** if the console offers that control. The build image should be the current Amazon Linux image (Amazon Linux 2023).

The build log should show `v22` from `node --version`. If `nvm` itself is missing, set Node 22 in the console and remove the `nvm` line from `amplify.yml`.

## 4. Watch the first deploy

1. Open the build that Amplify starts.
2. Confirm the log contains `Wrote N entries to .env.production` and a Node `v22` line. The log must not print the values.
3. When the build is green, open the app URL from the overview page.
4. `https://<host>/` should be the marketing page. `https://<host>/api/health` should return `{"status":"ok"}`.

Health does not check the database. If the page loads and sign-in fails, the usual cause is `NEXTAUTH_URL` or the Google redirect URIs.

## 5. Migrations

Run these from a machine that can reach the database (your laptop is enough when the database is the one Vercel already uses). They are not part of `amplify.yml`. A migration against a database that was created with `prisma db push` would try to create tables that already exist and fail the build, every time, if it were wired into the build.

Use the same `DATABASE_URL` you put in Amplify. Prefer a direct Postgres URL. A transaction-mode pooler cannot take Prisma's migration lock.

### Empty database

```bash
export DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/sponsormatch?schema=public"
npm ci
npx prisma migrate deploy
```

### Database that already exists from `prisma db push`

Tables are already there and there is no `_prisma_migrations` history. Mark the initial migration as applied once. This writes a history row and does not change tables:

```bash
export DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/sponsormatch?schema=public"
npx prisma migrate resolve --applied 20251214120000_init
```

Do this before the first `migrate deploy`. Later schema changes get new migration folders; `migrate deploy` applies only those.

Check which case you are in:

```sql
SELECT to_regclass('public."User"') AS user_table,
       to_regclass('public._prisma_migrations') AS migration_history;
```

A `User` table and a null migration history means baseline. Both null means `migrate deploy`. Both present means the database is already on Prisma Migrate.

After you have baselined, you can add `npx prisma migrate deploy` to the `build` commands in `amplify.yml` **before** `npm run build` if you want every Amplify build to apply pending migrations. Keep it out until the baseline is done.

## 6. Google OAuth and the Stripe webhook

The site can load before these match. Google sign-in, Gmail connect, and Stripe upgrades will not work until they do. Keep the existing Vercel URLs in Google and Stripe if that deployment stays up.

### Google Cloud console (the OAuth client in `GOOGLE_CLIENT_ID`)

Authorised JavaScript origins:

- `https://<amplify-host>`

Authorised redirect URIs (the console labels these "Authorized"):

- `https://<amplify-host>/api/auth/callback/google`
- `https://<amplify-host>/api/gmail/callback`

Both redirects are required. NextAuth uses the first. Gmail send uses the second. The prefix is `NEXTAUTH_URL`, so that variable and these URIs must be the same origin.

### Stripe

Add an endpoint:

`https://<amplify-host>/api/stripe/webhook`

Send the events the handler implements:

- `checkout.session.completed`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.payment_succeeded`
- `invoice.payment_failed`

Put that endpoint's signing secret in `STRIPE_WEBHOOK_SECRET` and **run a new build**. It is a different secret from the Vercel endpoint.

If Amplify and Vercel share one database, leave a single webhook endpoint enabled. A payment id has to be unique, so a second delivery returns an error and Stripe retries it. Point the endpoint at whichever deployment should own billing.

Checkout success and cancel URLs, and the billing portal return URL, are built from `NEXTAUTH_URL`.

## 7. Custom domain

1. In the Amplify app, open **Hosting** → **Custom domains**.
2. Choose **Add domain** and enter the domain.
3. Amplify asks DNS to prove you own it and to route the name. Add the records it shows (usually a CNAME for a subdomain such as `www`, and the certificate validation CNAMEs). An apex domain uses the ALIAS / ANAME / A records Amplify displays. Amplify requests the certificate for you.
4. Wait until the domain status is available and the certificate is active.
5. Change `NEXTAUTH_URL` to `https://your-domain` with no trailing slash.
6. Run a new build so `.env.production` picks up the new origin.
7. Add that origin in Google and Stripe, the same paths as in section 6. You can remove the `amplifyapp.com` redirects after you have stopped using that hostname.

## Build settings reference

If you ever recreate the app without the file, the spec in the repo is:

```yaml
version: 1
frontend:
  phases:
    preBuild:
      commands:
        - nvm use 22 || nvm install 22
        - node --version
        - npm ci
    build:
      commands:
        - sh scripts/write-amplify-env.sh
        - npx prisma generate
        - npm run build
  artifacts:
    baseDirectory: .next
    files:
      - '**/*'
  cache:
    paths:
      - node_modules/**/*
      - .next/cache/**/*
```

`baseDirectory` must stay `.next`. Amplify's own Next.js SSR docs require that when `amplify.yml` is present.

## Rough cost

Amplify Hosting bills build minutes (about USD 0.01 per minute) and data served, rather than an always-on instance. A SponsorMatch build is a few minutes, so each deploy is cents. Confirm the current request and data rates on the [Amplify Hosting pricing page](https://aws.amazon.com/amplify/pricing/) before you rely on a figure. The database is not included. Reusing the current Postgres adds no new database charge. App Runner's always-on memory charge does not apply to this path.

## Troubleshooting

**Build fails on `Missing required Amplify environment variable`.** Add `DATABASE_URL`, `NEXTAUTH_URL`, and `NEXTAUTH_SECRET` for this branch and run the build again. `npm ci` also runs `prisma generate`, which reads `DATABASE_URL` from the build environment, so the variable has to exist before install, not only in a file.

**`PrismaClientInitializationError` / could not locate a query engine for rhel.** The deployed app was built without `rhel-openssl-3.0.x` in `binaryTargets`, or `prisma generate` did not run on the Amplify builder. The schema in this repo lists that target. Rebuild from current `master`.

**Pages load, Google returns `redirect_uri_mismatch`.** `NEXTAUTH_URL` was baked in at build time. It must exactly match the origin in the Google client, including `https`. Change the variable and run a new build. Editing the variable alone does not change the running server.

**Stripe signature verification failed.** `STRIPE_WEBHOOK_SECRET` is the signing secret for `https://<this-host>/api/stripe/webhook`, and a new build has run since you set it.

**The deploy used standalone output and will not start.** `DOCKER_BUILD` is set in the Amplify environment. Remove it and rebuild.
