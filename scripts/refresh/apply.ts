import {
  buildClubInsert,
  buildClubUpdate,
  buildLinkDemote,
  buildLinkUpsert,
  buildSponsorInsert,
  buildSponsorUpdate,
  type SqlStatement,
} from "./sql";
import type { PlannedWrite } from "./types";

const ENTITY_ORDER: Record<PlannedWrite["entity"], number> = {
  club: 0,
  sponsor: 1,
  club_sponsor: 2,
};

const ACTION_ORDER: Record<PlannedWrite["action"], number> = {
  insert: 0,
  update: 1,
  upsert: 2,
  demote: 3,
  flag_closed: 4,
  skip_permanently_closed: 5,
  place_not_found: 6,
  ambiguous: 7,
  non_australian: 8,
  non_au: 9,
  suspect_non_club: 10,
  scrape_error: 11,
};

export function isMutating(write: PlannedWrite): boolean {
  return (
    write.action === "insert" ||
    write.action === "update" ||
    write.action === "upsert" ||
    write.action === "demote"
  );
}

export function sortWrites(writes: PlannedWrite[]): PlannedWrite[] {
  return [...writes].sort(
    (a, b) => ENTITY_ORDER[a.entity] - ENTITY_ORDER[b.entity] || ACTION_ORDER[a.action] - ACTION_ORDER[b.action],
  );
}

export interface IdMaps {
  clubs: Map<string, string>;
  sponsors: Map<string, string>;
}

export function remapWrite(write: PlannedWrite, maps: IdMaps): PlannedWrite {
  if (!write.link) return write;
  return {
    ...write,
    link: {
      ...write.link,
      clubId: maps.clubs.get(write.link.clubId) ?? write.link.clubId,
      sponsorId: maps.sponsors.get(write.link.sponsorId) ?? write.link.sponsorId,
    },
  };
}

export function statementFor(write: PlannedWrite, now: string): SqlStatement | null {
  if (!isMutating(write)) return null;
  if (write.entity === "club" && write.action === "insert" && write.id && write.club) {
    return buildClubInsert(write.id, write.club, now);
  }
  if (write.entity === "club" && write.action === "update" && write.id && write.club) {
    return buildClubUpdate(write.id, write.club, now);
  }
  if (write.entity === "sponsor" && write.action === "insert" && write.id && write.sponsor) {
    return buildSponsorInsert(write.id, write.sponsor, now);
  }
  if (write.entity === "sponsor" && write.action === "update" && write.id && write.sponsor) {
    return buildSponsorUpdate(write.id, write.sponsor, now);
  }
  if (write.entity === "club_sponsor" && write.action === "upsert" && write.id && write.link) {
    return buildLinkUpsert(write.id, write.link, now);
  }
  if (write.entity === "club_sponsor" && write.action === "demote" && write.id) {
    return buildLinkDemote(write.id);
  }
  return null;
}

export function rememberReturnedId(write: PlannedWrite, returnedId: string | null, maps: IdMaps): void {
  if (!write.id || !returnedId || returnedId === write.id) return;
  if (write.entity === "club") maps.clubs.set(write.id, returnedId);
  if (write.entity === "sponsor") maps.sponsors.set(write.id, returnedId);
}
