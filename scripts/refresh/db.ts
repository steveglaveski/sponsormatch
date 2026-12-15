import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";
import type { ExistingClub, ExistingLink, ExistingSponsor } from "./types";
import { SELECT_CLUBS, SELECT_LINKS, SELECT_SPONSORS, assertSafeSql, type SqlStatement } from "./sql";

let socketsConfigured = false;

function configureSockets(): void {
  if (socketsConfigured) return;
  neonConfig.webSocketConstructor = ws;
  socketsConfigured = true;
}

type QueryResult = { rows: Array<Record<string, unknown>> };

export function explainDatabaseError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `${message}\nThis script uses @neondatabase/serverless over WebSockets (port 443). It does not open Postgres on port 5432.`;
}

export class RefreshDatabase {
  constructor(private readonly pool: Pool) {}

  async loadClubs(): Promise<ExistingClub[]> {
    const result = await this.query(SELECT_CLUBS);
    return result.rows.map((row) => ({
      id: text(row.id) ?? "",
      name: text(row.name) ?? "",
      sport: text(row.sport),
      address: text(row.address),
      suburb: text(row.suburb),
      state: text(row.state),
      postcode: text(row.postcode),
      latitude: number(row.latitude),
      longitude: number(row.longitude),
      website: text(row.website),
      phone: text(row.phone),
      googlePlaceId: text(row.googlePlaceId),
      lastScraped: timestamp(row.lastScraped),
      updatedAt: timestamp(row.updatedAt),
    }));
  }

  async loadSponsors(): Promise<ExistingSponsor[]> {
    const result = await this.query(SELECT_SPONSORS);
    return result.rows.map((row) => ({
      id: text(row.id) ?? "",
      companyName: text(row.companyName) ?? "",
      industry: text(row.industry),
      website: text(row.website),
      contactName: text(row.contactName),
      contactEmail: text(row.contactEmail),
      contactPhone: text(row.contactPhone),
      contactRole: text(row.contactRole),
      emailVerified: row.emailVerified === true,
      lastVerified: timestamp(row.lastVerified),
    }));
  }

  async loadLinks(): Promise<ExistingLink[]> {
    const result = await this.query(SELECT_LINKS);
    return result.rows.map((row) => ({
      id: text(row.id) ?? "",
      clubId: text(row.clubId) ?? "",
      sponsorId: text(row.sponsorId) ?? "",
      sponsorshipType: text(row.sponsorshipType),
      seasonYear: number(row.seasonYear) ?? 0,
      isCurrentSeason: row.isCurrentSeason === true,
      sourceUrl: text(row.sourceUrl),
    }));
  }

  /**
   * Runs a batch in one transaction. The callback can use savepoints.
   * Callers must only pass statements that assertSafeSql accepts.
   */
  async transaction<T>(fn: (query: (statement: SqlStatement) => Promise<QueryResult>) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    const query = async (statement: SqlStatement): Promise<QueryResult> => {
      assertSafeSql(statement.text);
      const result = await client.query(statement.text, statement.values);
      return { rows: (result.rows ?? []) as Array<Record<string, unknown>> };
    };
    try {
      await query({ text: "BEGIN", values: [] });
      const value = await fn(query);
      await query({ text: "COMMIT", values: [] });
      return value;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The connection may already be closed.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async query(statement: SqlStatement): Promise<QueryResult> {
    assertSafeSql(statement.text);
    const result = await this.pool.query(statement.text, statement.values);
    return { rows: (result.rows ?? []) as Array<Record<string, unknown>> };
  }
}

export async function withDatabase<T>(databaseUrl: string, fn: (db: RefreshDatabase) => Promise<T>): Promise<T> {
  configureSockets();
  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 20_000 });
  try {
    return await fn(new RefreshDatabase(pool));
  } finally {
    await pool.end();
  }
}

function text(value: unknown): string | null {
  if (value == null) return null;
  const raw = String(value).trim();
  return raw.length ? raw : null;
}

function number(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function timestamp(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const raw = String(value).trim();
  return raw.length ? raw : null;
}

