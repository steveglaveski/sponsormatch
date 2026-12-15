"use client";

import { useEffect, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchResults } from "@/components/search-results";
import { AddressAutocomplete, type SelectedPlace } from "@/components/address-autocomplete";

const SEARCH_CACHE_KEY = "sponsormatch_search_cache_v2";

interface SearchResult {
  searchId: string;
  address: {
    formattedAddress: string;
    latitude: number;
    longitude: number;
    suburb: string;
    state: string;
  };
  clubs: Array<{
    id: string;
    name: string;
    sport: string | null;
    address: string | null;
    website: string | null;
    phone: string | null;
    distanceKm: number;
    latitude: number | null;
    longitude: number | null;
  }>;
  totalFound: number;
}

interface CachedSearch {
  address: string;
  radius: string;
  results: SearchResult;
  latitude?: number;
  longitude?: number;
  placeId?: string;
}

function loadCachedSearch(): CachedSearch | null {
  try {
    const cached = sessionStorage.getItem(SEARCH_CACHE_KEY);
    return cached ? (JSON.parse(cached) as CachedSearch) : null;
  } catch {
    return null;
  }
}

export default function SearchPage() {
  const [address, setAddress] = useState("");
  const [location, setLocation] = useState<SelectedPlace | null>(null);
  const [radius, setRadius] = useState("10");
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<SearchResult | null>(null);

  useEffect(() => {
    const cached = loadCachedSearch();
    if (!cached) return;
    setAddress(cached.address);
    setRadius(cached.radius);
    setResults(cached.results);
    if (cached.latitude != null && cached.longitude != null) {
      setLocation({
        address: cached.address,
        placeId: cached.placeId || "",
        latitude: cached.latitude,
        longitude: cached.longitude,
      });
    }
  }, []);

  async function handleSearch(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setIsSearching(true);

    const chosen =
      location && location.address === address && location.latitude != null && location.longitude != null
        ? location
        : location && location.address === address
          ? location
          : null;

    try {
      const response = await fetch("/api/search/clubs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address,
          radiusKm: Number.parseInt(radius, 10),
          ...(chosen?.latitude != null && chosen.longitude != null
            ? { latitude: chosen.latitude, longitude: chosen.longitude }
            : {}),
          ...(chosen?.placeId ? { placeId: chosen.placeId } : {}),
        }),
      });

      const data = (await response.json()) as SearchResult & { error?: string };

      if (!response.ok) {
        setError(data.error || "Search failed");
        return;
      }

      setResults(data);
      try {
        const payload: CachedSearch = {
          address,
          radius,
          results: data,
          latitude: chosen?.latitude,
          longitude: chosen?.longitude,
          placeId: chosen?.placeId,
        };
        sessionStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // sessionStorage can be unavailable. The results are still on screen.
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setIsSearching(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold">Find sponsors</h1>
        <p className="mt-1.5 max-w-2xl text-muted-foreground">
          Search Australian suburbs and addresses, then see sports clubs nearby and who sponsors them.
        </p>
      </div>

      <Card className="shadow-sm">
        <CardHeader>
          <CardTitle>Search location</CardTitle>
          <CardDescription>
            Choose a suggestion when you can. We&apos;ll use that exact place, or look up whatever you type.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSearch} className="space-y-4">
            {error && (
              <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-[1fr_160px_auto] md:items-start">
              <div className="space-y-2">
                <Label htmlFor="address">Suburb or address</Label>
                <AddressAutocomplete
                  id="address"
                  value={address}
                  onChange={(value) => {
                    setAddress(value);
                    setLocation(null);
                  }}
                  onSelect={(place) => {
                    setAddress(place.address);
                    setLocation(place);
                  }}
                  disabled={isSearching}
                  required
                  placeholder="e.g. Richmond VIC, or 123 Swan St"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="radius">Radius</Label>
                <Select value={radius} onValueChange={setRadius} disabled={isSearching}>
                  <SelectTrigger id="radius" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">5 km</SelectItem>
                    <SelectItem value="10">10 km</SelectItem>
                    <SelectItem value="15">15 km</SelectItem>
                    <SelectItem value="20">20 km</SelectItem>
                    <SelectItem value="30">30 km</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="md:pt-7">
                <Button type="submit" disabled={isSearching || address.trim().length < 3} className="w-full md:w-auto">
                  {isSearching ? <Loader2 className="animate-spin" /> : <Search />}
                  {isSearching ? "Searching…" : "Search"}
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {isSearching && !results && (
        <Card aria-busy="true" aria-live="polite">
          <CardHeader>
            <CardTitle>Looking for clubs</CardTitle>
            <CardDescription>Checking sports clubs within {radius} km. This usually takes a few seconds.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-16 animate-pulse rounded-xl bg-muted" />
            ))}
          </CardContent>
        </Card>
      )}

      {results && (
        <div className={isSearching ? "opacity-60" : undefined} aria-busy={isSearching}>
          <SearchResults results={results} />
        </div>
      )}
    </div>
  );
}
