import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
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

export async function saveCheckpoint(file: string, checkpoint: Checkpoint): Promise<void> {
  checkpoint.updatedAt = new Date().toISOString();
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, JSON.stringify(checkpoint));
  await rename(temporary, file);
}
