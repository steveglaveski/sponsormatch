This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Refreshing clubs and sponsors

`scripts/refresh-data.ts` brings `Club`, `Sponsor`, and `ClubSponsor` up to date. It reuses the app's Places search, `scrapeClubSponsors`, and the Hunter domain-search call used by contact discovery. It does not delete rows, and it does not read or write `User`, `Account`, `Payment`, `Search`, `SearchResult`, or `EmailOutreach`.

There is no schema change. Google reports `OPERATIONAL`, `CLOSED_TEMPORARILY`, and `CLOSED_PERMANENTLY`, but `Club` has no status column, so closures are listed in the report. Existing closed clubs are updated and kept. A permanently closed place that is not already stored is not inserted. A follow-up migration can add optional `Club.businessStatus TEXT` if the app should hide those clubs.

The script talks to Neon with `@neondatabase/serverless` over WebSockets (port 443). It does not open Postgres on port 5432. Run it from a machine that has the real env vars.

### Env vars

| Variable | Required |
| --- | --- |
| `DATABASE_URL` | Always. The Neon `postgresql://` connection string. |
| `GOOGLE_MAPS_API_KEY` | Every run except `--apply --from-report`. Use the server key. `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is often restricted to browser referrers and will be rejected. |
| `HUNTER_API_KEY` | Only for `--apply --enrich-contacts`. |

Load them from `.env` in the repo root, or export them in the shell. A dry-run still calls Google and scrapes club websites. It writes `reports/` only. Hunter is not called unless `--apply` and `--enrich-contacts` are both set.

### Google Cloud APIs

Enable **Places API** (the legacy Places API) on the same Cloud project as `GOOGLE_MAPS_API_KEY`:

- Places API Nearby Search
- Places API Place Details
- Places API Text Search

Geocoding is not used. Billing must be on. As of October 2026, Places API (Legacy) cannot be enabled on a brand-new Cloud project. A project that already has it (the one production search uses) keeps working. Places API (New) is a different endpoint and is not what this script calls.

Legacy Nearby Search and Text Search cannot take a field mask, so each call also bills Contact Data and Atmosphere Data. Place Details requests website and phone, and does not request ratings, reviews, or photos.

Prices below are the global first paid tier from the [Maps Platform price list](https://developers.google.com/maps/billing-and-pricing/pricing) as published on 10 December 2026, per 1,000 events: Nearby Search $32, Text Search $32, Place Details $17, Contact Data $3, Atmosphere Data $5. Monthly free caps, shared with the live app: 5,000 Nearby, 5,000 Text, 5,000 Details, 1,000 Contact, 1,000 Atmosphere.

### Commands

Unit tests do not need a database or API keys:

```bash
npm run test:refresh
```

Dry-run one batch. This calls Google, writes `reports/refresh-*.json` and `.csv`, and does not write to Neon. The checkpoint in `reports/refresh-checkpoint.json` remembers Places and scrape responses. A later run with the same filters reuses that cache and does not call Google again for those clubs. Pass `--fresh` when you want a new pull, including after a run that cached the wrong places or sponsor names. Copy the JSON report aside before `--fresh` if you still want it. The matching `--apply` also reuses the checkpoint, so it does not call Google again.

```bash
npx tsx scripts/refresh-data.ts --limit 25 --state VIC --sport Cricket
```

Apply that same batch:

```bash
npx tsx scripts/refresh-data.ts --apply --limit 25 --state VIC --sport Cricket
```

Or apply a file you have already read, with no new Google calls:

```bash
npx tsx scripts/refresh-data.ts --apply --from-report reports/refresh-YYYYMMDDTHHMMSSZ.json
```

Club records only, then sponsors later:

```bash
npx tsx scripts/refresh-data.ts --skip-sponsors --state NSW
npx tsx scripts/refresh-data.ts --apply --skip-sponsors --state NSW
```

Full national dry-run, then apply. Both are resumable. Repeat the same command after an interrupt. `--fresh` ignores the checkpoint and fetches again:

```bash
npx tsx scripts/refresh-data.ts --fresh --limit 25 --state VIC --sport Cricket
```

```bash
npx tsx scripts/refresh-data.ts
npx tsx scripts/refresh-data.ts --apply
```

Hunter, at most 25 HTTP calls, and only for sponsors of this batch that have no email. A domain search is one call. If it finds no usable email, a company-name search is a second call, and the cap still stops the run. A dry-run with the flag only lists the queue.

```bash
npx tsx scripts/refresh-data.ts --limit 25 --state VIC --enrich-contacts --hunter-cap 25
npx tsx scripts/refresh-data.ts --apply --limit 25 --state VIC --enrich-contacts --hunter-cap 25
```

`--state` accepts `VIC` or `Victoria`. `--sport` accepts the values in `SPORT_TYPES`. `AFL` and `soccer` both mean `Football`, which is how the app stores both codes. `--pages` is 1 to 3 (default 1). `--radius-km` defaults to 30, max 50. `--google-qps` defaults to 5.

### What a full run does

Existing clubs are refreshed oldest-first. A `googlePlaceId` is sent to Place Details. A club without one gets a Text Search, and the place id is stored only when the name matches. New clubs come from Nearby Search around 48 centres (every state and territory) and 12 keywords (AFL, soccer, rugby league, rugby union, cricket, netball, tennis, basketball, hockey, swimming, surf life saving, golf): 576 Nearby calls at one page. Duplicates collapse by `googlePlaceId`, then by normalised name plus suburb, and a different state stays a different club.

Sponsor pages are scraped with the existing scraper (at most five pages, one request per second per domain, three clubs at a time). New sponsors and `ClubSponsor` rows use season year **2026**, the 2026/2027 season. The column is a single integer, the same convention as `/api/sponsors/[clubId]`. Links for that club that were current and were not seen are set to `isCurrentSeason = false`. They are not deleted. A failed or empty scrape does not clear current links. Sponsor websites are updated when the new URL is on the same domain or the old one was empty. Industry is filled only when the row has none, from the company name or, when Hunter is enabled, from Hunter's industry field.

### Cost and runtime

Illustrated full run, one Nearby page, all 2,844 existing clubs refreshed, no text-search calls, and no new clubs:

| | USD if this month's free caps are unused | USD if the caps are already used |
| --- | ---: | ---: |
| 576 Nearby + 2,844 Place Details | 7.26 | 79.92 |

The same sweep plus 1,500 new clubs (4,344 Place Details) is about **USD 11.76** with caps still free, or **USD 109.92** with no free events left. Add about **USD 0.04** per club that has no `googlePlaceId` (one Text Search) before the free cap, and **USD 0.02** for the Place Details that follows a confident match. `--pages 2` roughly doubles the Nearby, Contact, and Atmosphere events. The JSON report prints the calls this run actually made and both dollar figures.

Hunter is 1 credit per HTTP call on your Hunter plan. The default cap is 25. A dry-run spends none. Turning the cap up to the 790 sponsors currently stored would be up to 790 domain searches, or about twice that if many also need a company search.

Places calls at 5 per second are about 20–40 minutes for a full club refresh. Sponsor scraping is the long part: typically 1–2 hours, and longer when club sites hit the 30 second page timeout. `--limit` and `--state` are the way to do it in batches. `--skip-sponsors` finishes the club update without that wait.

### Risks

- The live app shares the Google monthly free caps. A busy month is billed at the "caps already used" column.
- Dry-run traffic hits Google and club websites. Only `--apply` writes Neon.
- Re-running `--apply` for the same checkpoint is safe: writes are upserts. It does not insert a second club for a place id already stored.
- Ambiguous sponsor names are reported and not merged, so a current link is not cleared on that club.
- Closed clubs remain visible in the product until `businessStatus` exists.
- The checkpoint caches API responses until you pass `--fresh`. A second dry run is not a new Google pull.
- Clubs with a null `state` are matched from the address (`Richmond VIC 3121` or a state name) and from Australian postcode ranges. Addresses outside Australia are reported as `non_au` and left in the database.
- Places that are hotels, restaurants, stadiums, academies, or governing bodies are listed under `excluded` and are not inserted. Team names such as Giants or Lions are kept, and "Sports Club @ Winter Reserve" is still a club.
- Governing bodies and programs scraped as partners (Cricket Australia, Cricket Victoria, Good Sports, AFL, NRL) are listed under `excludedSponsors` and are not inserted. Alt-text names are rejected.
- Existing rows that look like grounds, such as "PA Reserve Cricket Oval", are reported as `suspect_non_club` and are not deleted.

## Deploy

Vercel stays supported. `vercel.json` sets the build command to `npm run vercel-build` (`prisma generate && next build`).

AWS App Runner and ECS use the Docker image. See [docs/DEPLOY_AWS.md](docs/DEPLOY_AWS.md).

AWS Amplify Hosting (Next.js SSR from GitHub) uses [docs/DEPLOY_AMPLIFY.md](docs/DEPLOY_AMPLIFY.md).
