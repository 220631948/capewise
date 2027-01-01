/**
 * ============================================================
 * FILE: src/components/landing/HeroCopy.tsx
 * PURPOSE:
 *   The single source of truth for the landing hero narrative: the locked
 *   headline, the value-proposition subtitle, a lightweight inline ERF,
 *   suburb, and street-address search form, and the two conversion CTAs.
 *   Every claim below is bounded by what the code actually does.
 *
 * RESPONSIBILITIES:
 *   - Render the locked H1 "Cape Town, mapped." with gradient accent span
 *   - Render a value-proposition subtitle that names only verified behaviour
 *   - Render a lightweight inline search form with debounced (>=300ms) parallel
 *     suburb (GET /api/suburbs?search=...) and street-address
 *     (GET /api/commercial/lookup/address?q=...) suggestions grouped in an
 *     accessible combobox listbox, plus inline submit resolution to
 *     /app/map?erf=... or /app/areas/:areaId (never /app/map?location=...)
 *   - Render accessible inline status/alert feedback on zero matches or HTTP 503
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
 *   - classifyHeroSearchQuery (exported pure routing helper)
 *   - HeroCopy (exported functional React component, no props)
 *
 * DEPENDENCIES:
 *   - react (React.FC, useState, useEffect, useRef, useId)
 *   - motion/react (motion, useReducedMotion)
 *   - react-router (Link, useNavigate)
 *   - lucide-react (AlertCircle, ArrowRight, MapPin, Search)
 *   - @/utils/areaSlug (toAreaSlug)
 *
 * DATA FLOW:
 *   Input:   user search query; debounced & submit-time GET /api/suburbs?search=...
 *            and GET /api/commercial/lookup/address?q=... results
 *   Output:  route navigation to /app/map?erf=... or /app/areas/:areaId, or inline
 *            candidate disambiguation / accessible status feedback
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Merged upstream inline hero submit resolution (#1881) with
 *     grouped Street addresses / Suburbs combobox headings and Erf/suburb labels
 *     while preserving /app/map?q=... resolution in MapPage.tsx.
 *   - 2026-12-30: Wired aria-activedescendant and unique option IDs, flattened
 *     <li role="option"> markup (removing nested buttons), added onBlur
 *     dismissal via listboxRef, and added a persistent sr-only role="status"
 *     live region for debounced suburb and street-address suggestions.
 *   - 2026-12-30: Added parallel street-address autocomplete and inline submit
 *     resolution via GET /api/commercial/lookup/address?q=... so street queries
 *     resolve directly to /app/map?erf=<erfNumber> or show inline disambiguation/
 *     status feedback instead of falling through to /app/map?location=...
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
 *   - Light-on-dark copy only; never raw hex, only semantic tokens.
 *   - Keep >=44px interactive targets and the outline focus-visible convention.
 *   - Raw <input> must keep border-border-control and placeholder:text-fg-placeholder.
 *   - Never import map, workspace, or Radix modules here (landing gzip budget).
 * ============================================================
 */

import React, { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Link, useNavigate } from "react-router";
import { AlertCircle, ArrowRight, MapPin, Search } from "lucide-react";
import { toAreaSlug } from "@/utils/areaSlug";

interface SuburbSuggestion {
  suburb: string;
  propertyCount?: number;
}

interface AddressLookupResult {
  sg26Code?: string;
  erfNumber?: string;
  suburb?: string;
  address?: string;
}

type HeroSuggestion =
  | {
      kind: "address";
      key: string;
      erfNumber: string;
      address: string;
      suburb: string;
    }
  | {
      kind: "suburb";
      key: string;
      suburb: string;
      propertyCount?: number;
    };

interface HeroSearchStatus {
  kind: "error" | "empty";
  message: string;
}

const ERF_QUERY_PATTERN = /^(?:erf\s*#?\s*)?(\d{1,7}(?:[-/]\d{1,4})?)$/i;
const HERO_SEARCH_DEBOUNCE_MS = 300;
const MIN_SUBURB_QUERY_LENGTH = 2;
const MIN_ADDRESS_QUERY_LENGTH = 3;
const MAX_ADDRESS_QUERY_LENGTH = 120;
const MAX_SUGGESTIONS_PER_KIND = 6;

function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "AbortError"
  );
}

function normalizeAddressSuggestions(
  rawResults: AddressLookupResult[] | undefined,
): Array<Extract<HeroSuggestion, { kind: "address" }>> {
  if (!Array.isArray(rawResults)) {
    return [];
  }
  const seenErfs = new Set<string>();
  const normalized: Array<Extract<HeroSuggestion, { kind: "address" }>> = [];
  for (const item of rawResults) {
    const erfNumber = typeof item?.erfNumber === "string" ? item.erfNumber.trim() : "";
    if (!erfNumber || seenErfs.has(erfNumber)) {
      continue;
    }
    seenErfs.add(erfNumber);
    const suburb = typeof item?.suburb === "string" ? item.suburb.trim() : "";
    const address =
      typeof item?.address === "string" && item.address.trim().length > 0
        ? item.address.trim()
        : suburb
          ? `Erf ${erfNumber}, ${suburb}`
          : `Erf ${erfNumber}`;
    normalized.push({
      kind: "address",
      key: `address:${item?.sg26Code?.trim() || erfNumber}`,
      erfNumber,
      address,
      suburb,
    });
    if (normalized.length >= MAX_SUGGESTIONS_PER_KIND) {
      break;
    }
  }
  return normalized;
}

function normalizeSuburbSuggestions(
  rawSuburbs: SuburbSuggestion[] | undefined,
): Array<Extract<HeroSuggestion, { kind: "suburb" }>> {
  if (!Array.isArray(rawSuburbs)) {
    return [];
  }
  const seenSuburbs = new Set<string>();
  const normalized: Array<Extract<HeroSuggestion, { kind: "suburb" }>> = [];
  for (const item of rawSuburbs) {
    const suburb = typeof item?.suburb === "string" ? item.suburb.trim() : "";
    const lowered = suburb.toLowerCase();
    if (!suburb || seenSuburbs.has(lowered)) {
      continue;
    }
    seenSuburbs.add(lowered);
    normalized.push({
      kind: "suburb",
      key: `suburb:${lowered}`,
      suburb,
      propertyCount: item.propertyCount,
    });
    if (normalized.length >= MAX_SUGGESTIONS_PER_KIND) {
      break;
    }
  }
  return normalized;
}

async function fetchHeroSearchCandidates(
  trimmed: string,
  signal: AbortSignal,
): Promise<{
  addresses: Array<Extract<HeroSuggestion, { kind: "address" }>>;
  suburbs: Array<Extract<HeroSuggestion, { kind: "suburb" }>>;
  addressUnavailable: boolean;
  hadError: boolean;
}> {
  const fetchSuburbs = async (): Promise<{
    items: Array<Extract<HeroSuggestion, { kind: "suburb" }>>;
    failed: boolean;
  }> => {
    try {
      const res = await fetch(
        `/api/suburbs?search=${encodeURIComponent(trimmed)}&pageSize=${MAX_SUGGESTIONS_PER_KIND}`,
        { signal },
      );
      if (!res.ok) {
        return { items: [], failed: true };
      }
      const data = (await res.json()) as { suburbs?: SuburbSuggestion[] };
      return { items: normalizeSuburbSuggestions(data?.suburbs), failed: false };
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      return { items: [], failed: true };
    }
  };

  const fetchAddresses = async (): Promise<{
    items: Array<Extract<HeroSuggestion, { kind: "address" }>>;
    unavailable: boolean;
    failed: boolean;
  }> => {
    if (
      trimmed.length < MIN_ADDRESS_QUERY_LENGTH ||
      trimmed.length > MAX_ADDRESS_QUERY_LENGTH
    ) {
      return { items: [], unavailable: false, failed: false };
    }
    try {
      const res = await fetch(
        `/api/commercial/lookup/address?q=${encodeURIComponent(trimmed)}`,
        { signal },
      );
      if (res.status === 503) {
        return { items: [], unavailable: true, failed: true };
      }
      if (!res.ok) {
        return { items: [], unavailable: false, failed: true };
      }
      const data = (await res.json()) as { results?: AddressLookupResult[] };
      return { items: normalizeAddressSuggestions(data?.results), unavailable: false, failed: false };
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      return { items: [], unavailable: true, failed: true };
    }
  };

  const [suburbOutcome, addressOutcome] = await Promise.all([fetchSuburbs(), fetchAddresses()]);
  return {
    addresses: addressOutcome.items,
    suburbs: suburbOutcome.items,
    addressUnavailable: addressOutcome.unavailable,
    hadError:
      suburbOutcome.failed &&
      (trimmed.length < MIN_ADDRESS_QUERY_LENGTH ||
        trimmed.length > MAX_ADDRESS_QUERY_LENGTH ||
        addressOutcome.failed),
  };
}

/**
 * Classifies a hero search query into its destination route when it can be
 * resolved deterministically without an inline address lookup:
 * - Matched ERF number -> /app/map?erf=...
 * - Exact/selected suburb match -> /app/areas/:areaId
 * - Empty query -> /app/map
 * - Direct ERF number (e.g. "104958", "ERF 104958", "104958-1") -> /app/map?erf=...
 * - Unresolved street or free-text query -> null (must resolve inline before navigating)
 */
export function classifyHeroSearchQuery(
  rawQuery: string,
  matchedSuburb?: string | null,
  matchedErf?: string | null,
): string | null {
  if (matchedErf && matchedErf.trim().length > 0) {
    return `/app/map?erf=${encodeURIComponent(matchedErf.trim())}`;
  }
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
  return null;
}

export const HeroCopy: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLUListElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const autocompleteAbortRef = useRef<AbortController | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<HeroSuggestion[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [statusMessage, setStatusMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<HeroSearchStatus | null>(null);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      autocompleteAbortRef.current?.abort();
      submitAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < MIN_SUBURB_QUERY_LENGTH || ERF_QUERY_PATTERN.test(trimmed)) {
      autocompleteAbortRef.current?.abort();
      setSuggestions([]);
      setActiveIndex(-1);
      setStatusMessage("");
      return;
    }

    const controller = new AbortController();
    autocompleteAbortRef.current?.abort();
    autocompleteAbortRef.current = controller;

    const timer = window.setTimeout(async () => {
      try {
        const { addresses, suburbs, hadError } = await fetchHeroSearchCandidates(
          trimmed,
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        const combined = [...addresses, ...suburbs];
        setSuggestions(combined);
        setActiveIndex(-1);
        if (combined.length > 0) {
          setStatusMessage(
            `${combined.length} matching ${combined.length === 1 ? "suggestion" : "suggestions"} available. Use arrow keys to navigate.`,
          );
        } else if (hadError) {
          setStatusMessage("Unable to load suggestions right now.");
        } else {
          setStatusMessage(
            `No matching suggestions found for "${trimmed}". Press Search to look up.`,
          );
        }
      } catch (err) {
        if (!isAbortError(err) && !controller.signal.aborted) {
          setSuggestions([]);
          setActiveIndex(-1);
          setStatusMessage("Unable to load suggestions right now.");
        }
      }
    }, HERO_SEARCH_DEBOUNCE_MS);
    debounceTimerRef.current = timer;

    return () => {
      window.clearTimeout(timer);
      if (debounceTimerRef.current === timer) {
        debounceTimerRef.current = null;
      }
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (!nextTarget || !listboxRef.current?.contains(nextTarget)) {
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const handleSelectSuggestion = (item: HeroSuggestion) => {
    submitAbortRef.current?.abort();
    setIsSubmitting(false);
    setStatusFeedback(null);
    setIsOpen(false);
    setActiveIndex(-1);

    if (item.kind === "address") {
      setQuery(item.address);
      const target = classifyHeroSearchQuery(item.address, null, item.erfNumber);
      if (target) {
        navigate(target);
      }
      return;
    }

    setQuery(item.suburb);
    const target = classifyHeroSearchQuery(item.suburb, item.suburb);
    if (target) {
      navigate(target);
    }
  };

  const handleSubmit = async (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    setStatusFeedback(null);
    const trimmed = query.trim();

    if (activeIndex >= 0 && activeIndex < suggestions.length) {
      handleSelectSuggestion(suggestions[activeIndex]);
      return;
    }

    const directRoute = classifyHeroSearchQuery(trimmed);
    if (directRoute) {
      setIsOpen(false);
      navigate(directRoute);
      return;
    }

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    autocompleteAbortRef.current?.abort();

    const controller = new AbortController();
    submitAbortRef.current?.abort();
    submitAbortRef.current = controller;
    setIsSubmitting(true);

    try {
      const { addresses, suburbs, addressUnavailable } = await fetchHeroSearchCandidates(
        trimmed,
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }

      if (addresses.length === 1) {
        const target = classifyHeroSearchQuery(trimmed, null, addresses[0].erfNumber);
        setIsOpen(false);
        if (target) {
          navigate(target);
        }
        return;
      }

      if (addresses.length > 1) {
        setSuggestions([...addresses, ...suburbs]);
        setActiveIndex(-1);
        setIsOpen(true);
        return;
      }

      const exactSuburb = suburbs.find(
        (item) => item.suburb.toLowerCase() === trimmed.toLowerCase(),
      );
      if (exactSuburb) {
        const target = classifyHeroSearchQuery(trimmed, exactSuburb.suburb);
        setIsOpen(false);
        if (target) {
          navigate(target);
        }
        return;
      }

      if (addressUnavailable) {
        setSuggestions(suburbs);
        setActiveIndex(-1);
        setIsOpen(suburbs.length > 0);
        setStatusFeedback({
          kind: "error",
          message:
            "City of Cape Town address lookup is temporarily unavailable. Try an ERF number or suburb, or explore directly on the map.",
        });
        return;
      }

      if (suburbs.length > 0) {
        setSuggestions(suburbs);
        setActiveIndex(-1);
        setIsOpen(true);
        return;
      }

      setSuggestions([]);
      setIsOpen(false);
      setStatusFeedback({
        kind: "empty",
        message: `No matching Cape Town street address or suburb was found for "${trimmed}". Try a full street address, suburb name, or ERF number.`,
      });
    } catch (err) {
      if (!isAbortError(err) && !controller.signal.aborted) {
        setIsOpen(false);
        setStatusFeedback({
          kind: "error",
          message:
            "City of Cape Town address lookup is temporarily unavailable. Try an ERF number or suburb, or explore directly on the map.",
        });
      }
    } finally {
      if (submitAbortRef.current === controller) {
        submitAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setIsSubmitting(false);
      }
    }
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

  const addressSuggestions = suggestions.filter(
    (item): item is Extract<HeroSuggestion, { kind: "address" }> => item.kind === "address",
  );
  const suburbSuggestions = suggestions.filter(
    (item): item is Extract<HeroSuggestion, { kind: "suburb" }> => item.kind === "suburb",
  );
  const showDropdown = isOpen && suggestions.length > 0;
  const activeOptionId =
    showDropdown && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined;
  const groupHeadingClass =
    "px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-fg-placeholder";
  const getOptionClass = (isActive: boolean) =>
    `flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition-colors ${
      isActive ? "bg-primary-600/30 text-fg-primary" : "text-fg-primary hover:bg-muted"
    }`;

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

      {/* Inline parcel / suburb / street search */}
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
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-secondary"
              aria-hidden="true"
            />
            <input
              id={inputId}
              type="search"
              value={query}
              onChange={(e) => {
                submitAbortRef.current?.abort();
                setIsSubmitting(false);
                setStatusFeedback(null);
                setQuery(e.target.value);
                setIsOpen(true);
              }}
              onFocus={() => setIsOpen(true)}
              onBlur={handleBlur}
              onKeyDown={handleKeyDown}
              placeholder="Search ERF, suburb (e.g. Claremont), or street..."
              autoComplete="off"
              role="combobox"
              aria-expanded={showDropdown}
              aria-controls={showDropdown ? listboxId : undefined}
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              className="min-h-[48px] w-full rounded-xl border border-border-control bg-elevated/90 pl-10 pr-4 text-sm text-fg-primary placeholder:text-fg-placeholder shadow-lg backdrop-blur-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:text-base"
            />
          </div>
          <button
            type="submit"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl bg-primary-600 px-5 text-sm font-bold text-white shadow-lg shadow-primary-600/25 transition-colors hover:bg-primary-500 disabled:cursor-not-allowed disabled:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {isSubmitting ? "Searching..." : "Search"}
          </button>
        </form>

        {showDropdown && (
          <ul
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            aria-label="Matching Cape Town suburbs and street addresses"
            className="absolute left-0 right-0 top-full z-30 mt-2 max-h-80 overflow-y-auto rounded-xl border border-border-control bg-elevated/95 py-1 shadow-2xl backdrop-blur-md"
          >
            {addressSuggestions.length > 0 && (
              <li role="presentation" className={groupHeadingClass}>
                Street addresses
              </li>
            )}
            {addressSuggestions.map((item, idx) => {
              const erfSuburbLabel = item.suburb
                ? `Erf ${item.erfNumber}, ${item.suburb}`
                : `Erf ${item.erfNumber}`;
              return (
                <li
                  key={item.key}
                  id={`${listboxId}-option-${idx}`}
                  role="option"
                  aria-selected={idx === activeIndex}
                  tabIndex={-1}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectSuggestion(item);
                  }}
                  className={getOptionClass(idx === activeIndex)}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <MapPin
                      className="h-4 w-4 shrink-0 text-primary-300"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 whitespace-normal break-words font-medium">
                      {item.address}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-fg-secondary">
                    {erfSuburbLabel}
                  </span>
                </li>
              );
            })}

            {suburbSuggestions.length > 0 && (
              <li
                role="presentation"
                className={`${groupHeadingClass}${
                  addressSuggestions.length > 0 ? " mt-1 border-t border-border-control/40" : ""
                }`}
              >
                Suburbs
              </li>
            )}
            {suburbSuggestions.map((item, idx) => {
              const flatIndex = addressSuggestions.length + idx;
              return (
                <li
                  key={item.key}
                  id={`${listboxId}-option-${flatIndex}`}
                  role="option"
                  aria-selected={flatIndex === activeIndex}
                  tabIndex={-1}
                  onMouseEnter={() => setActiveIndex(flatIndex)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectSuggestion(item);
                  }}
                  className={getOptionClass(flatIndex === activeIndex)}
                >
                  <span className="min-w-0 whitespace-normal break-words font-medium">
                    {item.suburb}
                  </span>
                  <span className="shrink-0 text-xs text-fg-secondary">
                    Suburb profile
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {statusFeedback && (
          <div
            role={statusFeedback.kind === "error" ? "alert" : "status"}
            className={`mt-2.5 flex flex-col gap-1.5 rounded-xl border bg-elevated/95 px-4 py-3 text-sm shadow-lg backdrop-blur-md ${
              statusFeedback.kind === "error"
                ? "border-state-error-border text-state-error"
                : "border-state-warning-border text-state-warning"
            }`}
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 whitespace-normal break-words leading-snug">
                {statusFeedback.message}
              </p>
            </div>
            <div>
              <Link
                to="/app/map"
                className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-primary-300 underline underline-offset-2 hover:text-primary-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Browse the live map
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        )}

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {statusFeedback ? "" : statusMessage}
        </div>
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
