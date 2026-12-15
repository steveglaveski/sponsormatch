import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ApiUsage, NearbyHit, NormalisedPlace } from "./types";
import { CHECKPOINT_VERSION } from "./types";

export interface CachedDetails {
  status: string;
  place: NormalisedPlace | null;
}

export interface CachedTextSearch {
  status: string;
  placeId: string | null;
}

export interface CachedScrape {
  website: string;
  ok: boolean;
  sponsors: Array<{ name: string; websiteUrl?: string; tier?: string; sourceUrl: string }>;
  errors: string[];
}

export interface Checkpoint {
  version: number;
  startedAt: string;
  updatedAt: string;
  filterHash: string;
  filterLabel: string;
  appliedClubIds: string[];
  appliedPlaceIds: string[];
  resolvedPlaceIds: string[];
  detailsByPlaceId: Record<string, CachedDetails>;
  textSearchByClubId: Record<string, CachedTextSearch>;
  nearbyByCell: Record<string, NearbyHit[]>;
  scrapesByClubId: Record<string, CachedScrape>;
  hunterDoneIds: string[];
  plannedIds: Record<string, string>;
  sweepApiUsage: ApiUsage;
}

export function emptyCheckpoint(hash: string, label: string, now: string): Checkpoint {
  return {
    version: CHECKPOINT_VERSION,
    startedAt: now,
    updatedAt: now,
    filterHash: hash,
    filterLabel: label,
    appliedClubIds: [],
    appliedPlaceIds: [],
    resolvedPlaceIds: [],
    detailsByPlaceId: {},
    textSearchByClubId: {},
    nearbyByCell: {},
    scrapesByClubId: {},
    hunterDoneIds: [],
    plannedIds: {},
    sweepApiUsage: { nearbySearch: 0, textSearch: 0, placeDetails: 0 },
  };
}

export async function loadCheckpoint(file: string): Promise<Checkpoint | null> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Checkpoint;
    if (parsed.version !== CHECKPOINT_VERSION) {
      throw new Error(`Checkpoint version ${String(parsed.version)} is not supported. Move the file aside or pass --fresh.`);
    }
    return parsed;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw error;
  }
}

const saveQueues = new Map<string, Promise<void>>();

/**
 * Saves are queued per file and each attempt uses its own temp name.
 * Concurrent callers used to share `file.tmp`, so one rename deleted the
 * file the other save was about to move.
 */
export function saveCheckpoint(file: string, checkpoint: Checkpoint): Promise<void> {
  const previous = saveQueues.get(file) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => writeCheckpointFile(file, checkpoint));
  const tracked = next.finally(() => {
    if (saveQueues.get(file) === tracked) saveQueues.delete(file);
  });
  saveQueues.set(file, tracked);
  return next;
}

async function writeCheckpointFile(file: string, checkpoint: Checkpoint): Promise<void> {
  checkpoint.updatedAt = new Date().toISOString();
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(checkpoint));
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
