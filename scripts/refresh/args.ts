import { SPORT_TYPES, type AustralianState } from "../../src/lib/constants";
import { normaliseState } from "./normalise";
import { DEFAULT_SEASON_YEAR } from "./types";

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export interface RefreshArgs {
  help: boolean;
  apply: boolean;
  fromReport: string | null;
  limit: number | null;
  discoveryLimit: number | null;
  states: AustralianState[] | null;
  sports: string[] | null;
  enrichContacts: boolean;
  hunterCap: number;
  checkpointPath: string;
  reportDir: string;
  fresh: boolean;
  googleQps: number;
  seasonYear: number;
  skipDiscovery: boolean;
  skipSponsors: boolean;
  skipExisting: boolean;
  pages: number;
  radiusKm: number;
  scrapeConcurrency: number;
  batchSize: number;
}

const SPORT_ALIASES: Record<string, string> = {
  afl: "Football",
  soccer: "Football",
  footy: "Football",
  "aussie rules": "Football",
  league: "Rugby League",
  union: "Rugby Union",
  slsc: "Surf",
  "surf life saving": "Surf",
  "surf lifesaving": "Surf",
};

export const HELP = `Refresh clubs and sponsors. Dry-run is the default: it calls Google and scrapes club sites, writes a JSON/CSV report, and does not write to the database.

Usage:
  npx tsx scripts/refresh-data.ts [options]
  npm run refresh:data -- [options]

Options:
  --dry-run                 Report only. This is the default.
  --apply                   Upsert the planned Club, Sponsor, and ClubSponsor rows.
  --from-report <file>      Apply a report already reviewed. Implies no new Google calls. Requires --apply.
  --limit <n>               Max existing clubs to refresh, and the default cap on new clubs.
  --discovery-limit <n>     Max new clubs to add. Defaults to --limit when that is set.
  --state <VIC,NSW>         Australian state filter. Repeat the flag or pass a comma list.
  --sport <Cricket>         Sport filter (Football, Cricket, Surf, ...). AFL and soccer both map to Football.
  --season-year <year>      ClubSponsor.seasonYear for the current season. Default 2026 (the 2026/2027 season).
  --pages <1-3>             Nearby Search pages per centre and keyword. Default 1.
  --radius-km <n>           Nearby Search radius, max 50. Default 30.
  --google-qps <n>          Google requests per second. Default 5.
  --scrape-concurrency <n>  Club sites scraped at once. Default 3. Each domain is still limited to 1 request/second.
  --batch-size <n>          Database statements per transaction. Default 40.
  --enrich-contacts         Queue Hunter lookups for sponsors of this batch that have no email.
                            Dry-run only lists them. --apply performs the calls.
  --hunter-cap <n>          Max Hunter HTTP calls. Default 25. Each lookup is one credit.
  --checkpoint <file>       Resume file. Default reports/refresh-checkpoint.json.
  --report-dir <dir>        Default reports.
  --fresh                   Ignore the checkpoint and start a new sweep.
  --skip-existing           Do not re-check clubs already in the database.
  --skip-discovery          Do not search for new clubs.
  --skip-sponsors           Do not scrape sponsor pages.
  --help                    Show this help.

The checkpoint remembers Google and scrape responses until --fresh. A dry-run does not mark clubs done, so the following --apply with the same filters writes that batch without calling Google again. The next run then takes the next --limit clubs.
`;

export function parseArgs(argv: string[]): RefreshArgs {
  const args: RefreshArgs = {
    help: false,
    apply: false,
    fromReport: null,
    limit: null,
    discoveryLimit: null,
    states: null,
    sports: null,
    enrichContacts: false,
    hunterCap: 25,
    checkpointPath: "reports/refresh-checkpoint.json",
    reportDir: "reports",
    fresh: false,
    googleQps: 5,
    seasonYear: DEFAULT_SEASON_YEAR,
    skipDiscovery: false,
    skipSponsors: false,
    skipExisting: false,
    pages: 1,
    radiusKm: 30,
    scrapeConcurrency: 3,
    batchSize: 40,
  };
  let dryRun = false;
  const states: AustralianState[] = [];
  const sports: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
      continue;
    }
    const [flag, inline] = splitFlag(token);
    const value = () => {
      if (inline != null) return inline;
      const next = argv[++i];
      if (next == null || next.startsWith("--")) throw new UsageError(`${flag} needs a value`);
      return next;
    };
    switch (flag) {
      case "--dry-run":
        dryRun = true;
        break;
      case "--apply":
        args.apply = true;
        break;
      case "--fresh":
        args.fresh = true;
        break;
      case "--enrich-contacts":
        args.enrichContacts = true;
        break;
      case "--skip-existing":
        args.skipExisting = true;
        break;
      case "--skip-discovery":
        args.skipDiscovery = true;
        break;
      case "--skip-sponsors":
        args.skipSponsors = true;
        break;
      case "--from-report":
        args.fromReport = value();
        break;
      case "--limit":
        args.limit = positiveInt(flag, value());
        break;
      case "--discovery-limit":
        args.discoveryLimit = positiveInt(flag, value());
        break;
      case "--hunter-cap":
        args.hunterCap = nonNegativeInt(flag, value());
        break;
      case "--checkpoint":
        args.checkpointPath = value();
        break;
      case "--report-dir":
        args.reportDir = value();
        break;
      case "--google-qps":
        args.googleQps = positiveNumber(flag, value(), 20);
        break;
      case "--season-year":
        args.seasonYear = positiveInt(flag, value());
        break;
      case "--pages":
        args.pages = positiveInt(flag, value());
        if (args.pages > 3) throw new UsageError("--pages cannot be more than 3");
        break;
      case "--radius-km":
        args.radiusKm = positiveNumber(flag, value(), 50);
        break;
      case "--scrape-concurrency":
        args.scrapeConcurrency = positiveInt(flag, value());
        if (args.scrapeConcurrency > 8) throw new UsageError("--scrape-concurrency cannot be more than 8");
        break;
      case "--batch-size":
        args.batchSize = positiveInt(flag, value());
        break;
      case "--state":
        for (const part of value().split(",")) {
          const state = normaliseState(part);
          if (!state) throw new UsageError(`Unknown state "${part}". Use VIC, NSW, QLD, WA, SA, TAS, NT, or ACT.`);
          states.push(state);
        }
        break;
      case "--sport":
        for (const part of value().split(",")) {
          sports.push(canonicalSport(part));
        }
        break;
      default:
        throw new UsageError(`Unknown option ${flag}. Run with --help.`);
    }
  }

  if (args.help) return args;
  if (dryRun && args.apply) throw new UsageError("Pass either --dry-run or --apply.");
  if (args.fromReport && !args.apply) throw new UsageError("--from-report only applies a reviewed file. Pass --apply as well.");
  if (args.skipExisting && args.skipDiscovery) throw new UsageError("Nothing to do: both --skip-existing and --skip-discovery are set.");
  args.states = states.length ? unique(states) : null;
  args.sports = sports.length ? unique(sports) : null;
  if (args.discoveryLimit == null) args.discoveryLimit = args.limit;
  return args;
}

export function filterFingerprint(args: RefreshArgs): { hash: string; label: string } {
  const payload = {
    states: args.states ? [...args.states].sort() : null,
    sports: args.sports ? [...args.sports].sort() : null,
    pages: args.pages,
    radiusKm: args.radiusKm,
    seasonYear: args.seasonYear,
    skipDiscovery: args.skipDiscovery,
    skipSponsors: args.skipSponsors,
    skipExisting: args.skipExisting,
  };
  const label = JSON.stringify(payload);
  return { hash: label, label };
}

function canonicalSport(input: string): string {
  const key = input.trim().toLowerCase();
  if (!key) throw new UsageError("Empty --sport value.");
  if (SPORT_ALIASES[key]) return SPORT_ALIASES[key];
  const match = SPORT_TYPES.find((sport) => sport.toLowerCase() === key);
  if (!match) {
    throw new UsageError(`Unknown sport "${input}". Examples: Football, Cricket, Netball, Surf.`);
  }
  return match;
}

function splitFlag(token: string): [string, string | null] {
  if (!token.startsWith("--")) throw new UsageError(`Unexpected argument ${token}`);
  const eq = token.indexOf("=");
  if (eq === -1) return [token, null];
  return [token.slice(0, eq), token.slice(eq + 1)];
}

function positiveInt(flag: string, value: string): number {
  if (!/^\d+$/.test(value)) throw new UsageError(`${flag} expects a whole number`);
  const parsed = Number(value);
  if (parsed < 1) throw new UsageError(`${flag} must be at least 1`);
  return parsed;
}

function nonNegativeInt(flag: string, value: string): number {
  if (!/^\d+$/.test(value)) throw new UsageError(`${flag} expects a whole number`);
  return Number(value);
}

function positiveNumber(flag: string, value: string, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > max) {
    throw new UsageError(`${flag} must be greater than 0 and at most ${max}`);
  }
  return parsed;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
