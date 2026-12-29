/**
 * ============================================================
 * FILE: src/components/landing/HeroCopy.tsx
 * PURPOSE:
 *   The single source of truth for the landing hero narrative: the locked
 *   headline, the value-proposition subtitle and the two conversion CTAs.
 *   Adopted (per the approved landing direction) so the hero has exactly one
 *   copy surface instead of a component here and a duplicated block inside
 *   HeroSection. Every claim below is bounded by what the code actually does.
 *
 * RESPONSIBILITIES:
 *   - Render the locked H1 "Cape Town, mapped." with gradient accent span
 *   - Render a value-proposition subtitle that names only verified behaviour
 *   - Render an accessible inline search bar for suburbs, erf numbers, and street addresses
 *   - Render the primary CTA to the map and the secondary CTA to /sources
 *   - Gate intro animation on prefers-reduced-motion
 *   - Keep decorative text layers pointer-transparent so the hero canvas stays draggable
 *
 * ARCHITECTURE ROLE:
 *   Mounted by HeroSection inside its left narrative panel; inherits that
 *   panel's width and padding, so it must not impose its own centred container.
 *   It owns marketing copy and above-the-fold search — the WebGL opt-in control,
 *   the provenance badges and the interactive inspect-point chips stay with HeroSection.
 *
 * KEY ELEMENTS:
 *   - HeroCopy (exported functional React component)
 *   - resolveHeroSearchTarget (exported routing helper for suburb/erf/address queries)
 *
 * DEPENDENCIES:
 *   - react (React.FC, useState, useEffect, useRef)
 *   - motion/react (motion, useReducedMotion)
 *   - react-router (Link, useNavigate)
 *   - lucide-react (ArrowRight, MapPin, Search, Loader2)
 *   - @/utils/areaSlug (toAreaSlug)
 *
 * DATA FLOW:
 *   Input:   user search query -> debounced GET /api/suburbs?search=...&pageSize=6
 *   Output:  navigation to /suburbs/:slug, /app/map?erf=..., or /app/map?location=...
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added accessible above-the-fold inline search form with 300ms
 *     debounced GET /api/suburbs autocomplete routing suburbs to /suburbs/:slug
 *     and erf or address queries to /app/map.
 *   - 2026-10-10: Adopted into HeroSection, replacing its inline headline/subtitle/
 *     CTA blocks. Re-centring removed: the hero is a split-left layout, so a
 *     centred max-w-6xl container would have fought the parent panel.
 *   - 2026-10-10: Secondary CTA moved off /app/planning (auth-gated — a logged-out
 *     visitor dead-ends) onto /sources, which renders for everyone.
 *   - 2026-10-10: Subtitle rewritten. "statutory zoning scheme constraints",
 *     "deterministic" and city-wide coverage were not substantiated; the zoning
 *     overlay is illustrative, coverage is partial, and buffer results depend on
 *     which layers returned data. The static inspect-point chips were deleted
 *     rather than duplicated — HeroSection renders the interactive version.
 *
 * AI AGENT NOTES:
 *   - Light-on-dark copy only; never raw hex, only surface-/primary-/cyan tokens.
 *   - Keep >=44px link targets and the outline focus-visible convention.
 *   - Do not introduce statutory rate figures; AGENTS.md Sec.5 forbids
 *     hardcoding 0.0063/0.0126 outside SpatialComputationService.
 *   - Copy policy: only what is verified may read as available. Do not restore
 *     "statutory", "deterministic", "legal-grade" or whole-city coverage wording
 *     unless the underlying capability is implemented and re-verified.
 * ============================================================
 */

import React, { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Link, useNavigate } from "react-router";
import { ArrowRight, Loader2, MapPin, Search } from "lucide-react";
import type { SuburbListItem } from "@/types/suburb";
import { toAreaSlug } from "@/utils/areaSlug";

const HERO_SEARCH_DEBOUNCE_MS = 300;
const HERO_SEARCH_MIN_CHARS = 2;

export interface HeroSearchSuggestion {
  suburb: string;
  medianValueZar: number | null;
  propertyCount: number;
}

/**
 * Resolves a hero search submission to its target route:
 * - Matching suburb suggestion -> /suburbs/:suburbSlug
 * - Erf number pattern ("1234", "ERF 1234", "erf-1234") -> /app/map?erf=1234
 * - Street address or general location query -> /app/map?location=...
 */
export function resolveHeroSearchTarget(
  rawQuery: string,
  suggestions: readonly Pick<HeroSearchSuggestion, "suburb">[] = [],
): string {
  const trimmed = rawQuery.trim();
  if (!trimmed) return "/app/map";

  const normalizedLower = trimmed.toLowerCase();
  const exactSuburb = suggestions.find(
    (item) => item.suburb.trim().toLowerCase() === normalizedLower,
  );
  if (exactSuburb) {
    return `/suburbs/${toAreaSlug(exactSuburb.suburb)}`;
  }

  const erfMatch = trimmed.match(/^(?:erf[\s#-]*)?(\d{1,7})$/i);
  if (erfMatch) {
    return `/app/map?erf=${encodeURIComponent(erfMatch[1])}`;
  }

  if (suggestions.length === 1 && !/\d/.test(trimmed)) {
    return `/suburbs/${toAreaSlug(suggestions[0].suburb)}`;
  }

  return `/app/map?location=${encodeURIComponent(trimmed)}`;
}

export const HeroCopy: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const inputId = useId();
  const listboxId = useId();

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<HeroSearchSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < HERO_SEARCH_MIN_CHARS || /^\d+$/.test(trimmed)) {
      setSuggestions([]);
      setIsSearching(false);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const params = new URLSearchParams({
          search: trimmed,
          pageSize: "6",
        });
        const response = await fetch(`/api/suburbs?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) {
          if (!controller.signal.aborted) setSuggestions([]);
          return;
        }
        const data = (await response.json()) as { suburbs?: SuburbListItem[] };
        if (controller.signal.aborted) return;
        const rows = Array.isArray(data?.suburbs)
          ? data.suburbs.slice(0, 6).map((item) => ({
              suburb: item.suburb,
              medianValueZar: item.medianValueZar ?? null,
              propertyCount: item.propertyCount ?? 0,
            }))
          : [];
        setSuggestions(rows);
        setActiveIndex(-1);
      } catch (err: unknown) {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        setSuggestions([]);
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, HERO_SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleSelectSuburb = (suburbName: string) => {
    setIsDropdownOpen(false);
    setActiveIndex(-1);
    navigate(`/suburbs/${toAreaSlug(suburbName)}`);
  };

  const handleSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (activeIndex >= 0 && activeIndex < suggestions.length) {
      handleSelectSuburb(suggestions[activeIndex].suburb);
      return;
    }
    const target = resolveHeroSearchTarget(query, suggestions);
    setIsDropdownOpen(false);
    navigate(target);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isDropdownOpen || suggestions.length === 0) {
      if (event.key === "Escape") {
        setIsDropdownOpen(false);
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (event.key === "Escape") {
      event.preventDefault();
      setIsDropdownOpen(false);
      setActiveIndex(-1);
    }
  };

  const showSuggestions = isDropdownOpen && suggestions.length > 0;

  return (
    <div className="relative z-10 flex w-full flex-col items-start">
      {/* Locked primary headline */}
      <motion.h1
        initial={reduceMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.1, duration: 0.6 }}
        className="pointer-events-none mb-5 font-display text-4xl font-extrabold leading-[1.04] tracking-tight text-white drop-shadow-md sm:text-5xl lg:text-6xl xl:text-[4.25rem] text-balance"
      >
        Cape Town,{" "}
        <span className="text-transparent bg-clip-text bg-linear-to-br from-surface-50 via-primary-200 to-primary-400">
          mapped.
        </span>
      </motion.h1>

      {/* Value-proposition subtitle — verified behaviour only */}
      <motion.p
        initial={reduceMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.2, duration: 0.5 }}
        className="pointer-events-none mb-6 max-w-xl text-base font-light leading-relaxed text-surface-200 drop-shadow text-balance sm:text-lg"
      >
        Bring the parcel, zoning and building layers around a Cape Town property
        into one workspace, buffer what actually came back, and export it with the
        sources and the gaps named.
      </motion.p>

      {/* Inline suburb, erf, and address search bar */}
      <motion.div
        ref={containerRef}
        initial={reduceMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.25, duration: 0.45 }}
        className="relative mb-6 w-full max-w-xl"
      >
        <form
          role="search"
          aria-label="Search Cape Town suburbs, erf numbers, or street addresses"
          onSubmit={handleSubmit}
          className="flex flex-col gap-2 sm:flex-row sm:items-stretch"
        >
          <label htmlFor={inputId} className="sr-only">
            Search a Cape Town suburb, erf number, or street address
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-300"
              aria-hidden="true"
            />
            <input
              id={inputId}
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showSuggestions}
              aria-controls={showSuggestions ? listboxId : undefined}
              aria-activedescendant={
                showSuggestions && activeIndex >= 0
                  ? `${listboxId}-option-${activeIndex}`
                  : undefined
              }
              value={query}
              onFocus={() => setIsDropdownOpen(true)}
              onChange={(event) => {
                setQuery(event.target.value);
                setIsDropdownOpen(true);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search suburb (e.g. Claremont), erf, or address..."
              className="min-h-[48px] w-full rounded-xl border border-border-control bg-surface-900/90 pl-10 pr-10 text-sm text-surface-50 placeholder:text-fg-placeholder shadow-lg backdrop-blur-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            {isSearching && (
              <Loader2
                className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-primary-400"
                aria-hidden="true"
              />
            )}
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-3 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/25 transition-colors hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Search
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        {showSuggestions && (
          <ul
            id={listboxId}
            role="listbox"
            aria-label="Matching Cape Town suburbs"
            className="absolute left-0 right-0 top-full z-30 mt-2 max-h-72 overflow-y-auto rounded-xl border border-surface-700 bg-surface-900/95 p-1.5 shadow-2xl backdrop-blur-xl"
          >
            {suggestions.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <li
                  key={item.suburb}
                  id={`${listboxId}-option-${idx}`}
                  role="option"
                  aria-selected={isActive}
                >
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleSelectSuburb(item.suburb)}
                    className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      isActive
                        ? "bg-primary-600/25 text-surface-50"
                        : "text-surface-100 hover:bg-surface-800"
                    }`}
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <MapPin className="h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
                      <span>{item.suburb}</span>
                    </span>
                    <span className="text-xs font-mono text-surface-300 tabular-nums shrink-0">
                      {item.medianValueZar != null
                        ? `Median R ${Math.round(item.medianValueZar).toLocaleString("en-ZA")}`
                        : `${item.propertyCount.toLocaleString("en-ZA")} erven`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </motion.div>

      {/* Primary call-to-action group */}
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.3, duration: 0.5 }}
        className="flex w-full flex-col items-start gap-3.5 sm:flex-row sm:items-center"
      >
        <Link
          to="/app/map"
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border-0 bg-primary-600 px-7 py-3.5 text-base font-bold text-white shadow-xl shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:w-auto"
        >
          Search a parcel on the live map <ArrowRight className="ml-2 inline h-4 w-4" aria-hidden="true" />
        </Link>
        <Link
          to="/suburbs"
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-surface-50/25 px-7 py-3.5 text-base font-semibold text-surface-100 transition-transform hover:scale-105 hover:border-surface-50/50 hover:bg-surface-800/60 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:w-auto"
        >
          Browse Suburb Valuations{" "}
          <ArrowRight className="ml-1.5 inline h-4 w-4" aria-hidden="true" />
        </Link>
      </motion.div>
    </div>
  );
};

export default HeroCopy;
