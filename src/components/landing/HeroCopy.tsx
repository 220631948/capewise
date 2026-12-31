/**
 * ============================================================
 * FILE: src/components/landing/HeroCopy.tsx
 * PURPOSE:
 *   The single source of truth for the landing hero narrative: the locked
 *   headline, the value-proposition subtitle, a lightweight inline ERF and
 *   Cape Town suburb search form, and the two conversion CTAs.
 *   Every claim below is bounded by what the code actually does.
 *
 * RESPONSIBILITIES:
 *   - Render the locked H1 "Cape Town, mapped." with gradient accent span
 *   - Render a value-proposition subtitle that names only verified behaviour
 *   - Render a lightweight inline search form with debounced (>=300ms)
 *     suburb suggestions via GET /api/suburbs?search=..., street-address
 *     suggestions via GET /api/commercial/lookup/address?q=... (for >=3 chars),
 *     and bounded submit-time /api/suburbs fallback for fast-typed suburbs,
 *     routing submissions to /app/map?erf=..., /app/areas/:areaId, or /app/map?address=...
 *   - Render the primary CTA to the map and the secondary CTA to /sources
 *   - Gate intro animation on prefers-reduced-motion
 *   - Keep decorative text layers pointer-transparent so the hero canvas stays draggable
 *
 * ARCHITECTURE ROLE:
 *   Mounted by SceneOverlays inside its left narrative panel; inherits that
 *   panel's width and padding, so it must not impose its own centred container.
 *   Stays strictly free of heavy map, workspace, or Radix imports to preserve
 *   the eager landing bundle gzip budget.
 *
 * KEY ELEMENTS:
 *   - HeroAddressMatch (exported street-address suggestion type)
 *   - classifyHeroSearchQuery (exported pure routing helper)
 *   - HeroCopy (exported functional React component, no props)
 *
 * DEPENDENCIES:
 *   - react (React.FC, useState, useEffect, useRef, useId)
 *   - motion/react (motion, useReducedMotion)
 *   - react-router (Link, useNavigate)
 *   - lucide-react (ArrowRight, Search)
 *   - @/utils/areaSlug (toAreaSlug)
 *
 * DATA FLOW:
 *   Input:   user search query; parallel debounced GET /api/suburbs?search=...
 *            and GET /api/commercial/lookup/address?q=... results (plus bounded
 *            submit-time /api/suburbs fallback for fast-typed suburbs)
 *   Output:  route navigation to /app/map?erf=..., /app/areas/:areaId, or
 *            /app/map?address=... (with optional addressMatch navigation state)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Merged origin/master submit-time suburb lookup fallback with
 *     parallel CoCT street-address autocomplete and /app/map?address=... routing.
 *   - 2026-12-30: Added parallel debounced CoCT street-address autocomplete via
 *     GET /api/commercial/lookup/address?q=... (>=3 chars) using Promise.allSettled,
 *     rendered suburb and street options in the WAI-ARIA listbox, and routed
 *     street queries to /app/map?address=... with selected addressMatch state.
 *   - 2026-12-28: Added lightweight inline hero search form with 300ms debounced
 *     suburb autocomplete and classifyHeroSearchQuery routing helper without
 *     introducing heavy map, workspace, or Radix imports.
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
 *   - Light-on-dark copy only; never raw hex, only semantic surface-/primary- tokens.
 *   - Keep >=44px interactive targets and the outline focus-visible convention.
 *   - Raw <input> must keep border-border-control and placeholder:text-fg-placeholder.
 *   - Never import map, workspace, or Radix modules here (landing gzip budget).
 * ============================================================
 */

import React, { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Link, useNavigate } from "react-router";
import { ArrowRight, Search } from "lucide-react";
import { toAreaSlug } from "@/utils/areaSlug";

interface SuburbSuggestion {
  suburb: string;
  propertyCount?: number;
}

export interface HeroAddressMatch {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoning?: string;
  extentM2?: number | null;
  coordinates?: [number, number] | null;
  source?: string;
}

type HeroSuggestionItem =
  | { kind: "suburb"; suburb: string; propertyCount?: number }
  | { kind: "address"; match: HeroAddressMatch };

const ERF_QUERY_PATTERN = /^(?:erf\s*#?\s*)?(\d{1,7}(?:[-/]\d{1,4})?)$/i;
const HERO_SEARCH_DEBOUNCE_MS = 300;
const HERO_SUBMIT_LOOKUP_TIMEOUT_MS = 1500;
const MIN_ADDRESS_LOOKUP_LENGTH = 3;

/**
 * Classifies a hero search query into its destination route:
 * - Exact/selected suburb match -> /app/areas/:areaId
 * - Empty query -> /app/map
 * - ERF number (e.g. "104958", "ERF 104958", "104958-1") -> /app/map?erf=...
 * - Street or general address query -> /app/map?address=...
 */
export function classifyHeroSearchQuery(
  rawQuery: string,
  matchedSuburb?: string | null,
): string {
  const trimmed = rawQuery.trim();
  if (matchedSuburb && matchedSuburb.trim().length > 0) {
    return `/app/areas/${toAreaSlug(matchedSuburb.trim())}`;
  }
  if (!trimmed) {
    return "/app/map";
  }
  const erfMatch = ERF_QUERY_PATTERN.exec(trimmed);
  if (erfMatch) {
    return `/app/map?erf=${encodeURIComponent(erfMatch[1])}`;
  }
  return `/app/map?address=${encodeURIComponent(trimmed)}`;
}

function findExactSuburbMatch(
  items: readonly SuburbSuggestion[],
  queryText: string,
): string | null {
  const target = queryText.trim().toLowerCase();
  if (!target) return null;
  const matched = items.find((item) => item.suburb.trim().toLowerCase() === target);
  return matched ? matched.suburb : null;
}

export const HeroCopy: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastFetchedQueryRef = useRef<string>("");
  const submitAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<HeroSuggestionItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      submitAbortRef.current?.abort();
      submitAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || ERF_QUERY_PATTERN.test(trimmed)) {
      lastFetchedQueryRef.current = "";
      setSuggestions([]);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const fetchSuburbs = async (): Promise<SuburbSuggestion[]> => {
        const res = await fetch(
          `/api/suburbs?search=${encodeURIComponent(trimmed)}&pageSize=6`,
          { signal: controller.signal },
        );
        if (!res.ok) return [];
        const data = (await res.json()) as { suburbs?: SuburbSuggestion[] };
        return Array.isArray(data.suburbs) ? data.suburbs.slice(0, 6) : [];
      };

      const fetchAddresses = async (): Promise<HeroAddressMatch[]> => {
        if (trimmed.length < MIN_ADDRESS_LOOKUP_LENGTH) {
          return [];
        }
        const res = await fetch(
          `/api/commercial/lookup/address?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal },
        );
        if (!res.ok) return [];
        const data = (await res.json()) as { results?: HeroAddressMatch[] };
        return Array.isArray(data.results)
          ? data.results
              .filter((item): item is HeroAddressMatch => Boolean(item && typeof item.address === "string"))
              .slice(0, 6)
          : [];
      };

      const [suburbResult, addressResult] = await Promise.allSettled([
        fetchSuburbs(),
        fetchAddresses(),
      ]);

      if (controller.signal.aborted) {
        return;
      }

      if (suburbResult.status === "fulfilled") {
        lastFetchedQueryRef.current = trimmed.toLowerCase();
      } else {
        lastFetchedQueryRef.current = "";
      }

      const suburbItems: HeroSuggestionItem[] =
        suburbResult.status === "fulfilled"
          ? suburbResult.value.map((item) => ({
              kind: "suburb",
              suburb: item.suburb,
              propertyCount: item.propertyCount,
            }))
          : [];

      const addressItems: HeroSuggestionItem[] =
        addressResult.status === "fulfilled"
          ? addressResult.value.map((match) => ({
              kind: "address",
              match,
            }))
          : [];

      setSuggestions([...suburbItems, ...addressItems]);
      setActiveIndex(-1);
    }, HERO_SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleSelectSuburb = (suburbName: string) => {
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    setIsOpen(false);
    setQuery(suburbName);
    navigate(classifyHeroSearchQuery(suburbName, suburbName));
  };

  const handleSelectAddress = (match: HeroAddressMatch) => {
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    const targetQuery = (match.address || `Erf ${match.erfNumber}, ${match.suburb}`).trim();
    setIsOpen(false);
    setQuery(targetQuery);
    navigate(`/app/map?address=${encodeURIComponent(targetQuery)}`, {
      state: { addressMatch: match },
    });
  };

  const handleSelectSuggestion = (item: HeroSuggestionItem) => {
    if (item.kind === "suburb") {
      handleSelectSuburb(item.suburb);
    } else {
      handleSelectAddress(item.match);
    }
  };

  const handleSubmit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (activeIndex >= 0 && activeIndex < suggestions.length) {
      handleSelectSuggestion(suggestions[activeIndex]);
      return;
    }

    setIsOpen(false);

    if (!trimmed || ERF_QUERY_PATTERN.test(trimmed)) {
      navigate(classifyHeroSearchQuery(trimmed));
      return;
    }

    const exactSuburb = suggestions.find(
      (item): item is Extract<HeroSuggestionItem, { kind: "suburb" }> =>
        item.kind === "suburb" && item.suburb.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (exactSuburb) {
      navigate(classifyHeroSearchQuery(trimmed, exactSuburb.suburb));
      return;
    }

    const exactAddress = suggestions.find(
      (item): item is Extract<HeroSuggestionItem, { kind: "address" }> =>
        item.kind === "address" && item.match.address.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (exactAddress) {
      handleSelectAddress(exactAddress.match);
      return;
    }

    let matchedSuburb: string | null = null;

    // Bounded submit-time suburb lookup when the user submits before the
    // 300ms autocomplete debounce resolves (or when suggestions are empty/stale).
    if (
      trimmed.length >= 2 &&
      (suggestions.length === 0 || lastFetchedQueryRef.current !== trimmed.toLowerCase())
    ) {
      submitAbortRef.current?.abort();
      const controller = new AbortController();
      submitAbortRef.current = controller;

      const timeoutId = window.setTimeout(() => {
        controller.abort();
      }, HERO_SUBMIT_LOOKUP_TIMEOUT_MS);

      try {
        const res = await fetch(
          `/api/suburbs?search=${encodeURIComponent(trimmed)}&pageSize=6`,
          { signal: controller.signal },
        );
        if (res.ok) {
          const data = (await res.json()) as { suburbs?: SuburbSuggestion[] };
          const items = Array.isArray(data.suburbs) ? data.suburbs.slice(0, 6) : [];
          matchedSuburb = findExactSuburbMatch(items, trimmed);
        }
      } catch {
        // Timeout, abort, or network error falls through cleanly to /app/map?address=...
      } finally {
        window.clearTimeout(timeoutId);
      }

      if (!isMountedRef.current || submitAbortRef.current !== controller) {
        return;
      }
      submitAbortRef.current = null;
    }

    navigate(classifyHeroSearchQuery(trimmed, matchedSuburb));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen || suggestions.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (event.key === "Escape") {
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const showDropdown = isOpen && suggestions.length > 0;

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

      {/* Inline ERF / Cape Town suburb / street address search */}
      <motion.div
        ref={containerRef}
        initial={reduceMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.25, duration: 0.5 }}
        className="pointer-events-auto relative mb-5 w-full max-w-xl"
      >
        <form
          role="search"
          aria-label="Search Cape Town erf, suburb, or street"
          onSubmit={handleSubmit}
          className="flex w-full items-stretch gap-2"
        >
          <label htmlFor={inputId} className="sr-only">
            Search by ERF number, Cape Town suburb, or street address
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-300"
              aria-hidden="true"
            />
            <input
              id={inputId}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setIsOpen(true);
              }}
              onFocus={() => setIsOpen(true)}
              onKeyDown={handleKeyDown}
              placeholder="Search ERF, suburb (e.g. Claremont), or street..."
              autoComplete="off"
              role="combobox"
              aria-expanded={showDropdown}
              aria-controls={showDropdown ? listboxId : undefined}
              aria-activedescendant={
                showDropdown && activeIndex >= 0
                  ? `${listboxId}-option-${activeIndex}`
                  : undefined
              }
              aria-autocomplete="list"
              className="min-h-[48px] w-full rounded-xl border border-border-control bg-surface-900/85 pl-10 pr-4 text-sm text-white placeholder:text-fg-placeholder shadow-lg backdrop-blur-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:text-base"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl bg-primary-600 px-5 text-sm font-bold text-white shadow-lg shadow-primary-600/25 transition-colors hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Search
          </button>
        </form>

        {showDropdown && (
          <ul
            id={listboxId}
            role="listbox"
            aria-label="Matching Cape Town suburbs and street addresses"
            className="absolute left-0 right-0 top-full z-30 mt-2 max-h-72 overflow-y-auto rounded-xl border border-surface-700 bg-surface-900/95 py-1 shadow-2xl backdrop-blur-md"
          >
            {suggestions.map((item, idx) => {
              const optionKey =
                item.kind === "suburb"
                  ? `suburb:${item.suburb}`
                  : `address:${item.match.sg26Code || item.match.erfNumber || item.match.address}:${idx}`;
              const optionClass = `flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition-colors ${
                idx === activeIndex
                  ? "bg-primary-600/30 text-white"
                  : "text-surface-100 hover:bg-surface-800"
              }`;

              return (
                <li
                  key={optionKey}
                  id={`${listboxId}-option-${idx}`}
                  role="option"
                  aria-selected={idx === activeIndex}
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectSuggestion(item)}
                    className={optionClass}
                  >
                    {item.kind === "suburb" ? (
                      <>
                        <span className="min-w-0 font-medium whitespace-normal break-words">
                          {item.suburb}
                        </span>
                        <span className="shrink-0 text-xs text-surface-300">
                          Suburb profile
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="flex min-w-0 flex-col">
                          <span className="font-medium whitespace-normal break-words">
                            {item.match.address || `Erf ${item.match.erfNumber}`}
                          </span>
                          <span className="text-xs text-white/80 whitespace-normal break-words">
                            {[
                              item.match.erfNumber ? `Erf ${item.match.erfNumber}` : null,
                              item.match.suburb || null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-primary-300">
                          Street parcel
                        </span>
                      </>
                    )}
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
        className="pointer-events-auto flex w-full flex-col items-start gap-3.5 sm:flex-row sm:items-center"
      >
        <Link
          to="/app/map"
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border-0 bg-primary-600 px-7 py-3.5 text-base font-bold text-white shadow-xl shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:w-auto"
        >
          Search a parcel on the live map <ArrowRight className="ml-2 inline h-4 w-4" aria-hidden="true" />
        </Link>
        <Link
          to="/sources"
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-surface-50/25 px-7 py-3.5 text-base font-semibold text-surface-100 transition-transform hover:scale-105 hover:border-surface-50/50 hover:bg-surface-800/60 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:w-auto"
        >
          Data Catalog & Provenance{" "}
          <ArrowRight className="ml-1.5 inline h-4 w-4" aria-hidden="true" />
        </Link>
      </motion.div>
    </div>
  );
};

export default HeroCopy;
