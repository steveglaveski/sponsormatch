"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface SelectedPlace {
  address: string;
  placeId: string;
  latitude?: number;
  longitude?: number;
  suburb?: string;
  state?: string;
}

interface Suggestion {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
}

interface AddressAutocompleteProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSelect: (place: SelectedPlace) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
}

export function AddressAutocomplete({
  id,
  value,
  onChange,
  onSelect,
  placeholder = "Suburb or street address",
  disabled = false,
  required = false,
  className,
}: AddressAutocompleteProps) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const sessionToken = useRef<string | null>(null);
  const suppressQuery = useRef<string | null>(null);
  const focused = useRef(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [lookup, setLookup] = useState<"idle" | "pending" | "empty" | "ready" | "unavailable">("idle");
  const [activeIndex, setActiveIndex] = useState(-1);

  function token() {
    if (!sessionToken.current) sessionToken.current = crypto.randomUUID();
    return sessionToken.current;
  }

  useEffect(() => {
    if (suppressQuery.current === value) return;

    const query = value.trim();
    if (query.length < 3) {
      setSuggestions([]);
      setOpen(false);
      setLoading(false);
      setLookup("idle");
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setLookup("pending");
      try {
        const response = await fetch("/api/places/autocomplete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input: query, sessionToken: token() }),
          signal: controller.signal,
        });
        const data = (await response.json()) as {
          suggestions?: Suggestion[];
          unavailable?: boolean;
        };
        if (data.unavailable) {
          setLookup("unavailable");
          setSuggestions([]);
          setOpen(false);
          return;
        }
        const next = Array.isArray(data.suggestions) ? data.suggestions : [];
        setSuggestions(next);
        setActiveIndex(next.length > 0 ? 0 : -1);
        setLookup(next.length > 0 ? "ready" : "empty");
        setOpen(focused.current && next.length > 0);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        setLookup("unavailable");
        setSuggestions([]);
        setOpen(false);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [value]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  async function choose(suggestion: Suggestion) {
    suppressQuery.current = suggestion.description;
    setOpen(false);
    setSuggestions([]);
    setLookup("idle");
    onChange(suggestion.description);
    setResolving(true);
    const currentToken = token();
    let selected: SelectedPlace = {
      address: suggestion.description,
      placeId: suggestion.placeId,
    };
    try {
      const response = await fetch("/api/places/details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ placeId: suggestion.placeId, sessionToken: currentToken }),
      });
      const data = (await response.json()) as Partial<SelectedPlace> & { address?: string };
      if (response.ok && data.address) {
        selected = {
          address: data.address,
          placeId: data.placeId || suggestion.placeId,
          latitude: data.latitude,
          longitude: data.longitude,
          suburb: data.suburb,
          state: data.state,
        };
      }
    } catch {
      // The typed suggestion is still enough for search to geocode.
    } finally {
      suppressQuery.current = selected.address;
      onSelect(selected);
      sessionToken.current = crypto.randomUUID();
      setResolving(false);
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && suggestions.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => (index + 1) % suggestions.length);
      return;
    }
    if (event.key === "ArrowUp" && suggestions.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
      return;
    }
    if (event.key === "Enter" && open && activeIndex >= 0 && suggestions[activeIndex]) {
      event.preventDefault();
      void choose(suggestions[activeIndex]);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const activeId = activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined;
  const showList = open && suggestions.length > 0;

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <MapPin
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        id={id}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList ? activeId : undefined}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => {
          focused.current = true;
          if (suggestions.length > 0) setOpen(true);
        }}
        onBlur={() => {
          focused.current = false;
        }}
        onKeyDown={onKeyDown}
        required={required}
        disabled={disabled}
        className="pr-10 pl-9"
      />
      {(loading || resolving) && (
        <Loader2
          className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
          aria-hidden
        />
      )}
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {suggestions.map((suggestion, index) => (
            <li key={suggestion.placeId} role="presentation">
              <button
                id={`${listId}-option-${index}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={cn(
                  "flex w-full flex-col rounded-md px-3 py-2 text-left",
                  index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-muted"
                )}
                onMouseDown={(event) => {
                  event.preventDefault();
                  void choose(suggestion);
                }}
                onMouseEnter={() => setActiveIndex(index)}
              >
                <span className="text-sm font-medium">{suggestion.mainText}</span>
                {suggestion.secondaryText && (
                  <span className="text-xs text-muted-foreground">{suggestion.secondaryText}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(resolving || lookup === "unavailable" || lookup === "empty") && (
        <p className="mt-1.5 text-xs text-muted-foreground" aria-live="polite">
          {resolving
            ? "Confirming address…"
            : lookup === "unavailable"
              ? "Suggestions are unavailable. Type the full address and search."
              : "No matching Australian addresses. You can still search what you typed."}
        </p>
      )}
    </div>
  );
}
