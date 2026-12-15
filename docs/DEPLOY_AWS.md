# Deploy SponsorMatch on AWS

The app can run as a Docker container on [AWS App Runner](https://aws.amazon.com/apprunner/) or ECS Fargate. For Next.js SSR from the GitHub repository, without a container, see [DEPLOY_AMPLIFY.md](DEPLOY_AMPLIFY.md). The Vercel project is unchanged: `vercel.json` still builds with `npm run vercel-build` (`prisma generate && next build`), and a normal build does not emit the standalone bundle.

App Runner's `apprunner.yaml` is for a service that builds from a Git repository. This deploy uses an image in ECR instead, so the repo does not contain an `apprunner.yaml`. A file at the repo root would steer a source-based service away from the image.

Postgres stays outside the container. Set `DATABASE_URL` to the database you already use, or to Amazon RDS.

## What is in the image

- Next.js standalone server (`node server.js`), listening on `0.0.0.0` and `$PORT` (default 3000).
- Non-root user `nextjs` (uid 1001).
- `GET /api/health` returns `{"status":"ok"}` and does not query the database. App Runner and the Docker `HEALTHCHECK` use it.
- Prisma schema and migrations. The container does **not** migrate on start unless you ask it to.

```bash
docker run --rm -e DATABASE_URL="postgresql://..." sponsormatch migrate
docker run --rm -e RUN_MIGRATIONS=true -e DATABASE_URL="postgresql://..." -p 3000:3000 sponsormatch
```

`RUN_MIGRATIONS=true` applies pending migrations and then starts the server. Prefer the one-off `migrate` command. Prisma locks the migrations table, so two copies at once will not corrupt the schema, but a failed migration crash-loops the service if it runs on every start.

Do not set the App Runner start command to `npm start`. That script runs `next start`, which is the Vercel/dev server and is not what the image contains.

## Vercel behaviour that stays

An audit of the repo found no Vercel cron, no `@vercel/*` packages, no Edge Config, and no `VERCEL_URL`. Route handlers use the Node.js runtime. `next/image` is not used, so the image optimiser and `sharp` are not required.

`next/font` downloads Geist while `next build` runs, then serves the files from the build. The Docker build needs outbound HTTPS for that, and for `npm ci`. Nothing calls Google Fonts at runtime.

`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is compiled into the browser bundle. Pass it as a Docker build-arg (below). Setting it only in Secrets Manager does not change an image that was already built.

Sign-in redirects use `NEXTAUTH_URL` when it is set, so App Runner's internal address is not sent to the browser. Vercel already sets `NEXTAUTH_URL`, so that path is the same there.

## Before you start

- AWS CLI credentials that can deploy CloudFormation, push to ECR, and write the secret.
- Docker, if you build on your machine. App Runner runs **linux/amd64**. On an Apple Silicon Mac, build with `--platform linux/amd64`.
- The database reachable from the public internet over TLS (the same way Vercel reaches it), or a later VPC connector (see Private database).
- A domain you can add DNS records for, when you leave the default `*.awsapprunner.com` hostname.

Pick the region where the database lives. The commands below use `ap-southeast-2` (Sydney). Replace it if your database is elsewhere.

```bash
export AWS_REGION=ap-southeast-2
export STACK_NAME=sponsormatch
```

## 1. Create the repository, role, and secret

From the repo root:

```bash
aws cloudformation deploy \
  --region "$AWS_REGION" \
  --template-file infra/cloudformation.yml \
  --stack-name "$STACK_NAME" \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides CreateService=false
```

`CreateService` stays `false` until an image exists. Creating the App Runner service against a missing image fails the stack.

```bash
aws cloudformation describe-stacks \
  --region "$AWS_REGION" \
  --stack-name "$STACK_NAME" \
  --query "Stacks[0].Outputs"
```

Note `RepositoryUri` and `SecretArn`.

The secret is created with a random placeholder, not the application JSON. CloudFormation will not overwrite the value on later stack updates. Replace it before you create the service:

```bash
cp infra/secrets.example.json /tmp/sponsormatch-secrets.json
# Edit /tmp/sponsormatch-secrets.json. Do not commit it.

aws secretsmanager put-secret-value \
  --region "$AWS_REGION" \
  --secret-id "<SecretArn>" \
  --secret-string file:///tmp/sponsormatch-secrets.json

rm /tmp/sponsormatch-secrets.json
```

`NEXTAUTH_URL` in that file must be the public origin you will actually use, with `https://` and no trailing slash. You can start with the App Runner hostname and change it when the custom domain is ready. Generate `NEXTAUTH_SECRET` with:

```bash
openssl rand -base64 32
```

If this deployment shares the current production database, use the **same** `NEXTAUTH_SECRET` the Vercel project uses.

Changing the secret does not reload a running service. After any secret edit, start a new deployment (step 6).

## 2. Environment variables

| Variable | When it is read | Required |
| --- | --- | --- |
| `DATABASE_URL` | Runtime | Yes, for anything that touches the database |
| `NEXTAUTH_URL` | Runtime | Yes in production. Public origin, no trailing slash |
| `NEXTAUTH_SECRET` | Runtime | Yes |
| `GOOGLE_CLIENT_ID` | Runtime | Required for Google sign-in and Gmail send |
| `GOOGLE_CLIENT_SECRET` | Runtime | Required for Google sign-in and Gmail send |
| `GOOGLE_MAPS_API_KEY` | Runtime | Required for search (Geocoding and Places) |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | **Image build** | Required for the map on the search page |
| `STRIPE_SECRET_KEY` | Runtime | Required to take payment |
| `STRIPE_WEBHOOK_SECRET` | Runtime | Required for the webhook to verify Stripe |
| `STRIPE_PRICE_STARTER` | Runtime | Stripe Price id (`price_...`) |
| `STRIPE_PRICE_PRO` | Runtime | Stripe Price id |
| `STRIPE_PRICE_UNLIMITED` | Runtime | Stripe Price id |
| `RESEND_API_KEY` | Runtime | Optional. Sending mail fails closed without it |
| `EMAIL_FROM` | Runtime | Optional. Defaults to the Resend onboarding sender |
| `HUNTER_API_KEY` | Runtime | Optional. Contact discovery skips Hunter without it |
| `ANTHROPIC_API_KEY` | Runtime | Optional. Email generation uses a template without it |

`STRIPE_PUBLISHABLE_KEY` and `SENTRY_DSN` are not read anywhere in the current source. Leave them out.

`NODE_ENV=production` is set by the template. Do not put `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` in the secret and expect the map to appear: rebuild the image with the build-arg.

`.env.example` is the same list for local development.

## 3. Build and push the image

```bash
aws ecr get-login-password --region "$AWS_REGION" \
  | docker login --username AWS --password-stdin \
    "<account-id>.dkr.ecr.${AWS_REGION}.amazonaws.com"

docker build \
  --platform linux/amd64 \
  --build-arg NEXT_PUBLIC_GOOGLE_MAPS_API_KEY="your-browser-maps-key" \
  -t "<RepositoryUri>:latest" \
  .

docker push "<RepositoryUri>:latest"
```

Omit the build-arg if you do not need the map yet. The search page then shows the existing "API key not configured" message.

A manual GitHub Actions workflow can do this push. See [Publish from GitHub Actions](#publish-from-github-actions). It does not run on push.

## 4. Migrations

The initial migration is `prisma/migrations/20251214120000_init`. It creates the current schema.

### Empty database (new RDS, or a database with no SponsorMatch tables)

```bash
docker run --rm \
  -e DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/sponsormatch?schema=public" \
  "<RepositoryUri>:latest" \
  migrate
```

Or locally, without Docker: `npm run db:migrate` (`prisma migrate deploy`).

Use a **direct** Postgres URL for migrations. A transaction-mode pooler (PgBouncer, some Neon/RDS Proxy pool URLs) cannot take the migration lock. The running app can keep using the pooled URL.

### Database that already exists from `prisma db push`

The tables are already there, and there is no `_prisma_migrations` history. `migrate` would try to create them again and fail.

Mark the initial migration as already applied. This writes a history row and does not change tables:

```bash
docker run --rm \
  -e DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/sponsormatch?schema=public" \
  "<RepositoryUri>:latest" \
  prisma migrate resolve --applied 20251214120000_init
```

Do this once, before the first `migrate`. Later schema changes get new migration folders and `migrate` applies only those.

Check which case you are in:

```sql
SELECT to_regclass('public."User"') AS user_table,
       to_regclass('public._prisma_migrations') AS migration_history;
```

A `User` table and a null migration history means baseline. Both null means `migrate`. Both present means the database is already on Prisma Migrate.

## 5. Create the App Runner service

```bash
aws cloudformation deploy \
  --region "$AWS_REGION" \
  --template-file infra/cloudformation.yml \
  --stack-name "$STACK_NAME" \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides CreateService=true ImageTag=latest
```

The template:

- Pulls `latest` from the ECR repository (change `ImageTag` to pin a tag).
- Listens on port 3000 and checks `GET /api/health` every 10 seconds.
- Injects each JSON key in the secret as an environment variable. The instance role can read that secret only.
- Keeps one instance warm and caps the service at two instances (`MaxInstances`).
- Does not auto-deploy on image push. A new image is picked up when you start a deployment or change `ImageTag`.

CPU and memory must be a pair App Runner supports. The default is 1 vCPU and 2 GB. Other valid pairs are 0.25 vCPU with 0.5 or 1 GB, 0.5 vCPU with 1 GB, 1 vCPU with 2–4 GB, 2 vCPU with 4 or 6 GB, and 4 vCPU with 8–12 GB.

When the stack finishes, `ServiceUrl` is the hostname. Open:

- `https://<ServiceUrl>/`
- `https://<ServiceUrl>/api/health`

The health check stays green even if `DATABASE_URL` is wrong. If the home page loads and sign-in fails, read the App Runner application logs and confirm the secret keys.

Pause the service in the App Runner console when you do not need it. A paused service is not billed for the instance.

## 6. Ship a new image

```bash
docker build --platform linux/amd64 -t "<RepositoryUri>:latest" .
docker push "<RepositoryUri>:latest"

aws apprunner start-deployment \
  --region "$AWS_REGION" \
  --service-arn "<ServiceArn>"
```

Run `migrate` **before** `start-deployment` when the image contains a new migration. App Runner will not run the migrate command for you.

To roll back, push the previous tag (the GitHub workflow also pushes `sha-<12-char-commit>`) and set `ImageTag` to that tag, or retag it as `latest` and start another deployment.

## Custom domain

1. In the App Runner service, open **Custom domains** and link the domain. App Runner requests an ACM certificate.
2. At your DNS host, add the certificate validation CNAMEs App Runner shows.
3. Add the routing records it shows after the certificate is valid. A subdomain is a CNAME to the App Runner DNS target. An apex domain needs an ALIAS or ANAME if your DNS host supports it; otherwise use a subdomain such as `www`.
4. Wait until the custom domain status is active.
5. Set `NEXTAUTH_URL` in the secret to `https://your-domain` with no trailing slash.
6. Update Google and Stripe (next section) to that origin.
7. Start a new App Runner deployment so the process picks up the secret.

## Google OAuth and the Stripe webhook

Until these match the new origin, Google sign-in, Gmail connect, and Stripe upgrades fail, even if the site itself loads. Keep the existing Vercel URLs in Google and Stripe if the Vercel deployment stays up.

### Google Cloud console (the OAuth client used by `GOOGLE_CLIENT_ID`)

Authorised JavaScript origins:

- `https://<your-domain>`

Authorised redirect URIs:

- `https://<your-domain>/api/auth/callback/google`
- `https://<your-domain>/api/gmail/callback`

The console labels these "Authorized". The Gmail callback is a separate redirect from NextAuth's Google sign-in callback. Both must be listed. `NEXTAUTH_URL` is the prefix for both.

### Stripe

Add an endpoint:

`https://<your-domain>/api/stripe/webhook`

Send these events, which are the ones the handler implements:

- `checkout.session.completed`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.payment_succeeded`
- `invoice.payment_failed`

Put that endpoint's signing secret in `STRIPE_WEBHOOK_SECRET`. It is different from the Vercel endpoint's secret.

If both deployments share one database, leave a single webhook endpoint enabled. Checkout records a payment id that must be unique, so a second delivery returns an error and Stripe retries it. Point the endpoint at whichever deployment should own billing.

Success and cancel URLs for Checkout and the billing portal are built from `NEXTAUTH_URL`.

## Publish from GitHub Actions

`.github/workflows/publish-ecr.yml` runs only when you start it by hand (**Actions → Publish image to ECR → Run workflow**). A push does not build or deploy.

Repository secrets:

| Secret | Purpose |
| --- | --- |
| `AWS_ACCESS_KEY_ID` | IAM user that can push to ECR |
| `AWS_SECRET_ACCESS_KEY` | That user's secret |
| `AWS_REGION` | Region of the repository, for example `ap-southeast-2` |
| `AWS_ACCOUNT_ID` | 12-digit account id |
| `ECR_REPOSITORY` | Optional. Defaults to `sponsormatch` |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Optional build-arg |
| `DATABASE_URL` | Only if you tick **Run migrations**. The database must accept connections from GitHub-hosted runners |
| `APP_RUNNER_SERVICE_ARN` | Only if you tick **Start App Runner deployment** |

The workflow builds `linux/amd64`, pushes the tag you enter (default `latest`) and `sha-<commit>`, and stops there unless you tick the other options.

A least-privilege policy for that user:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "ecr:GetAuthorizationToken",
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:BatchCheckLayerAvailability",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
        "ecr:PutImage",
        "ecr:BatchGetImage",
        "ecr:DescribeRepositories"
      ],
      "Resource": "arn:aws:ecr:REGION:ACCOUNT:repository/sponsormatch"
    },
    {
      "Effect": "Allow",
      "Action": "apprunner:StartDeployment",
      "Resource": "arn:aws:apprunner:REGION:ACCOUNT:service/sponsormatch/*"
    }
  ]
}
```

Prefer an IAM role with GitHub OIDC later, and stop using a long-lived access key. The workflow is wired to access keys so it runs from repository secrets without extra account setup.

## ECS Fargate

The same image runs on Fargate. This repo does not ship a Fargate cluster template.

- Task command: leave it empty so the image runs `node server.js`. For a one-off migration task, set the command to `migrate`.
- Port mapping: container port 3000, or set `PORT` to the port you map.
- Health check: `GET /api/health`, or the Docker `HEALTHCHECK` already in the image.
- `HOSTNAME` can stay unset. The entrypoint forces `0.0.0.0`.
- Secrets: the same JSON secret. In a task definition, a secret value can be `arn:aws:secretsmanager:...:secret:name:DATABASE_URL::`.
- The image is linux/amd64. Use the X86_64 Fargate runtime, not ARM64, unless you rebuild for that architecture and add the `linux-arm64-openssl-3.0.x` Prisma binary target.

## Private database

The template uses App Runner's default public egress. That reaches a database which is already reachable from Vercel.

App Runner's public egress addresses are not a fixed allow-list. A security group that only allows your office IP will block the service. If the database must stay off the internet:

1. Put RDS in private subnets.
2. Add an App Runner VPC connector to those subnets and set the service egress to the connector.
3. Give those subnets a NAT gateway. The app still calls Google, Stripe, Resend, Hunter, and Anthropic, and a VPC connector with no NAT cannot reach them.

The NAT gateway is the expensive part (see below). It is not in the template, so a first deploy cannot create one by accident.

## Run the image locally

```bash
docker build -t sponsormatch .

docker run -d --name sponsormatch-pg \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=sponsormatch \
  -p 5432:5432 \
  postgres:16-alpine

docker run --rm \
  -e DATABASE_URL="postgresql://postgres:postgres@host.docker.internal:5432/sponsormatch?schema=public" \
  sponsormatch migrate

docker run --rm -p 3000:3000 \
  -e DATABASE_URL="postgresql://postgres:postgres@host.docker.internal:5432/sponsormatch?schema=public" \
  -e NEXTAUTH_URL="http://localhost:3000" \
  -e NEXTAUTH_SECRET="local-dev-secret" \
  sponsormatch
```

On Linux, `--add-host=host.docker.internal:host-gateway` is required for `host.docker.internal`, or put both containers on one user-defined network and use the Postgres container name as the host.

`http://localhost:3000/` should render the marketing page. `http://localhost:3000/api/health` should return `{"status":"ok"}`.

## Rough monthly cost

Figures below are on-demand USD from the AWS App Runner price list published 11 September 2026, for Asia Pacific (Sydney). They are a planning sketch. Confirm them on the [App Runner pricing page](https://aws.amazon.com/apprunner/pricing/) before you commit; US East is cheaper (USD 0.007 per GB-hour and USD 0.064 per vCPU-hour).

App Runner bills provisioned memory for the whole time the service is running, including idle, and adds vCPU only while the instance is handling requests. There is a one-minute minimum vCPU charge each time a warm instance starts work. The default size is 1 vCPU and 2 GB, with a floor of one instance.

| Situation | About |
| --- | --- |
| Idle all month (2 GB provisioned, Sydney) | USD 12 |
| Light (that, plus about 2 hours of vCPU a day) | USD 17 |
| Busy all month (1 vCPU active the whole time) | USD 70 |
| Same idle instance in US East (N. Virginia) | USD 10 |
| ECR storage for this image | under USD 1 |
| Secrets Manager, one secret | USD 0.40 |
| Current database, reused | USD 0 extra |
| New small RDS Postgres (`db.t4g.micro`, single-AZ) | on the order of USD 15–25 in Sydney before storage and backups |
| NAT gateway, only if you add a private VPC connector | about USD 33 plus data processing |

Outbound data to Google and Stripe is extra and is usually small for this app. Automatic deployments are off, so there is no per-service deployment pipeline fee. Pausing the App Runner service stops the compute line.

Deleting the CloudFormation stack deletes the ECR repository (including images), the secret, and the service. Copy the secret out first if you still need it.

## Troubleshooting

**App Runner health check fails.** The process must listen on the port in the service configuration (3000) and answer `/api/health`. Logs that say the server is listening on a container hostname mean an older image is running; the entrypoint in this repo forces `0.0.0.0`.

**`PrismaClientInitializationError` / could not locate the query engine.** The image was not built from this Dockerfile, or it was built for a different libc. Rebuild with the repo Dockerfile on `node:22-bookworm-slim`. The schema asks for `debian-openssl-3.0.x`.

**Google redirect_uri_mismatch.** The redirect URI sent to Google is `${NEXTAUTH_URL}/api/auth/callback/google` or `${NEXTAUTH_URL}/api/gmail/callback`. The Google client must list that exact string, and `NEXTAUTH_URL` must be the origin the browser is on.

**Stripe signature verification failed.** `STRIPE_WEBHOOK_SECRET` must be the signing secret of the endpoint whose URL is the AWS domain, not the Vercel endpoint.
