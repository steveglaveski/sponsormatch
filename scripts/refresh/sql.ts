import type { ClubSet, LinkSet, SponsorSet } from "./types";

export interface SqlStatement {
  text: string;
  values: unknown[];
}

const CLUB_COLUMNS = [
  "name",
  "sport",
  "address",
  "suburb",
  "state",
  "postcode",
  "latitude",
  "longitude",
  "website",
  "phone",
  "googlePlaceId",
  "lastScraped",
] as const;

const TIMESTAMP_COLUMNS = new Set(["lastScraped", "lastVerified"]);

const SPONSOR_COLUMNS = [
  "industry",
  "website",
  "contactName",
  "contactEmail",
  "contactPhone",
  "contactRole",
  "emailVerified",
  "lastVerified",
] as const;

const FORBIDDEN_TABLES = [
  "User",
  "Account",
  "Payment",
  "SearchResult",
  "Search",
  "EmailOutreach",
  "Session",
  "VerificationToken",
];

export function assertSafeSql(text: string): void {
  const sql = text.trim();
  if (/^(begin|commit|rollback|savepoint\s+\w+|release\s+savepoint\s+\w+|rollback\s+to\s+savepoint\s+\w+)$/i.test(sql)) {
    return;
  }
  if (sql.includes(";")) throw new Error("Multiple SQL statements are not allowed");
  if (/\b(delete|truncate|drop|alter|grant|revoke|comment|copy|vacuum)\b/i.test(sql)) {
    throw new Error("Only SELECT, INSERT, and UPDATE are allowed");
  }
  for (const table of FORBIDDEN_TABLES) {
    if (new RegExp(`\\b${table}\\b`, "i").test(sql)) {
      throw new Error(`Refusing to touch ${table}`);
    }
  }
  if (!/^(select|insert|update)\b/i.test(sql)) {
    throw new Error("Only SELECT, INSERT, and UPDATE are allowed");
  }
  if (!/\b(ClubSponsor|Sponsor|Club)\b/.test(sql)) {
    throw new Error("Statement must target Club, Sponsor, or ClubSponsor");
  }
}

export const SELECT_CLUBS: SqlStatement = {
  text: `SELECT id, name, sport, address, suburb, state, postcode, latitude, longitude, website, phone, "googlePlaceId", "lastScraped", "updatedAt" FROM "Club"`,
  values: [],
};

export const SELECT_SPONSORS: SqlStatement = {
  text: `SELECT id, "companyName", industry, website, "contactName", "contactEmail", "contactPhone", "contactRole", "emailVerified", "lastVerified" FROM "Sponsor"`,
  values: [],
};

export const SELECT_LINKS: SqlStatement = {
  text: `SELECT id, "clubId", "sponsorId", "sponsorshipType", "seasonYear", "isCurrentSeason", "sourceUrl" FROM "ClubSponsor"`,
  values: [],
};

export function buildClubUpdate(id: string, set: ClubSet, now: string): SqlStatement | null {
  const entries = CLUB_COLUMNS.filter((column) => set[column] !== undefined);
  if (entries.length === 0) return null;
  const values: unknown[] = entries.map((column) => set[column] ?? null);
  values.push(now, id);
  const assignments = entries.map(
    (column, index) => `${quoteIdent(column)} = $${index + 1}${TIMESTAMP_COLUMNS.has(column) ? "::timestamptz" : ""}`,
  );
  return {
    text: `UPDATE "Club" SET ${assignments.join(", ")}, "updatedAt" = $${entries.length + 1}::timestamptz WHERE id = $${entries.length + 2}`,
    values,
  };
}

export function buildClubInsert(id: string, set: ClubSet, now: string): SqlStatement {
  if (!set.name || !set.googlePlaceId) {
    throw new Error("A new club needs a name and googlePlaceId");
  }
  return {
    text: `INSERT INTO "Club" (id, name, sport, address, suburb, state, postcode, latitude, longitude, website, phone, "googlePlaceId", "lastScraped", "createdAt", "updatedAt")
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::timestamptz, $14::timestamptz, $14::timestamptz)
      ON CONFLICT ("googlePlaceId") DO UPDATE SET
        name = EXCLUDED.name,
        sport = COALESCE("Club".sport, EXCLUDED.sport),
        address = COALESCE(EXCLUDED.address, "Club".address),
        suburb = COALESCE(EXCLUDED.suburb, "Club".suburb),
        state = COALESCE(EXCLUDED.state, "Club".state),
        postcode = COALESCE(EXCLUDED.postcode, "Club".postcode),
        latitude = COALESCE(EXCLUDED.latitude, "Club".latitude),
        longitude = COALESCE(EXCLUDED.longitude, "Club".longitude),
        website = COALESCE(EXCLUDED.website, "Club".website),
        phone = COALESCE(EXCLUDED.phone, "Club".phone),
        "lastScraped" = COALESCE(EXCLUDED."lastScraped", "Club"."lastScraped"),
        "updatedAt" = EXCLUDED."updatedAt"
      RETURNING id`,
    values: [
      id,
      set.name,
      set.sport ?? null,
      set.address ?? null,
      set.suburb ?? null,
      set.state ?? null,
      set.postcode ?? null,
      set.latitude ?? null,
      set.longitude ?? null,
      set.website ?? null,
      set.phone ?? null,
      set.googlePlaceId,
      set.lastScraped ?? null,
      now,
    ],
  };
}

export function buildSponsorInsert(id: string, set: SponsorSet, now: string): SqlStatement {
  if (!set.companyName) throw new Error("A new sponsor needs a companyName");
  return {
    text: `INSERT INTO "Sponsor" (id, "companyName", industry, website, "emailVerified", "createdAt", "updatedAt")
      VALUES ($1, $2, $3, $4, false, $5::timestamptz, $5::timestamptz)
      ON CONFLICT ("companyName", website) DO UPDATE SET
        industry = COALESCE("Sponsor".industry, EXCLUDED.industry),
        "updatedAt" = EXCLUDED."updatedAt"
      RETURNING id`,
    values: [id, set.companyName, set.industry ?? null, set.website ?? "", now],
  };
}

export function buildSponsorUpdate(id: string, set: SponsorSet, now: string): SqlStatement | null {
  const entries = SPONSOR_COLUMNS.filter((column) => set[column] !== undefined);
  if (entries.length === 0) return null;
  const values: unknown[] = entries.map((column) => set[column] ?? null);
  const assignments = entries.map(
    (column, index) => `${quoteIdent(column)} = $${index + 1}${TIMESTAMP_COLUMNS.has(column) ? "::timestamptz" : ""}`,
  );
  values.push(now, id);
  return {
    text: `UPDATE "Sponsor" SET ${assignments.join(", ")}, "updatedAt" = $${values.length - 1}::timestamptz WHERE id = $${values.length}`,
    values,
  };
}

export function buildLinkUpsert(id: string, link: LinkSet, now: string): SqlStatement {
  return {
    text: `INSERT INTO "ClubSponsor" (id, "clubId", "sponsorId", "sponsorshipType", "seasonYear", "isCurrentSeason", "sourceUrl", "createdAt")
      VALUES ($1, $2, $3, $4, $5, true, $6, $7::timestamptz)
      ON CONFLICT ("clubId", "sponsorId", "seasonYear") DO UPDATE SET
        "isCurrentSeason" = true,
        "sponsorshipType" = COALESCE(EXCLUDED."sponsorshipType", "ClubSponsor"."sponsorshipType"),
        "sourceUrl" = COALESCE(EXCLUDED."sourceUrl", "ClubSponsor"."sourceUrl")
      RETURNING id`,
    values: [
      id,
      link.clubId,
      link.sponsorId,
      link.sponsorshipType ?? null,
      link.seasonYear,
      link.sourceUrl ?? null,
      now,
    ],
  };
}

export function buildLinkDemote(id: string): SqlStatement {
  return {
    text: `UPDATE "ClubSponsor" SET "isCurrentSeason" = false WHERE id = $1 AND "isCurrentSeason" = true`,
    values: [id],
  };
}

function quoteIdent(column: string): string {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(column)) {
    throw new Error(`Refusing column ${column}`);
  }
  return `"${column}"`;
}
