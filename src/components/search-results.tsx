"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, List, Map as MapIcon, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ClubMap } from "@/components/club-map";

interface Club {
  id: string;
  name: string;
  sport: string | null;
  address: string | null;
  website: string | null;
  phone: string | null;
  distanceKm: number;
  latitude: number | null;
  longitude: number | null;
}

interface SearchResultsProps {
  results: {
    searchId: string;
    address: {
      formattedAddress: string;
      latitude: number;
      longitude: number;
      suburb: string;
      state: string;
    };
    clubs: Club[];
    totalFound: number;
  };
}

function placeLabel(address: SearchResultsProps["results"]["address"]) {
  const place = [address.suburb, address.state].filter((part) => part && part.trim()).join(", ");
  return place || address.formattedAddress || "your search area";
}

export function SearchResults({ results }: SearchResultsProps) {
  const router = useRouter();
  const [selectedSport, setSelectedSport] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "map">("list");

  const sports = Array.from(
    new Set(results.clubs.map((club) => club.sport).filter(Boolean))
  ).sort() as string[];

  const filteredClubs = selectedSport
    ? results.clubs.filter((club) => club.sport === selectedSport)
    : results.clubs;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle>Nearby clubs</CardTitle>
              <CardDescription>
                {results.totalFound === 0
                  ? `No sports clubs found near ${placeLabel(results.address)}.`
                  : `${filteredClubs.length} of ${results.totalFound} clubs near ${placeLabel(results.address)}.`}
              </CardDescription>
            </div>
            <div className="flex gap-1 self-start rounded-lg border p-1" role="group" aria-label="Result view">
              <Button
                type="button"
                variant={viewMode === "list" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setViewMode("list")}
                aria-pressed={viewMode === "list"}
              >
                <List />
                List
              </Button>
              <Button
                type="button"
                variant={viewMode === "map" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setViewMode("map")}
                aria-pressed={viewMode === "map"}
              >
                <MapIcon />
                Map
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {sports.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by sport">
              <Button
                type="button"
                size="sm"
                variant={selectedSport === null ? "default" : "outline"}
                onClick={() => setSelectedSport(null)}
                aria-pressed={selectedSport === null}
              >
                All ({results.clubs.length})
              </Button>
              {sports.map((sport) => (
                <Button
                  key={sport}
                  type="button"
                  size="sm"
                  variant={selectedSport === sport ? "default" : "outline"}
                  onClick={() => setSelectedSport(sport)}
                  aria-pressed={selectedSport === sport}
                >
                  {sport} ({results.clubs.filter((club) => club.sport === sport).length})
                </Button>
              ))}
            </div>
          )}

          {filteredClubs.length === 0 ? (
            <div className="rounded-xl border border-dashed px-6 py-12 text-center">
              <MapPin className="mx-auto size-8 text-muted-foreground" aria-hidden />
              <h3 className="mt-3 text-lg font-semibold">No clubs in this view</h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                {results.totalFound === 0
                  ? "Try a larger radius, or search a nearby suburb. Rural areas sometimes have fewer clubs listed on Google."
                  : "Nothing matches this sport filter."}
              </p>
            </div>
          ) : viewMode === "map" ? (
            <ClubMap
              clubs={filteredClubs}
              centerLat={results.address.latitude}
              centerLng={results.address.longitude}
              onClubSelect={(clubId) => router.push(`/sponsors/${clubId}`)}
            />
          ) : (
            <>
              <ul className="space-y-3 md:hidden">
                {filteredClubs.map((club) => (
                  <li key={club.id} className="rounded-xl border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">{club.name}</p>
                        {club.address && (
                          <p className="mt-1 text-sm text-muted-foreground">{club.address}</p>
                        )}
                      </div>
                      <span className="shrink-0 text-sm text-muted-foreground">{club.distanceKm} km</span>
                    </div>
                    <div className="mt-3">
                      {club.sport ? <Badge variant="secondary">{club.sport}</Badge> : <span className="text-sm text-muted-foreground">Sport unknown</span>}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {club.website && (
                        <Button variant="outline" size="sm" asChild>
                          <a href={club.website} target="_blank" rel="noopener noreferrer">
                            Website
                            <ExternalLink />
                          </a>
                        </Button>
                      )}
                      <Button size="sm" asChild>
                        <Link href={`/sponsors/${club.id}`}>View sponsors</Link>
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="hidden overflow-x-auto rounded-xl border md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Club</TableHead>
                      <TableHead>Sport</TableHead>
                      <TableHead>Distance</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredClubs.map((club) => (
                      <TableRow key={club.id}>
                        <TableCell>
                          <div className="font-medium">{club.name}</div>
                          {club.address && (
                            <div className="text-sm text-muted-foreground">{club.address}</div>
                          )}
                        </TableCell>
                        <TableCell>
                          {club.sport ? (
                            <Badge variant="secondary">{club.sport}</Badge>
                          ) : (
                            <span className="text-muted-foreground">Unknown</span>
                          )}
                        </TableCell>
                        <TableCell>{club.distanceKm} km</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            {club.website && (
                              <Button variant="ghost" size="sm" asChild>
                                <a href={club.website} target="_blank" rel="noopener noreferrer">
                                  Website
                                </a>
                              </Button>
                            )}
                            <Button variant="outline" size="sm" asChild>
                              <Link href={`/sponsors/${club.id}`}>View sponsors</Link>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
