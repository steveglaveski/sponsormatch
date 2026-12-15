import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { estimateGoogleCost } from "./cost";
import type { ApiUsage, ExcludedPlace, ExcludedSponsor, HunterTarget, PlannedWrite, RefreshReport, RefreshSummary } from "./types";
import { REPORT_VERSION, SEASON_LABEL } from "./types";

export const SCHEMA_RECOMMENDATIONS = [
  {
    table: "Club",
    change: "Add an optional businessStatus TEXT column. No other column is required for this refresh.",
    reason:
      "Place Details returns OPERATIONAL, CLOSED_TEMPORARILY, or CLOSED_PERMANENTLY. Rows are never deleted. Until that column exists, closures are listed only in this report, and the live app cannot hide them.",
  },
];

export function buildReport(options: {
  mode: "dry-run" | "apply";
  generatedAt: string;
  seasonYear: number;
  runOptions: Record<string, unknown>;
  writes: PlannedWrite[];
  excluded?: ExcludedPlace[];
  excludedSponsors?: ExcludedSponsor[];
  summary: RefreshSummary;
  apiUsage: ApiUsage;
  hunterQueue: HunterTarget[];
  notes: string[];
  applyErrors: string[];
}): RefreshReport {
  return {
    version: REPORT_VERSION,
    mode: options.mode,
    generatedAt: options.generatedAt,
    seasonYear: options.seasonYear,
    seasonLabel: options.seasonYear === 2026 ? SEASON_LABEL : String(options.seasonYear),
    options: options.runOptions,
    summary: options.summary,
    apiUsage: options.apiUsage,
    estimatedCostUsd: estimateGoogleCost(options.apiUsage),
    schemaRecommendations: SCHEMA_RECOMMENDATIONS,
    writes: options.writes,
    excluded: options.excluded ?? [],
    excludedSponsors: options.excludedSponsors ?? [],
    hunterQueue: options.hunterQueue,
    notes: options.notes,
    applyErrors: options.applyErrors,
  };
}

export async function writeReportFiles(directory: string, stamp: string, report: RefreshReport): Promise<{ jsonPath: string; csvPath: string }> {
  await mkdir(directory, { recursive: true });
  const jsonPath = path.join(directory, `refresh-${stamp}.json`);
  const csvPath = path.join(directory, `refresh-${stamp}.csv`);
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(csvPath, writesToCsv(report.writes));
  return { jsonPath, csvPath };
}

export function writesToCsv(writes: PlannedWrite[]): string {
  const header = ["entity", "action", "id", "field", "from", "to", "flags", "note"];
  const rows: string[][] = [header];
  for (const write of writes) {
    const base = [write.entity, write.action, write.id ?? ""];
    const tail = [write.flags.join("|"), write.note ?? ""];
    if (write.fields.length === 0) {
      rows.push([...base, "", "", "", ...tail]);
    }
    for (const field of write.fields) {
      rows.push([...base, field.field, csvValue(field.from), csvValue(field.to), ...tail]);
    }
    if (write.fields.length > 0 && write.flags.length > 0) {
      rows.push([write.entity, "flag_closed", write.id ?? "", "businessStatus", "", write.flags.join("|"), write.flags.join("|"), write.note ?? ""]);
    }
  }
  return `${rows.map((row) => row.map(csvEscape).join(",")).join("\n")}\n`;
}

function csvValue(value: string | number | boolean | null): string {
  if (value == null) return "";
  return String(value);
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function readReport(raw: string): RefreshReport {
  const parsed = JSON.parse(raw) as RefreshReport;
  if (parsed.version !== REPORT_VERSION) {
    throw new Error(`This tool reads report version ${REPORT_VERSION}. The file is version ${String(parsed.version)}.`);
  }
  if (!Array.isArray(parsed.writes)) throw new Error("Report is missing writes.");
  if (!Array.isArray(parsed.excluded)) parsed.excluded = [];
  if (!Array.isArray(parsed.excludedSponsors)) parsed.excludedSponsors = [];
  return parsed;
}
