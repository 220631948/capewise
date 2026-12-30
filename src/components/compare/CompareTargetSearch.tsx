/**
 * ============================================================
 * FILE: src/components/compare/CompareTargetSearch.tsx
 * PURPOSE:
 *   Reusable inline parcel and Cape Town suburb search combobox for
 *   ComparePage (empty state and Add Item slot) and CompareTray
 *   (quick-add popover). Allows analysts to search, inspect provenance,
 *   and append comparison targets without leaving their active workflow.
 *
 * RESPONSIBILITIES:
 *   - Orchestrate parcel/ERF search via useOmniSearchController (reusing
 *     the single @/lib/algolia client, /api/search proxy, Tier 2 cadastre,
 *     and supplemental useErfSearch with shared AbortController + generation
 *     guards).
 *   - Orchestrate Cape Town suburb search via GET /api/suburbs with an
 *     independent AbortController + monotonic generation guard and fallback
 *     to searchMunicipalAreas.
 *   - Normalize selected parcel hits to CompareItem (`type: 'parcel'`) and
 *     selected suburb hits to CompareItem (`type: 'area'`), delegating all
 *     writes to CompareContext.addToCompare (which strips bulky geometry and
 *     triggers automatic live hydration).
 *   - Mark items already in CompareContext as Added and enforce
 *     MAX_COMPARE_ITEMS from CompareContext without hardcoding the cap.
 *   - Render ConfidenceBadge and provenance labels next to every hit.
 *   - Implement WAI-ARIA 1.2 combobox semantics (role="combobox",
 *     aria-autocomplete="list", aria-expanded, aria-controls,
 *     aria-activedescendant, listbox/group/option, polite role="status"
 *     live region) and >=44px touch targets on result rows.
 *
 * ARCHITECTURE ROLE:
 *   Shared compare target picker consumed by ComparePage and CompareTray.
 *   Avoids importing OmniSearchPalette or geminiService so CompareTray
 *   never pulls AI/heavy chunks into AppLayout or MapPage graphs.
 *
 * KEY ELEMENTS:
 *   - CompareTargetSearch (exported React.FC)
 *   - normalizeParcelHitToCompareItem, normalizeSuburbHitToCompareItem
 *   - isTargetAlreadyComparing, resolveCompareHitConfidence
 *   - CompareTargetOption, CompareTargetSearchProps
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (useCompareState, MAX_COMPARE_ITEMS, CompareItem)
 *   - @/hooks/useOmniSearchController (useOmniSearchController, isAbortError, OmniSearchHit)
 *   - @/contexts/AuthContext, @/contexts/useProfile
 *   - @/utils/capeTownMunicipalSearch (searchMunicipalAreas)
 *   - @/utils/areaSlug (toAreaSlug, normalizeAreaSlug)
 *   - @/types/domain (isValidLngLat, assertValidLngLat, LngLatTuple)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/components/ui/ConfidenceBadge
 *
 * DATA FLOW:
 *   Input:
 *     User search query, CompareContext state, optional variant/popover callbacks
 *   Output:
 *     CompareContext.addToCompare(item) mutations and polite status announcements
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Migrated remaining legacy surface-* classes to semantic bg-muted/text-fg-secondary tokens.
 *   - 2026-12-28: Created reusable WAI-ARIA 1.2 inline compare search combobox
 *     for ComparePage and CompareTray.
 *
 * AI AGENT NOTES:
 *   - Never instantiate a second Algolia client; rely on useOmniSearchController.
 *   - Never hardcode 4; always read MAX_COMPARE_ITEMS from CompareContext.
 *   - Use semantic tokens from src/index.css only (no raw hex, slate/zinc/indigo/white/black).
 * ============================================================
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Search,
  Component,
  Map as MapIcon,
  Plus,
  Check,
  Loader2,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  useCompareState,
  MAX_COMPARE_ITEMS,
  type CompareItem,
} from '@/contexts/CompareContext';
import {
  useOmniSearchController,
  isAbortError,
  type OmniSearchHit,
  type OmniSearchControllerTestOverrides,
} from '@/hooks/useOmniSearchController';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { searchMunicipalAreas } from '@/utils/capeTownMunicipalSearch';
import { normalizeAreaSlug, toAreaSlug } from '@/utils/areaSlug';
import { isValidLngLat, assertValidLngLat, type LngLatTuple } from '@/types/domain';
import { DataConfidenceTier } from '@/types/confidence';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import type { SuburbListItem } from '@/types/suburb';
import { cn } from '@/lib/utils';

const DEFAULT_CAPE_TOWN_CENTER = {
  latitude: -33.9249,
  longitude: 18.4241,
} as const;

const DEFAULT_SUBURB_DEBOUNCE_MS = 300;
const MAX_PARCEL_OPTIONS = 6;
const MAX_SUBURB_OPTIONS = 5;

export interface CompareHitConfidence {
  tier: DataConfidenceTier;
  source: string;
}

export interface CompareTargetOption {
  key: string;
  kind: 'parcel' | 'area';
  compareItem: CompareItem;
  primaryLabel: string;
  secondaryLabel: string;
  metaLabel?: string;
  confidence: CompareHitConfidence;
}

export interface CompareTargetSearchTestOverrides {
  omniSearch?: OmniSearchControllerTestOverrides;
  fetchSuburbs?: (url: string, init?: RequestInit) => Promise<Response>;
  suburbDebounceMs?: number;
}

export interface CompareTargetSearchProps {
  /** Visual layout variant for empty state, matrix slot, or tray popover. */
  variant?: 'empty' | 'slot' | 'popover';
  /** Controls active search lifecycle (flipping false aborts in-flight requests). */
  isOpen?: boolean;
  /** Automatically focus the search input when mounted/opened. */
  focusOnOpen?: boolean;
  /** Optional custom placeholder text. */
  placeholder?: string;
  /** Optional accessible label for the combobox input. */
  ariaLabel?: string;
  /** Called after an item is successfully added to CompareContext. */
  onItemAdded?: (item: CompareItem) => void;
  /** Called when the user dismisses the combobox with Escape. */
  onClose?: () => void;
  /** Optional extra container classes. */
  className?: string;
  /** Deterministic provider/timing overrides for unit tests. */
  _testOverrides?: CompareTargetSearchTestOverrides;
}

interface SuburbSearchCandidate extends SuburbListItem {
  _isFallbackAreaIndex?: boolean;
}

function isDemoFixtureRecord(hit: Record<string, unknown>): boolean {
  const props = (hit.properties && typeof hit.properties === 'object'
    ? (hit.properties as Record<string, unknown>)
    : null);
  return Boolean(
    hit.recordProvenance === 'synthetic_seed' ||
    props?.recordProvenance === 'synthetic_seed' ||
    hit.status === 'demo' ||
    hit.status === 'synthetic' ||
    hit.provenance === 'DEMO_FIXTURE_CADASTRE' ||
    hit.isDemoFixture === true,
  );
}

function isCachedOfflineRecord(hit: Record<string, unknown>): boolean {
  if (isDemoFixtureRecord(hit)) return false;
  const props = (hit.properties && typeof hit.properties === 'object'
    ? (hit.properties as Record<string, unknown>)
    : null);
  return Boolean(
    hit._isInstantCadastre ||
    hit.isOffline ||
    hit.status === 'cached_offline' ||
    hit.provenance === 'offline_cadastre' ||
    hit.recordProvenance === 'live_synced_cache' ||
    props?.isOfflineCadastre ||
    props?.recordProvenance === 'live_synced_cache',
  );
}

/**
 * Resolves the data confidence tier and human-readable provenance source
 * for a parcel search hit.
 */
export function resolveCompareHitConfidence(
  hit: Record<string, unknown>,
): CompareHitConfidence {
  if (isDemoFixtureRecord(hit)) {
    return {
      tier: DataConfidenceTier.UNAVAILABLE,
      source: 'Demo Fixture',
    };
  }

  if (isCachedOfflineRecord(hit)) {
    return {
      tier: DataConfidenceTier.ESTIMATED,
      source: 'Cached CoCT Cadastre',
    };
  }

  const provenanceObj =
    hit.provenance && typeof hit.provenance === 'object'
      ? (hit.provenance as Record<string, unknown>)
      : null;

  const isLiveVerified = Boolean(
    hit.status === 'live' ||
    provenanceObj?.verificationStatus === 'verified-source-record' ||
    hit.sg26Code,
  );

  return {
    tier: isLiveVerified ? DataConfidenceTier.VERIFIED : DataConfidenceTier.ESTIMATED,
    source: isLiveVerified ? 'CoCT Cadastre' : 'Indexed Parcel',
  };
}

/**
 * Normalizes a parcel/ERF search hit into a slim `CompareItem` (`type: 'parcel'`)
 * without raw GeoJSON geometries.
 */
export function normalizeParcelHitToCompareItem(
  hit: Record<string, unknown>,
): CompareItem | null {
  const rawId =
    (typeof hit.id === 'string' && hit.id.trim()) ||
    (typeof hit.objectID === 'string' && hit.objectID.trim()) ||
    '';
  const erfNumber =
    typeof hit.erfNumber === 'string' && hit.erfNumber.trim()
      ? hit.erfNumber.trim()
      : typeof hit.erfNumber === 'number'
        ? String(hit.erfNumber)
        : '';

  const canonicalId = rawId || (erfNumber ? `cct-${erfNumber}` : '');
  if (!canonicalId) return null;

  const suburb =
    (typeof hit.suburb === 'string' && hit.suburb.trim()) ||
    (typeof hit.allotmentArea === 'string' && hit.allotmentArea.trim()) ||
    undefined;

  const address =
    (typeof hit.formattedAddress === 'string' && hit.formattedAddress.trim()) ||
    (typeof hit.address === 'string' && hit.address.trim()) ||
    (typeof hit.name === 'string' && hit.name.trim()) ||
    undefined;

  const title = erfNumber
    ? `Erf ${erfNumber}${suburb ? ` (${suburb})` : ''}`
    : address || canonicalId;

  const subtitle = address && address !== title ? address : suburb;

  const centerRaw = hit.center as { lng?: unknown; lat?: unknown } | undefined;
  const lng =
    typeof centerRaw?.lng === 'number'
      ? centerRaw.lng
      : typeof hit.lng === 'number'
        ? hit.lng
        : undefined;
  const lat =
    typeof centerRaw?.lat === 'number'
      ? centerRaw.lat
      : typeof hit.lat === 'number'
        ? hit.lat
        : undefined;
  const validCenter =
    typeof lng === 'number' && typeof lat === 'number' && isValidLngLat([lng, lat])
      ? { lng, lat }
      : undefined;

  const valuationZar =
    typeof hit.valuationZar === 'number'
      ? hit.valuationZar
      : typeof hit.lastValuation === 'number'
        ? hit.lastValuation
        : undefined;

  const extentM2 =
    typeof hit.extentM2 === 'number'
      ? hit.extentM2
      : typeof hit.extentSqm === 'number'
        ? hit.extentSqm
        : typeof hit.areaSqm === 'number'
          ? hit.areaSqm
          : undefined;

  const zoning =
    (typeof hit.zoning === 'string' && hit.zoning.trim()) ||
    (typeof hit.zoningDescription === 'string' && hit.zoningDescription.trim()) ||
    undefined;

  const municipality =
    (typeof hit.municipality === 'string' && hit.municipality.trim()) ||
    'City of Cape Town';

  const slimData: Record<string, unknown> = {
    ...(erfNumber ? { erfNumber } : {}),
    ...(address ? { address } : {}),
    ...(suburb ? { suburb, allotmentArea: suburb } : {}),
    municipality,
    ...(zoning ? { zoning } : {}),
    ...(valuationZar !== undefined ? { valuationZar, marketValuation: valuationZar } : {}),
    ...(extentM2 !== undefined ? { extentM2, areaSqm: extentM2 } : {}),
    ...(validCenter ? { center: validCenter } : {}),
  };

  return {
    id: canonicalId,
    type: 'parcel',
    title,
    ...(subtitle ? { subtitle } : {}),
    projectId: null,
    data: slimData,
  };
}

/**
 * Normalizes a Cape Town suburb record into a slim `CompareItem` (`type: 'area'`)
 * keyed by its canonical URL slug.
 */
export function normalizeSuburbHitToCompareItem(
  suburb: SuburbListItem,
): CompareItem | null {
  const name = typeof suburb.suburb === 'string' ? suburb.suburb.trim() : '';
  if (!name) return null;
  const slug = toAreaSlug(name);
  if (!slug) return null;

  const slimData: Record<string, unknown> = {
    suburb: name,
    municipality: 'City of Cape Town',
    ...(typeof suburb.medianValueZar === 'number'
      ? {
          medianValueZar: suburb.medianValueZar,
          marketValuation: suburb.medianValueZar,
          valuationZar: suburb.medianValueZar,
        }
      : {}),
    ...(typeof suburb.zarPerSqm === 'number' ? { zarPerSqm: suburb.zarPerSqm } : {}),
    ...(typeof suburb.propertyCount === 'number' ? { propertyCount: suburb.propertyCount } : {}),
    ...(typeof suburb.valueChangePct === 'number'
      ? { valueChangePct: suburb.valueChangePct }
      : {}),
    ...(suburb.provenanceBadge ? { provenanceBadge: suburb.provenanceBadge } : {}),
  };

  return {
    id: slug,
    type: 'area',
    title: name,
    subtitle: 'Cape Town Suburb',
    projectId: null,
    data: slimData,
  };
}

/**
 * Checks whether a candidate parcel or suburb is already in `compareItems`,
 * accounting for exact `isComparing(id)` matches as well as normalized
 * `cct-` parcel prefixes and area slugs.
 */
export function isTargetAlreadyComparing(
  candidate: CompareItem,
  compareItems: CompareItem[],
  isComparing: (id: string) => boolean,
): boolean {
  if (isComparing(candidate.id)) return true;

  if (candidate.type === 'parcel') {
    const candidateNormId = candidate.id.replace(/^cct-/i, '').toLowerCase();
    const candidateErf =
      typeof candidate.data?.erfNumber === 'string'
        ? candidate.data.erfNumber.trim().toLowerCase()
        : '';

    return compareItems.some((item) => {
      if (item.type !== 'parcel') return false;
      const itemNormId = item.id.replace(/^cct-/i, '').toLowerCase();
      if (itemNormId === candidateNormId) return true;
      if (candidateErf && itemNormId === candidateErf) return true;
      const itemErf =
        typeof item.data?.erfNumber === 'string'
          ? item.data.erfNumber.trim().toLowerCase()
          : '';
      return Boolean(candidateErf && itemErf && itemErf === candidateErf);
    });
  }

  if (candidate.type === 'area') {
    const candidateSlug = normalizeAreaSlug(candidate.id).toLowerCase();
    if (!candidateSlug) return false;
    return compareItems.some(
      (item) =>
        item.type === 'area' &&
        normalizeAreaSlug(item.id).toLowerCase() === candidateSlug,
    );
  }

  return false;
}

function formatCompactZar(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  if (value >= 1_000_000) {
    return `R${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `R${Math.round(value / 1_000)}k`;
  }
  return `R${Math.round(value)}`;
}

export const CompareTargetSearch: React.FC<CompareTargetSearchProps> = ({
  variant = 'slot',
  isOpen = true,
  focusOnOpen = false,
  placeholder,
  ariaLabel,
  onItemAdded,
  onClose,
  className,
  _testOverrides,
}) => {
  const { compareItems, addToCompare, isComparing } = useCompareState();
  const { user, claims } = useAuth();
  const { profile } = useProfile();

  const tenantId =
    (claims?.tenantId as string) ||
    (profile?.tenantId as string) ||
    ((user as unknown as { tenantId?: string } | null)?.tenantId ?? null);

  const [query, setQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [suburbHits, setSuburbHits] = useState<SuburbSearchCandidate[]>([]);
  const [isSuburbSearching, setIsSuburbSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectionAnnouncement, setSelectionAnnouncement] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const suburbGenerationRef = useRef(0);
  const suburbAbortRef = useRef<AbortController | null>(null);
  const suburbTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overridesRef = useRef(_testOverrides);
  overridesRef.current = _testOverrides;

  const baseId = useId();
  const inputId = `${baseId}-input`;
  const listboxId = `${baseId}-listbox`;
  const parcelsGroupId = `${baseId}-group-parcels`;
  const suburbsGroupId = `${baseId}-group-suburbs`;

  const [sessionToken] = useState<string>(() => {
    try {
      return crypto.randomUUID();
    } catch {
      return String(Date.now());
    }
  });

  const isAtCapacity = compareItems.length >= MAX_COMPARE_ITEMS;
  const trimmedQuery = query.trim();
  const isControllerActive = isOpen && isDropdownOpen && trimmedQuery.length > 0;

  useEffect(() => {
    if (focusOnOpen && isOpen) {
      inputRef.current?.focus();
    }
  }, [focusOnOpen, isOpen]);

  // Reset local state when closed (e.g. tray popover dismissed)
  useEffect(() => {
    if (!isOpen) {
      setIsDropdownOpen(false);
      setActiveIndex(0);
      setSuburbHits([]);
      setIsSuburbSearching(false);
      setSearchError(null);
    }
  }, [isOpen]);

  // Close dropdown on outside click (for inline variants)
  useEffect(() => {
    if (!isDropdownOpen || typeof document === 'undefined') return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isDropdownOpen]);

  const normalizeAndGuard = useCallback((hit: OmniSearchHit): OmniSearchHit | null => {
    const rawCenter = hit.center ?? hit._geoloc;
    const lngRaw = hit.lng ?? rawCenter?.lng;
    const latRaw = hit.lat ?? rawCenter?.lat;
    const lng = typeof lngRaw === 'string' ? parseFloat(lngRaw) : lngRaw;
    const lat = typeof latRaw === 'string' ? parseFloat(latRaw) : latRaw;

    if (
      typeof lng === 'number' &&
      typeof lat === 'number' &&
      !Number.isNaN(lng) &&
      !Number.isNaN(lat)
    ) {
      const coords: LngLatTuple = [lng, lat];
      if (!isValidLngLat(coords)) return null;
      try {
        assertValidLngLat(coords, 'compare.search.hit');
      } catch {
        return null;
      }
      return { ...hit, lng, lat, center: { lng, lat }, _geoloc: { lng, lat } };
    }

    // Permit parcel hits without coordinates if they carry an ERF number or ID
    if (hit.erfNumber || hit.id || hit.objectID) {
      return hit;
    }
    return null;
  }, []);

  const handleSearchError = useCallback((err: unknown) => {
    if (isAbortError(err)) return;
    setSearchError('Parcel search is temporarily unavailable. Suburb matches remain available.');
  }, []);

  const {
    results: omniResults,
    erfResults,
    isSearching: isOmniSearching,
  } = useOmniSearchController({
    isOpen: isControllerActive,
    query,
    filterMode: 'all',
    tenantId,
    sessionToken,
    biasCenter: DEFAULT_CAPE_TOWN_CENTER,
    normalizeAndGuard,
    onSearchError: handleSearchError,
    _testOverrides: _testOverrides?.omniSearch,
  });

  // Debounced Cape Town suburb lookup (GET /api/suburbs with municipal area fallback)
  // guarded by AbortController + monotonic generation counter.
  useEffect(() => {
    if (suburbTimerRef.current !== null) {
      clearTimeout(suburbTimerRef.current);
      suburbTimerRef.current = null;
    }
    if (suburbAbortRef.current) {
      suburbAbortRef.current.abort();
      suburbAbortRef.current = null;
    }

    const generation = ++suburbGenerationRef.current;
    const controller = new AbortController();
    suburbAbortRef.current = controller;
    const { signal } = controller;
    const isStale = () => signal.aborted || generation !== suburbGenerationRef.current;

    if (!isControllerActive || trimmedQuery.length < 2) {
      setSuburbHits((prev) => (prev.length === 0 ? prev : []));
      setIsSuburbSearching(false);
      return () => {
        if (suburbTimerRef.current !== null) {
          clearTimeout(suburbTimerRef.current);
          suburbTimerRef.current = null;
        }
        controller.abort();
        if (suburbAbortRef.current === controller) {
          suburbAbortRef.current = null;
        }
        suburbGenerationRef.current += 1;
      };
    }

    const debounceMs = overridesRef.current?.suburbDebounceMs ?? DEFAULT_SUBURB_DEBOUNCE_MS;

    suburbTimerRef.current = setTimeout(async () => {
      suburbTimerRef.current = null;
      if (isStale()) return;

      setIsSuburbSearching(true);
      try {
        const params = new URLSearchParams({
          search: trimmedQuery,
          pageSize: String(MAX_SUBURB_OPTIONS),
        });
        const fetchImpl = overridesRef.current?.fetchSuburbs ?? fetch;
        const response = await fetchImpl(`/api/suburbs?${params.toString()}`, { signal });

        if (isStale()) return;

        if (response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            suburbs?: unknown;
          } | null;
          if (isStale()) return;

          const liveSuburbs = Array.isArray(payload?.suburbs)
            ? (payload.suburbs as SuburbListItem[]).slice(0, MAX_SUBURB_OPTIONS)
            : [];
          if (liveSuburbs.length > 0) {
            setSuburbHits(liveSuburbs);
            return;
          }
        }
      } catch (err) {
        if (isAbortError(err) || isStale()) return;
      } finally {
        if (!isStale()) {
          setIsSuburbSearching(false);
        }
      }

      if (isStale()) return;
      const fallbackAreas = searchMunicipalAreas(trimmedQuery).slice(0, MAX_SUBURB_OPTIONS);
      setSuburbHits(
        fallbackAreas.map((area) => ({
          suburb: area.suburb,
          medianValueZar: area.avgLandValueZar,
          zarPerSqm: null,
          propertyCount: 0,
          valueChangePct: null,
          provenanceBadge: `CoCT Area Index ${area.code}`,
          _isFallbackAreaIndex: true,
        })),
      );
    }, debounceMs);

    return () => {
      if (suburbTimerRef.current !== null) {
        clearTimeout(suburbTimerRef.current);
        suburbTimerRef.current = null;
      }
      controller.abort();
      if (suburbAbortRef.current === controller) {
        suburbAbortRef.current = null;
      }
      suburbGenerationRef.current += 1;
    };
  }, [isControllerActive, trimmedQuery]);

  // Merge and deduplicate parcel hits from Algolia/proxy/Tier2 and useErfSearch
  const parcelOptions = useMemo<CompareTargetOption[]>(() => {
    const combined: Array<Record<string, unknown>> = [
      ...(omniResults as Array<Record<string, unknown>>),
      ...((erfResults || []) as unknown as Array<Record<string, unknown>>).filter((r) => {
        const id = typeof r.id === 'string' ? r.id : '';
        return !id.startsWith('area-code-');
      }),
    ];

    const seenKeys = new Set<string>();
    const options: CompareTargetOption[] = [];

    for (const raw of combined) {
      const compareItem = normalizeParcelHitToCompareItem(raw);
      if (!compareItem) continue;
      const dedupKey = compareItem.id.replace(/^cct-/i, '').toLowerCase();
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const confidence = resolveCompareHitConfidence(raw);
      const valuationLabel = formatCompactZar(compareItem.data?.valuationZar);
      const extentM2 =
        typeof compareItem.data?.extentM2 === 'number'
          ? `${Math.round(compareItem.data.extentM2).toLocaleString()} m²`
          : null;
      const zoning =
        typeof compareItem.data?.zoning === 'string' ? compareItem.data.zoning : null;
      const metaParts = [zoning, extentM2, valuationLabel].filter(Boolean);

      options.push({
        key: `parcel-${compareItem.id}`,
        kind: 'parcel',
        compareItem,
        primaryLabel: compareItem.title,
        secondaryLabel:
          compareItem.subtitle ||
          (typeof compareItem.data?.municipality === 'string'
            ? compareItem.data.municipality
            : 'City of Cape Town'),
        metaLabel: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
        confidence,
      });

      if (options.length >= MAX_PARCEL_OPTIONS) break;
    }

    return options;
  }, [omniResults, erfResults]);

  const suburbOptions = useMemo<CompareTargetOption[]>(() => {
    const seenSlugs = new Set<string>();
    const options: CompareTargetOption[] = [];

    for (const suburb of suburbHits) {
      const compareItem = normalizeSuburbHitToCompareItem(suburb);
      if (!compareItem) continue;
      const slugKey = normalizeAreaSlug(compareItem.id).toLowerCase();
      if (seenSlugs.has(slugKey)) continue;
      seenSlugs.add(slugKey);

      const isFallback = Boolean(suburb._isFallbackAreaIndex);
      const confidence: CompareHitConfidence = isFallback
        ? {
            tier: DataConfidenceTier.ESTIMATED,
            source: suburb.provenanceBadge || 'CoCT Area Index',
          }
        : {
            tier: DataConfidenceTier.VERIFIED,
            source: suburb.provenanceBadge || 'CoCT GV2025 Roll',
          };

      const medianLabel = formatCompactZar(suburb.medianValueZar);
      const propCount =
        typeof suburb.propertyCount === 'number' && suburb.propertyCount > 0
          ? `${suburb.propertyCount.toLocaleString()} properties`
          : null;
      const metaParts = [medianLabel ? `Median ${medianLabel}` : null, propCount].filter(Boolean);

      options.push({
        key: `area-${compareItem.id}`,
        kind: 'area',
        compareItem,
        primaryLabel: compareItem.title,
        secondaryLabel: 'Cape Town Suburb',
        metaLabel: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
        confidence,
      });

      if (options.length >= MAX_SUBURB_OPTIONS) break;
    }

    return options;
  }, [suburbHits]);

  const allOptions = useMemo<CompareTargetOption[]>(
    () => [...parcelOptions, ...suburbOptions],
    [parcelOptions, suburbOptions],
  );

  // Clamp activeIndex whenever the option list shrinks
  const clampedActiveIndex =
    allOptions.length === 0 ? -1 : Math.min(activeIndex, allOptions.length - 1);

  const isLoading = isOmniSearching || isSuburbSearching;
  const showListbox = isOpen && isDropdownOpen && trimmedQuery.length > 0;
  const activeOptionId =
    showListbox && clampedActiveIndex >= 0
      ? `${baseId}-opt-${clampedActiveIndex}`
      : undefined;

  const handleSelectOption = useCallback(
    (option: CompareTargetOption) => {
      const alreadyAdded = isTargetAlreadyComparing(
        option.compareItem,
        compareItems,
        isComparing,
      );
      if (alreadyAdded) {
        setSelectionAnnouncement(`${option.primaryLabel} is already in your comparison.`);
        return;
      }
      if (compareItems.length >= MAX_COMPARE_ITEMS) {
        setSelectionAnnouncement(
          `Comparison limit reached (${MAX_COMPARE_ITEMS} of ${MAX_COMPARE_ITEMS}).`,
        );
        return;
      }

      const addResult = addToCompare(option.compareItem);
      if (addResult === 'duplicate') {
        setSelectionAnnouncement(`${option.primaryLabel} is already in your comparison.`);
        return;
      }
      if (addResult === 'full') {
        setSelectionAnnouncement(
          `Comparison limit reached (${MAX_COMPARE_ITEMS} of ${MAX_COMPARE_ITEMS}).`,
        );
        return;
      }
      setSelectionAnnouncement(
        `Added ${option.primaryLabel} to comparison (${compareItems.length + 1} of ${MAX_COMPARE_ITEMS}).`,
      );
      setQuery('');
      setIsDropdownOpen(false);
      setActiveIndex(0);
      setSearchError(null);
      onItemAdded?.(option.compareItem);
    },
    [addToCompare, compareItems, isComparing, onItemAdded],
  );

  const handleInputChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    setQuery(nextValue);
    setActiveIndex(0);
    setSearchError(null);
    setSelectionAnnouncement('');
    setIsDropdownOpen(nextValue.trim().length > 0);
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'ArrowDown') {
        if (!showListbox && trimmedQuery.length > 0) {
          event.preventDefault();
          setIsDropdownOpen(true);
          setActiveIndex(0);
          return;
        }
        if (allOptions.length > 0) {
          event.preventDefault();
          setActiveIndex((prev) => (prev + 1) % allOptions.length);
        }
      } else if (event.key === 'ArrowUp') {
        if (showListbox && allOptions.length > 0) {
          event.preventDefault();
          setActiveIndex((prev) => (prev - 1 + allOptions.length) % allOptions.length);
        }
      } else if (event.key === 'Enter') {
        if (showListbox && clampedActiveIndex >= 0 && allOptions[clampedActiveIndex]) {
          event.preventDefault();
          handleSelectOption(allOptions[clampedActiveIndex]);
        }
      } else if (event.key === 'Escape') {
        if (showListbox || query.length > 0) {
          event.preventDefault();
          setIsDropdownOpen(false);
          setActiveIndex(0);
        }
        onClose?.();
      }
    },
    [allOptions, clampedActiveIndex, handleSelectOption, onClose, query.length, showListbox, trimmedQuery.length],
  );

  const handleClearQuery = useCallback(() => {
    setQuery('');
    setIsDropdownOpen(false);
    setActiveIndex(0);
    setSearchError(null);
    setSelectionAnnouncement('');
    inputRef.current?.focus();
  }, []);

  // Build polite live-region status message
  const statusAnnouncement = useMemo(() => {
    if (selectionAnnouncement) return selectionAnnouncement;
    if (!showListbox) return '';
    if (isLoading) return 'Searching parcels and Cape Town suburbs…';
    if (searchError && allOptions.length === 0) return searchError;
    if (allOptions.length === 0) {
      return `No parcels or suburbs found for "${trimmedQuery}".`;
    }
    const parcelText =
      parcelOptions.length > 0
        ? `${parcelOptions.length} ${parcelOptions.length === 1 ? 'parcel' : 'parcels'}`
        : '';
    const suburbText =
      suburbOptions.length > 0
        ? `${suburbOptions.length} ${suburbOptions.length === 1 ? 'suburb' : 'suburbs'}`
        : '';
    const parts = [parcelText, suburbText].filter(Boolean).join(' and ');
    return `${parts} available. Use Up and Down arrows to browse, Enter to add.`;
  }, [
    allOptions.length,
    isLoading,
    parcelOptions.length,
    searchError,
    selectionAnnouncement,
    showListbox,
    suburbOptions.length,
    trimmedQuery,
  ]);

  const resolvedPlaceholder =
    placeholder ??
    (variant === 'popover'
      ? 'Search erf, address, or suburb…'
      : 'Search by erf number, street address, or Cape Town suburb…');

  const resolvedAriaLabel =
    ariaLabel ?? 'Search parcels or Cape Town suburbs to add to comparison';

  const renderOptionRow = (option: CompareTargetOption, globalIndex: number) => {
    const alreadyAdded = isTargetAlreadyComparing(
      option.compareItem,
      compareItems,
      isComparing,
    );
    const isDisabled = alreadyAdded || isAtCapacity;
    const isHighlighted = globalIndex === clampedActiveIndex;
    const optionId = `${baseId}-opt-${globalIndex}`;

    return (
      <button
        key={option.key}
        type="button"
        id={optionId}
        role="option"
        tabIndex={-1}
        aria-selected={isHighlighted}
        aria-disabled={isDisabled ? 'true' : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => setActiveIndex(globalIndex)}
        onClick={() => handleSelectOption(option)}
        className={cn(
          'w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors rounded-lg',
          isDisabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer',
          isHighlighted
            ? 'bg-primary-500/10 ring-1 ring-inset ring-primary-500/30'
            : 'hover:bg-muted',
        )}
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="mt-0.5 shrink-0" aria-hidden="true">
            {option.kind === 'parcel' ? (
              <Component className="w-4 h-4 text-primary-500" />
            ) : (
              <MapIcon className="w-4 h-4 text-state-success" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-fg-primary truncate">
                {option.primaryLabel}
              </span>
              <ConfidenceBadge
                tier={option.confidence.tier}
                source={option.confidence.source}
                size="sm"
              />
            </div>
            <p className="text-xs text-fg-secondary truncate">
              {option.secondaryLabel}
              {option.metaLabel ? ` · ${option.metaLabel}` : ''}
            </p>
            <p className="text-caption text-fg-secondary truncate">
              Source: {option.confidence.source}
            </p>
          </div>
        </div>

        <div className="shrink-0">
          {alreadyAdded ? (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold bg-state-success/15 text-state-success border border-state-success/30">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Added
            </span>
          ) : isAtCapacity ? (
            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-muted text-fg-secondary border border-border-default">
              Full
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold bg-primary-500/10 text-primary-600 border border-primary-500/20">
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative w-full text-left',
        variant === 'empty' && 'max-w-xl mx-auto',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label
          htmlFor={inputId}
          className="text-xs font-semibold text-fg-secondary"
        >
          Search parcels or suburbs
        </label>
        <span className="text-xs font-mono text-fg-secondary">
          {compareItems.length}/{MAX_COMPARE_ITEMS}
        </span>
      </div>

      <div className="relative">
        <Search
          className="w-4 h-4 text-fg-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-label={resolvedAriaLabel}
          aria-autocomplete="list"
          aria-expanded={showListbox}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          disabled={isAtCapacity}
          value={query}
          onChange={handleInputChange}
          onFocus={() => {
            if (trimmedQuery.length > 0) setIsDropdownOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            isAtCapacity
              ? `Maximum of ${MAX_COMPARE_ITEMS} items reached`
              : resolvedPlaceholder
          }
          className={cn(
            'w-full min-h-[44px] pl-9 pr-11 py-2 text-sm rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:border-primary-500',
            'disabled:opacity-60 disabled:cursor-not-allowed transition-colors',
          )}
        />
        {isLoading ? (
          <Loader2
            className="w-4 h-4 text-primary-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
        ) : query.length > 0 ? (
          <button
            type="button"
            onClick={handleClearQuery}
            aria-label="Clear search query"
            className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Persistent polite live region for screen-reader feedback */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {statusAnnouncement}
      </div>

      {/* Results listbox */}
      {showListbox && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Parcel and suburb search results"
          className={cn(
            'mt-1.5 w-full rounded-xl border border-border-default bg-elevated shadow-xl overflow-y-auto p-1.5 space-y-2 z-40',
            variant === 'popover' ? 'max-h-64' : 'max-h-80',
            variant === 'empty' && 'absolute left-0 right-0 top-full',
          )}
        >
          {searchError && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-state-warning/10 border border-state-warning/30 text-xs text-state-warning">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{searchError}</span>
            </div>
          )}

          {isLoading && allOptions.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-fg-secondary">
              <Loader2 className="w-4 h-4 animate-spin text-primary-500" aria-hidden="true" />
              <span>Searching parcels and suburbs…</span>
            </div>
          ) : allOptions.length === 0 ? (
            <div className="py-5 px-3 text-center text-xs text-fg-secondary">
              No matching parcels or suburbs for &ldquo;{trimmedQuery}&rdquo;. Try an erf number
              (e.g. <span className="font-mono">Erf 1234</span>) or suburb name (e.g.{' '}
              <span className="font-semibold">Sea Point</span>).
            </div>
          ) : (
            <>
              {parcelOptions.length > 0 && (
                <div role="group" aria-labelledby={parcelsGroupId} className="space-y-1">
                  <div
                    id={parcelsGroupId}
                    className="px-2.5 pt-1 pb-0.5 text-caption font-bold uppercase tracking-wider text-fg-secondary"
                  >
                    Parcels ({parcelOptions.length})
                  </div>
                  {parcelOptions.map((opt, idx) => renderOptionRow(opt, idx))}
                </div>
              )}

              {suburbOptions.length > 0 && (
                <div role="group" aria-labelledby={suburbsGroupId} className="space-y-1">
                  <div
                    id={suburbsGroupId}
                    className="px-2.5 pt-1 pb-0.5 text-caption font-bold uppercase tracking-wider text-fg-secondary"
                  >
                    Suburbs &amp; Areas ({suburbOptions.length})
                  </div>
                  {suburbOptions.map((opt, idx) =>
                    renderOptionRow(opt, parcelOptions.length + idx),
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
