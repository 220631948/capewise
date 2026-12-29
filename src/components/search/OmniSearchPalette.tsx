/**
 * ============================================================
 * FILE: src/components/search/OmniSearchPalette.tsx
 * PURPOSE:
 *   Single global search facade for CapeWise (Cmd+K). Unifies Algolia parcel
 *   search, Google Places autocomplete fallback, ERF via useErfSearch, AI spatial
 *   queries, and layer toggling. Replaces fragmented stacks (AlgoliaFloatingSearch,
 *   GooglePlacesAutocomplete standalone, dead OmniSearchCommandPalette).
 *
 * RESPONSIBILITIES:
 *   - Global Cmd/Ctrl+K listener with focus trap and Escape handling
 *   - Debounced Algolia (250ms) → Google Places (300ms) fallback, with sessionToken + mapCenter bias
 *   - Sole ERF/geocoding via useErfSearch, normalized to ParcelRecord/LngLatTuple with EPSG:4326 guards
 *   - Single Algolia client from lib/algolia (DEV guard, properties_index, tenantId filter)
 *   - Loading/error/empty states without exposing API keys; silent fail with toast
 *   - Result selection re-centers map via map:center-on-feature event + marker, updates UI
 *   - Layer & AI modes preserved, with keyword caps and rate limits
 *
 * ARCHITECTURE ROLE:
 *   Global command palette mounted once in AppLayout header. Only ONE search bar
 *   visible app-wide; floating widgets deprecated to wrappers. MapLibre remains primary,
 *   Google used for search only.
 *
 * KEY ELEMENTS:
 *   - OmniSearchPalette (exported), FilterMode including 'places'
 *   - buildAlgoliaFilters tenant isolation, PROPERTIES_INDEX canonical
 *   - EPSG guards via isValidLngLat/assertValidLngLat, Null Island rejection
 *   - sessionToken lifecycle, locationBias circle
 *   - useErfSearch suggestions merging, deduplication per keystroke
 *
 * DEPENDENCIES:
 *   - React, react-router, lucide-react
 *   - @/services/offlineCadastreService (searchOfflineCadastre, getOfflineGeometry)
 *   - @/hooks/useOmniSearchController (unified Algolia/proxy/Tier2, Google Places, and ERF async lifecycle)
 *   - @/hooks/useRecentSearches, @/hooks/useVectorLayer
 *   - @/services/geminiService
 *   - @/types/domain (isValidLngLat, assertValidLngLat, LngLatTuple)
 *   - @/contexts/AuthContext + useProfile for tenantId
 *   - @/components/ui/useToast for silent error feedback
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     query text, filterMode, recent searches, mapCenter bias, tenantId, keyboard events
 *   Output:
 *     omni:focus-erf / omni:apply-spatial-filters / omni:toggle-layer events,
 *     navigation to /app/map, onSelectResult callback, marker placement via map:center-on-feature
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added compare-selection mode triggered via `omni:open-compare-search`
 *     (`openCompareSearchPalette`) so analysts can search and append parcels and
 *     suburbs directly to CompareContext without navigating to `/app/map`, with
 *     slot capacity badge, duplicate `Added` indicators, auto-close toast at
 *     `MAX_COMPARE_ITEMS`, and deterministic trigger focus restoration.
 *   - 2026-12-26: Extracted Algolia/proxy/Tier2, Google Places, and supplemental ERF
 *     provider orchestration into useOmniSearchController with shared AbortController,
 *     monotonic generation guards, and composite LRU/in-flight keying.
 *   - 2026-12-26: Added WAI-ARIA 1.2 combobox attributes (role="combobox",
 *     aria-autocomplete="list", aria-expanded, aria-controls, clamped
 *     aria-activedescendant), listbox/group/option semantics, aria-pressed on
 *     all 6 search mode chips and voice toggle, and a persistent polite
 *     role="status" live region for WCAG 2.2 SC 4.1.2 and SC 4.1.3.
 *   - 2026-12-25: Added Suburbs & Areas profile search results and per-hit Area Profile
 *     navigation to /app/areas/:slug alongside existing /app/map focus behavior.
 *   - 2026-12-24: Made the search trigger compact below sm: (44x44px minimum target
 *     with zero outer wrapper padding and hidden placeholder/kbd chrome) to satisfy
 *     WCAG 2.2 SC 2.5.8 Target Size (Minimum) on 320px-390px viewports.
 *   - 2026-10-28: Removed breaking dark:bg-surface-900 / dark:text-surface-700 overrides
 *     that caused white-on-white 1.22:1 contrast failures on the global search trigger
 *     and modal. Standardized active filter chips to bg-primary-600 (4.68:1 AA compliant).
 *   - 2026-10-28: Enhanced button accessibility and name matching (DEFECT-A11Y-003) on natural language query execution button.
 *   - 2026-10-07 (OPT-016): "Low-Lying" chip dark mode tokenised from raw `dark:text-cyan-300`
 *     to `dark:text-state-info`; light branch (`text-cyan-700`) untouched.
 *   - 2026-09-22 (Boost P0): Implemented multi-attribute relevance ranking (exact Erf, SG26, address, suburb, proximity),
 *     in-memory query caching for sub-16ms responsive typing, dual flood hazard & shallow water-table badges (<1.5m),
 *     and touch-first mobile responsiveness (min 44px touch targets, responsive badge wrapping, safe viewport).
 *   - 2026-09-14 (Task 5 Property Intelligence Package): Upgraded parcel search result preview cards:
 *     - Added cadastral extent / area pill (in m²) on second line alongside formatted address
 *     - Added DataConfidenceTier badge (ConfidenceBadge) with VERIFIED (cadastre) / ESTIMATED (places) provenance
 *     - Organized visual hierarchy into clear two-line layout: Erf/Name + instant/zoning/confidence/suburb/flood badges top row, address + extent bottom row, valuation + navigation arrow right column
 *     - Synchronized keyboard and mouse selection tracking seamlessly
 *   - 2026-09-11 (Boost P0): Enhanced autocomplete dropdown with instant SG26 code, suburb pill, color-coded zoning badge, and low-lying stormwater hazard indicators.
 *   - Added 0ms offline cadastre layer resolver displaying '⚡ Instant Cadastre' badge
 *   - Instant cadastre responds to 1+ char input and deduplicates against Algolia/Erf hits
 *   - Selection index automatically resets to 0 on query input changes
 *   - Algolia → Google fallback implemented: Algolia debounced 250ms, Google 300ms, dedup per query
 *   - Added mode:'places' chip integrating GooglePlacesAutocomplete (sessionToken, mapCenter bias)
 *   - useErfSearch is sole ERF client; all hits normalized to ParcelRecord + EPSG validated
 *   - isLocal replaced with import.meta.env.DEV in lib/algolia; index aligned to properties_index
 *   - tenantId filter enforced via buildAlgoliaFilters on every Algolia request
 *   - EPSG guards reject Null Island & out-of-range before render/selection
 *   - No API key exposure; failures toast silently
 *   - 2026-09-04: Aligned button accessible name with visible text (⌘K) to satisfy WCAG 2.5.3.
 *   - 2026-09-05 a11y: header trigger pill carries an explicit aria-label
 *     containing the visible text (programmatic name for AT + e2e control hook).
 *   - 2026-09-21 (P0-2): Canonical SG26 via formatSg26Code + visible SG badge;
 *     dropped hardcoded 25-char template and suburb-as-allotment misuse.
 *   - 2026-10-03 (Workspace Composition Remediation): Attached data-overlay-modal-lock
 *     to backdrop scrim and data-overlay-id="omni-search" to dialog card for
 *     deterministic modal exclusivity and collision exemption.
 *   - Phase C (Task 1): /api/search fallback fetch attaches buildAuthHeaders
 *     (Bearer token) so tenant-scoped search verifies identity.
 *
 * AI AGENT NOTES:
 *   - Do not create second algoliasearch client; import from @/lib/algolia only
 *   - Keep MapLibre primary; Google only for search
 *   - Preserve EPSG:4326 [lng,lat] invariant on every coordinate
 * ============================================================
 */

import React, { useState, useEffect, useRef, useId, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { buildParcelFocusHandoff } from '@/lib/mapNavigationState';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import type { ParcelRecord } from '@/types/domain';
import {
  Search,
  MapPin,
  MapPinned,
  Layers,
  Clock,
  X,
  Loader2,
  CornerDownLeft,
  Eye,
  EyeOff,
  Mic,
  MicOff,
  Building,
  Compass,
  ArrowRight,
  Navigation,
  Plus,
  Check,
} from 'lucide-react';
import { searchOfflineCadastre, getOfflineGeometry } from '@/services/offlineCadastreService';
import { useRecentSearches } from '@/hooks/useRecentSearches';
import { VECTOR_LAYERS, VectorLayerConfig } from '@/hooks/useVectorLayer';
import { geminiService, SpatialQueryFilters } from '@/services/geminiService';
import { useOmniSearchController } from '@/hooks/useOmniSearchController';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { IconButton } from '@/components/ui/IconButton';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';
import { isValidLngLat, assertValidLngLat, formatSg26Code } from '@/types/domain';
import type { LngLatTuple } from '@/types/domain';
import { isCapeFlatsLowLyingCatchment } from '@/services/riskService';
import { DataConfidenceTier } from '@/types/confidence';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';
import {
  searchManifestRoutes,
  type AppRouteManifestEntry,
} from '@/config/routeManifest';
import { toAreaSlug, normalizeAreaSlug, extractSuburbLabelFromHit } from '@/utils/areaSlug';
import { searchMunicipalAreas } from '@/utils/capeTownMunicipalSearch';
import type { SuburbListItem } from '@/types/suburb';
import {
  useOptionalCompareState,
  MAX_COMPARE_ITEMS,
  type CompareItem,
} from '@/contexts/CompareContext';
import {
  OMNI_SEARCH_OPEN_COMPARE_EVENT,
  type OpenCompareSearchDetail,
} from '@/utils/compareSearchTrigger';
import { OmniSearchErrorBoundary } from './OmniSearchErrorBoundary';

export { OmniSearchErrorBoundary };

export type FilterMode = 'all' | 'pages' | 'address' | 'places' | 'ai' | 'layers';

const getSpeechRecognitionCtor = (): (new () => any) | null =>
  typeof window !== 'undefined'
    ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null)
    : null;

interface OmniSearchPaletteProps {
  onSelectResult?: (result: any) => void;
  className?: string;
  activeLayers?: string[];
  onToggleLayer?: (layerId: string) => void;
  inline?: boolean;
  mapCenter?: { lat: number; lng: number };
}

export function isDemoFixtureHit(hit: any): boolean {
  if (!hit || typeof hit !== 'object') return false;
  return Boolean(
    hit.recordProvenance === 'synthetic_seed' ||
    hit.properties?.recordProvenance === 'synthetic_seed' ||
    hit.status === 'demo' ||
    hit.provenance === 'DEMO_FIXTURE_CADASTRE' ||
    hit.isDemoFixture === true
  );
}

export function isCachedOfflineHit(hit: any): boolean {
  if (!hit || typeof hit !== 'object') return false;
  if (isDemoFixtureHit(hit)) return false;
  return Boolean(
    hit._isInstantCadastre ||
    hit.isOffline ||
    hit.status === 'cached_offline' ||
    hit.provenance === 'offline_cadastre' ||
    hit.recordProvenance === 'live_synced_cache' ||
    hit.properties?.isOfflineCadastre ||
    hit.properties?.recordProvenance === 'live_synced_cache'
  );
}

export function resolveSearchHitConfidence(hit: any): {
  tier: DataConfidenceTier;
  source: string;
} {
  if (isDemoFixtureHit(hit)) {
    return {
      tier: DataConfidenceTier.UNAVAILABLE,
      source: 'Demo Fixture',
    };
  }

  if (isCachedOfflineHit(hit)) {
    return {
      tier: DataConfidenceTier.ESTIMATED,
      source: 'Cached CoCT Cadastre',
    };
  }

  if (hit?._isGooglePlace) {
    return {
      tier: DataConfidenceTier.ESTIMATED,
      source: 'Google Places',
    };
  }

  if (hit?.id?.startsWith?.('area-code-')) {
    return {
      tier: DataConfidenceTier.ESTIMATED,
      source: 'CoCT Area Index',
    };
  }

  const isLiveVerified = Boolean(
    hit?.status === 'live' ||
    hit?.provenance?.verificationStatus === 'verified-source-record' ||
    hit?.sg26Code
  );
  return {
    tier: isLiveVerified ? DataConfidenceTier.VERIFIED : DataConfidenceTier.ESTIMATED,
    source: 'CoCT Cadastre',
  };
}

export const OmniSearchPalette: React.FC<OmniSearchPaletteProps> = ({
  onSelectResult,
  className,
  activeLayers = [],
  onToggleLayer,
  inline = false,
  mapCenter
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<'default' | 'compare'>('default');
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [instantCadastreResults, setInstantCadastreResults] = useState<any[]>([]);
  const [matchingSuburbs, setMatchingSuburbs] = useState<SuburbListItem[]>([]);
  const [matchingLayers, setMatchingLayers] = useState<VectorLayerConfig[]>([]);
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isListening, setIsListening] = useState(false);
  const [voiceStatusAnnouncement, setVoiceStatusAnnouncement] = useState('');
  const [compareStatusAnnouncement, setCompareStatusAnnouncement] = useState('');

  const isCompareMode = paletteMode === 'compare';
  const compareState = useOptionalCompareState();
  const compareItems = compareState?.compareItems ?? [];
  const remainingCompareSlots = Math.max(0, MAX_COMPARE_ITEMS - compareItems.length);

  const navigate = useNavigate();
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const returnFocusElRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const recognitionRef = useRef<any>(null);
  const wasListeningRef = useRef(false);
  const searchInputId = useId();
  const listboxId = `${searchInputId}-listbox`;
  const pagesGroupLabelId = `${searchInputId}-group-pages`;
  const suburbsGroupLabelId = `${searchInputId}-group-suburbs`;
  const parcelsGroupLabelId = `${searchInputId}-group-parcels`;
  const speechRecognitionCtor = getSpeechRecognitionCtor();
  const { toast } = useToast();
  const { user, claims } = useAuth();
  const { profile, isSuperAdmin, isTenantAdmin } = useProfile();
  const tenantId = (claims?.tenantId as string) || (profile?.tenantId as string) || (user as any)?.tenantId || null;
  const { recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches } = useRecentSearches(8);
  // Google Places session token + map center bias
  const [sessionToken, setSessionToken] = useState<string>('');
  const suburbTimerRef = useRef<number | null>(null);

  const effectiveMapCenter = mapCenter || { latitude: -33.9249, longitude: 18.4241 } as any;
  // Normalize mapCenter shape: allow {lat,lng} or {latitude,longitude}
  const biasCenter = {
    latitude: (mapCenter as any)?.lat ?? (mapCenter as any)?.latitude ?? -33.9249,
    longitude: (mapCenter as any)?.lng ?? (mapCenter as any)?.longitude ?? 18.4241,
  };

  useEffect(() => {
    try {
      setSessionToken(crypto.randomUUID());
    } catch {
      setSessionToken(String(Date.now()));
    }
  }, []);

  const resetSessionToken = useCallback(() => {
    try {
      setSessionToken(crypto.randomUUID());
    } catch {
      setSessionToken(String(Date.now()));
    }
  }, []);

  const captureReturnFocusTarget = useCallback((explicitTrigger?: HTMLElement | null) => {
    if (explicitTrigger) {
      returnFocusElRef.current = explicitTrigger;
      return;
    }
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      returnFocusElRef.current = document.activeElement;
    } else {
      returnFocusElRef.current = null;
    }
  }, []);

  const openDefaultPalette = useCallback(
    (triggerEl?: HTMLElement | null) => {
      captureReturnFocusTarget(triggerEl);
      setPaletteMode('default');
      setCompareStatusAnnouncement('');
      setFilterMode((prev) => (paletteMode === 'compare' ? 'all' : prev));
      setIsOpen(true);
    },
    [captureReturnFocusTarget, paletteMode],
  );

  const openComparePalette = useCallback(
    (triggerEl?: HTMLElement | null) => {
      captureReturnFocusTarget(triggerEl);
      setPaletteMode('compare');
      setFilterMode('address');
      setCompareStatusAnnouncement('');
      setSelectedIndex(0);
      setIsOpen(true);
    },
    [captureReturnFocusTarget],
  );

  // Listen for compare-selection open events from ComparePage / CompareTray
  useEffect(() => {
    const handleOpenCompare = (event: Event) => {
      const customEvent = event as CustomEvent<OpenCompareSearchDetail>;
      openComparePalette(customEvent.detail?.triggerElement ?? null);
    };
    window.addEventListener(OMNI_SEARCH_OPEN_COMPARE_EVENT, handleOpenCompare);
    return () => window.removeEventListener(OMNI_SEARCH_OPEN_COMPARE_EVENT, handleOpenCompare);
  }, [openComparePalette]);

  // Global Cmd+K / Ctrl+K keyboard shortcut — single listener (no duplication)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (isOpen && !isCompareMode) {
          setIsOpen(false);
        } else {
          openDefaultPalette();
        }
      } else if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isCompareMode, openDefaultPalette]);

  // Focus input when palette opens; restore trigger focus and reset mode when it closes
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
      return () => window.clearTimeout(timer);
    }

    setQuery('');
    setInstantCadastreResults([]);
    setMatchingSuburbs([]);
    setMatchingLayers([]);
    setSelectedIndex(0);
    setAiError(null);
    setCompareStatusAnnouncement('');
    if (paletteMode === 'compare') {
      setPaletteMode('default');
      setFilterMode('all');
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = returnFocusElRef.current;
      returnFocusElRef.current = null;
      if (target && target.isConnected) {
        window.setTimeout(() => {
          if (target.isConnected) {
            target.focus();
          }
        }, 0);
      }
    }
  }, [isOpen, paletteMode]);

  // Handle layer search filtering — guarded to avoid redundant setState loops
  useEffect(() => {
    const next = (() => {
      if (isCompareMode) return [];
      if (filterMode === 'layers' || filterMode === 'all') {
        if (!query.trim()) return filterMode === 'layers' ? VECTOR_LAYERS : [];
        const q = query.toLowerCase();
        return VECTOR_LAYERS.filter(l => l.name.toLowerCase().includes(q) || l.id.toLowerCase().includes(q));
      }
      return [];
    })();
    setMatchingLayers(prev => {
      if (prev.length === next.length && prev.every((v, i) => v.id === next[i]?.id)) return prev;
      return next;
    });
  }, [query, filterMode, isCompareMode]);

  // Helper: validate and normalize hit to ParcelRecord-like shape with EPSG guard
  const normalizeAndGuard = useCallback((hit: any): any | null => {
    const lngRaw = hit.lng ?? hit._geoloc?.lng ?? hit.location?.lng ?? hit.center?.lng ?? (hit.geometry?.coordinates && hit.geometry.coordinates[0]);
    const latRaw = hit.lat ?? hit._geoloc?.lat ?? hit.location?.lat ?? hit.center?.lat ?? (hit.geometry?.coordinates && hit.geometry.coordinates[1]);
    const lng = typeof lngRaw === 'string' ? parseFloat(lngRaw) : lngRaw;
    const lat = typeof latRaw === 'string' ? parseFloat(latRaw) : latRaw;
    if (typeof lng !== 'number' || typeof lat !== 'number' || Number.isNaN(lng) || Number.isNaN(lat)) {
      // Allow non-spatial hits (e.g., layer results) without coords, but for parcel hits require coords
      if (hit.erfNumber || hit.name || hit.formattedAddress || hit.address) {
        return null;
      }
      return hit;
    }
    const coords: LngLatTuple = [lng, lat];
    if (!isValidLngLat(coords)) return null;
    try {
      assertValidLngLat(coords, 'search.hit');
    } catch {
      return null;
    }
    return { ...hit, lng, lat, _geoloc: { lng, lat }, center: { lng, lat } };
  }, []);

  // Reset selection index when query changes to prevent out-of-bounds pointer
  useEffect(() => {
    setSelectedIndex(0);
    setVoiceStatusAnnouncement('');
  }, [query]);

  // Announce voice listening state transitions in the polite status region
  useEffect(() => {
    if (!isOpen) {
      wasListeningRef.current = false;
      setVoiceStatusAnnouncement('');
      return;
    }
    if (isListening) {
      wasListeningRef.current = true;
      setVoiceStatusAnnouncement('Listening for voice search.');
    } else if (wasListeningRef.current) {
      wasListeningRef.current = false;
      setVoiceStatusAnnouncement('Voice search stopped.');
    }
  }, [isListening, isOpen]);

  // Role-filtered workspace page matches from the unified route manifest
  const matchingPages = useMemo<AppRouteManifestEntry[]>(() => {
    if (isCompareMode) return [];
    if (filterMode !== 'pages' && filterMode !== 'all') return [];
    if (filterMode === 'all' && !query.trim()) return [];
    const results = searchManifestRoutes(query, {
      isAuthenticated: Boolean(user),
      claims,
      isSuperAdmin,
      isTenantAdmin,
    });
    return filterMode === 'all' ? results.slice(0, 6) : results;
  }, [isCompareMode, query, filterMode, user, claims, isSuperAdmin, isTenantAdmin]);

  const handleSelectPage = useCallback(
    (entry: AppRouteManifestEntry) => {
      setIsOpen(false);
      navigate(entry.canonicalTarget);
    },
    [navigate],
  );

  // Debounced live suburb profile lookup (GET /api/suburbs) with municipal area fallback
  useEffect(() => {
    if (filterMode !== 'all' && filterMode !== 'address') {
      setMatchingSuburbs((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const clean = query.trim();
    if (clean.length < 2) {
      setMatchingSuburbs((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    if (suburbTimerRef.current) window.clearTimeout(suburbTimerRef.current);
    let cancelled = false;

    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          search: clean,
          pageSize: '5',
        });
        const res = await fetch(`/api/suburbs?${params.toString()}`);
        if (!cancelled && res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.suburbs) && data.suburbs.length > 0) {
            setMatchingSuburbs(data.suburbs.slice(0, 5));
            return;
          }
        }
      } catch {
        // Silent fallback to municipal area registry below
      }

      if (cancelled) return;
      const fallbackAreas = searchMunicipalAreas(clean).slice(0, 5);
      setMatchingSuburbs(
        fallbackAreas.map((area) => ({
          suburb: area.suburb,
          medianValueZar: area.avgLandValueZar,
          zarPerSqm: null,
          propertyCount: 0,
          valueChangePct: null,
          provenanceBadge: `CoCT Area Index ${area.code}`,
        }))
      );
    }, 300);

    suburbTimerRef.current = timer as unknown as number;
    return () => {
      cancelled = true;
      if (suburbTimerRef.current) window.clearTimeout(suburbTimerRef.current);
    };
  }, [query, filterMode]);

  // Instant 0ms Offline Cadastre lookup — queries local IndexedDB/memory immediately
  useEffect(() => {
    if (filterMode === 'ai' || filterMode === 'layers' || filterMode === 'places' || filterMode === 'pages') {
      setInstantCadastreResults(prev => (prev.length === 0 ? prev : []));
      return;
    }
    const clean = query.trim();
    if (!clean) {
      setInstantCadastreResults(prev => (prev.length === 0 ? prev : []));
      return;
    }
    let isCancelled = false;
    searchOfflineCadastre(clean, {
      mapCenter: { lat: biasCenter.latitude, lng: biasCenter.longitude },
      limit: 6
    }).then(hits => {
      if (isCancelled) return;
      const guardedHits = hits.map(h => {
        const guarded = normalizeAndGuard(h);
        if (!guarded) return null;
        const rawErf = h.erfNumber || '';
        const syntheticSg26 = (h as any).sg26Code || (rawErf && !isNaN(Number(rawErf)) ? formatSg26Code(rawErf) : undefined);
        return {
          objectID: h.id,
          id: h.id,
          name: h.address || h.erfNumber,
          formattedAddress: h.address,
          erfNumber: h.erfNumber,
          suburb: h.suburb || h.allotmentArea,
          municipality: h.municipality,
          zoning: h.zoningCode,
          zoningDescription: h.zoningDescription,
          lastValuation: h.valuationZar,
          extentM2: h.extentM2,
          extentSqm: h.extentM2,
          areaSqm: h.extentM2,
          sg26Code: syntheticSg26,
          center: guarded.center,
          lng: guarded.lng,
          lat: guarded.lat,
          properties: h,
          recordProvenance: h.recordProvenance,
          syncedAt: h.syncedAt,
          status: h.recordProvenance === 'synthetic_seed' ? 'demo' : 'cached_offline',
          _isInstantCadastre: h.recordProvenance !== 'synthetic_seed',
          isOffline: true,
        };
      }).filter(Boolean);
      setInstantCadastreResults(guardedHits);
    }).catch(err => {
      console.warn('[OmniSearch] Instant cadastre lookup error:', err);
    });

    return () => {
      isCancelled = true;
    };
  }, [query, filterMode, biasCenter.latitude, biasCenter.longitude, normalizeAndGuard]);

  const handleSearchError = useCallback(() => {
    toast({
      title: 'Search unavailable',
      description: 'Parcel search is temporarily unavailable.',
      variant: 'destructive',
    } as any);
  }, [toast]);

  const {
    results,
    googleResults,
    erfResults,
    erfAuthNotice,
    isSearching,
    isGoogleSearching,
  } = useOmniSearchController({
    isOpen,
    query,
    filterMode,
    tenantId,
    sessionToken,
    biasCenter,
    normalizeAndGuard,
    onSearchError: handleSearchError,
  });

  // Merge erfResults into display when supplementing
  const erfHitsNormalized = (erfResults || []).map((r: any) => {
    const guarded = normalizeAndGuard({ ...r, lng: r.center?.lng, lat: r.center?.lat });
    if (!guarded) return null;
    return {
      objectID: r.id,
      id: r.id,
      name: r.address || r.erfNumber,
      formattedAddress: r.address,
      erfNumber: r.erfNumber,
      suburb: r.suburb || r.allotmentArea,
      center: guarded.center,
      lng: guarded.lng,
      lat: guarded.lat,
      geometry: r.geometry || (guarded.lng && guarded.lat ? { type: 'Point' as const, coordinates: [guarded.lng, guarded.lat] } : undefined),
      properties: r.properties || r,
      zoning: r.zoning,
      extentSqm: r.extentSqm || r.areaSqm || r.extentM2 || r.properties?.extentSqm || r.properties?.SHAPE_Area,
      areaSqm: r.extentSqm || r.areaSqm || r.extentM2 || r.properties?.extentSqm || r.properties?.SHAPE_Area,
      sg26Code: r.sg26Code || (r.erfNumber && !isNaN(Number(r.erfNumber)) ? formatSg26Code(String(r.erfNumber)) : undefined),
      _isErf: true,
    };
  }).filter(Boolean);

  // Multi-attribute relevance scoring for instant cadastre, erf, and address search hits
  const scoreSearchResult = useCallback((hit: any, qStr: string, center?: { latitude: number; longitude: number }): number => {
    const q = qStr.trim().toLowerCase();
    if (!q) return 0;
    let score = 0;
    const erf = String(hit.erfNumber || '').trim().toLowerCase();
    const name = String(hit.name || '').toLowerCase();
    const addr = String(hit.formattedAddress || hit.address || '').toLowerCase();
    const sub = String(hit.suburb || hit.allotmentArea || '').toLowerCase();
    const sg = String(hit.sg26Code || '').toLowerCase();

    // 1. Exact Erf Match: highest priority for property surveyors and analysts
    if (erf === q || erf === `erf ${q}` || q === `erf ${erf}`) {
      score += 250;
    } else if (erf.startsWith(q)) {
      score += 150;
    } else if (erf.includes(q)) {
      score += 80;
    }

    // 2. SG26 Code match
    if (sg && (sg === q || sg.startsWith(q))) {
      score += 180;
    } else if (sg && sg.includes(q)) {
      score += 100;
    }

    // 3. Address prefix / exact word match
    if (addr.startsWith(q) || name.startsWith(q)) {
      score += 120;
    } else if (addr.includes(q) || name.includes(q)) {
      score += 70;
    }

    // 4. Suburb match
    if (sub === q) {
      score += 90;
    } else if (sub.startsWith(q)) {
      score += 60;
    } else if (sub.includes(q)) {
      score += 35;
    }

    // 5. Data confidence / provenance bonus
    if (hit._isInstantCadastre || hit.isOffline) score += 25; // 0ms local indexedDB cadastre
    if (hit.sg26Code) score += 20; // verified cadastre record with SG key
    if (hit.zoning) score += 15; // has statutory zoning code

    // 6. Spatial proximity bonus if coordinates and center exist
    const lng = hit.lng ?? hit.center?.lng;
    const lat = hit.lat ?? hit.center?.lat;
    if (center && typeof lng === 'number' && typeof lat === 'number') {
      const dLat = lat - center.latitude;
      const dLng = lng - center.longitude;
      const distSq = dLat * dLat + dLng * dLng;
      // within ~5km (~0.05 deg)
      if (distSq < 0.0025) {
        score += 25;
      } else if (distSq < 0.01) {
        score += 15;
      }
    }

    return score;
  }, []);

  // Combined address results: Instant Cadastre first (0ms), then Algolia, then Google, then Erf supplement, dedup by id/erf/address + ranked by relevance
  const combinedAddressResults = (() => {
    const seenKeys = new Set<string>();
    const out: any[] = [];
    const push = (arr: any[]) => {
      for (const h of arr) {
        const idKey = String(h.objectID || h.id || `${h.name}-${h.formattedAddress}`);
        const erfKey = h.erfNumber ? `erf:${String(h.erfNumber).trim().toLowerCase()}` : null;
        const addrKey = h.formattedAddress ? `addr:${String(h.formattedAddress).trim().toLowerCase()}` : null;

        if (seenKeys.has(idKey) || (erfKey && seenKeys.has(erfKey)) || (addrKey && seenKeys.has(addrKey))) {
          continue;
        }

        seenKeys.add(idKey);
        if (erfKey) seenKeys.add(erfKey);
        if (addrKey) seenKeys.add(addrKey);

        out.push(h);
        if (out.length >= 12) break;
      }
    };
    push(instantCadastreResults);
    push(results);
    push(googleResults);
    // Only add erf hits if combined still small
    if (out.length < 6) push(erfHitsNormalized as any[]);

    // Rank hits by relevance to user query so exact Erf/SG/Address matches appear first
    if (query.trim()) {
      out.sort((a, b) => scoreSearchResult(b, query, biasCenter) - scoreSearchResult(a, query, biasCenter));
    }

    return out;
  })();

  // Execute AI Spatial Query
  const handleExecuteAiQuery = async (customPrompt?: string) => {
    const promptToRun = customPrompt || query;
    if (!promptToRun.trim() || isAiProcessing) return;
    setIsAiProcessing(true);
    setAiError(null);
    try {
      const filters: SpatialQueryFilters | null = await geminiService.parseSpatialQuery(promptToRun);
      if (filters && Object.keys(filters).length > 0) {
        saveRecentSearch(promptToRun);
        setIsOpen(false);
        window.dispatchEvent(new CustomEvent('omni:apply-spatial-filters', { detail: filters }));
        if (!location.pathname.includes('/map')) {
          navigate('/app/map', { state: { spatialFilters: filters } });
        }
      } else {
        setAiError('Could not extract spatial filters from query. Try specifying a suburb, zoning, or price.');
      }
    } catch (e: any) {
      setAiError(e?.message || 'Failed to process AI spatial query.');
    } finally {
      setIsAiProcessing(false);
    }
  };

  const getParcelCompareId = useCallback((hit: any): string => {
    return String(hit?.objectID || hit?.id || hit?.erfNumber || '').trim();
  }, []);

  const isParcelAlreadyComparing = useCallback(
    (hit: any): boolean => {
      if (!compareState) return false;
      const id = getParcelCompareId(hit);
      if (!id) return false;
      if (compareState.isComparing(id)) return true;
      const normalized = id.replace(/^cct-/i, '').toLowerCase();
      return compareState.compareItems.some(
        (item) =>
          item.type === 'parcel' &&
          item.id.replace(/^cct-/i, '').toLowerCase() === normalized,
      );
    },
    [compareState, getParcelCompareId],
  );

  const isSuburbAlreadyComparing = useCallback(
    (suburbName: string): boolean => {
      if (!compareState) return false;
      const slug = toAreaSlug(suburbName);
      if (!slug) return false;
      if (compareState.isComparing(slug)) return true;
      const normalized = normalizeAreaSlug(slug).toLowerCase();
      return compareState.compareItems.some(
        (item) =>
          item.type === 'area' &&
          normalizeAreaSlug(item.id).toLowerCase() === normalized,
      );
    },
    [compareState],
  );

  const handleAddSuburbToCompare = useCallback(
    (suburbItem: SuburbListItem) => {
      if (!compareState) return;
      const cleaned = suburbItem.suburb.trim();
      const slug = toAreaSlug(cleaned);
      if (!cleaned || !slug) return;
      if (isSuburbAlreadyComparing(cleaned)) {
        setCompareStatusAnnouncement(`${cleaned} is already in comparison.`);
        return;
      }
      if (compareState.compareItems.length >= MAX_COMPARE_ITEMS) {
        setIsOpen(false);
        toast({
          title: 'Comparison list full',
          description: `You can compare up to ${MAX_COMPARE_ITEMS} items at once.`,
        } as any);
        return;
      }

      const subtitle =
        suburbItem.medianValueZar != null
          ? `Median R ${Math.round(suburbItem.medianValueZar).toLocaleString('en-ZA')}`
          : 'Suburb area profile';

      const compareItem: CompareItem = {
        id: slug,
        type: 'area',
        title: cleaned,
        subtitle,
        projectId: null,
        data: {
          suburb: cleaned,
          medianValueZar: suburbItem.medianValueZar ?? null,
          zarPerSqm: suburbItem.zarPerSqm ?? null,
          propertyCount: suburbItem.propertyCount ?? null,
          valueChangePct: suburbItem.valueChangePct ?? null,
          provenanceBadge: suburbItem.provenanceBadge ?? null,
        },
      };

      compareState.addToCompare(compareItem);
      saveRecentSearch(cleaned);
      const nextCount = compareState.compareItems.length + 1;
      if (nextCount >= MAX_COMPARE_ITEMS) {
        setIsOpen(false);
        toast({
          title: 'Comparison list full',
          description: `Added ${cleaned}. All ${MAX_COMPARE_ITEMS} of ${MAX_COMPARE_ITEMS} comparison slots are filled.`,
        } as any);
      } else {
        setCompareStatusAnnouncement(
          `Added ${cleaned} to comparison. ${nextCount} of ${MAX_COMPARE_ITEMS} slots used.`,
        );
      }
    },
    [compareState, isSuburbAlreadyComparing, saveRecentSearch, toast],
  );

  const handleAddParcelHitToCompare = useCallback(
    async (rawHit: any) => {
      if (!compareState) return;
      let hit = rawHit;
      if (isParcelAlreadyComparing(hit)) {
        const label = hit.erfNumber ? `Erf ${hit.erfNumber}` : (hit.name || 'Parcel');
        setCompareStatusAnnouncement(`${label} is already in comparison.`);
        return;
      }
      if (compareState.compareItems.length >= MAX_COMPARE_ITEMS) {
        setIsOpen(false);
        toast({
          title: 'Comparison list full',
          description: `You can compare up to ${MAX_COMPARE_ITEMS} items at once.`,
        } as any);
        return;
      }

      if (hit._isGooglePlace && hit._placePrediction) {
        try {
          const res = await fetchWithAuthRetry(`/api/maps/places/${hit._placePrediction.placeId}`);
          if (res.ok) {
            const details = await res.json();
            const loc = details.location || details.geometry?.location || details?.places?.[0]?.location;
            const lat = loc?.latitude ?? loc?.lat ?? details.lat;
            const lng = loc?.longitude ?? loc?.lng ?? details.lng;
            if (typeof lat === 'number' && typeof lng === 'number') {
              const coords: LngLatTuple = [lng, lat];
              if (!isValidLngLat(coords)) {
                toast({ title: 'Invalid location', description: 'Selected place has invalid coordinates and was rejected.', variant: 'destructive' } as any);
                return;
              }
              hit = { ...hit, lat, lng, center: { lat, lng } };
            }
            hit.formattedAddress = details.formattedAddress || details.displayName?.text || hit.formattedAddress;
          }
          resetSessionToken();
        } catch (err) {
          console.warn('Place details fetch error', err);
          toast({ title: 'Place details failed', description: 'Could not load place details.', variant: 'destructive' } as any);
          return;
        }
      }

      const lng = hit.lng ?? hit._geoloc?.lng ?? hit.location?.lng ?? hit.center?.lng ?? (hit.geometry?.coordinates && hit.geometry.coordinates[0]);
      const lat = hit.lat ?? hit._geoloc?.lat ?? hit.location?.lat ?? hit.center?.lat ?? (hit.geometry?.coordinates && hit.geometry.coordinates[1]);
      if (typeof lng === 'number' && typeof lat === 'number') {
        const coords: LngLatTuple = [lng, lat];
        if (!isValidLngLat(coords)) {
          toast({ title: 'Invalid coordinates', description: `Selection [${lng}, ${lat}] rejected per EPSG:4326 guards.`, variant: 'destructive' } as any);
          return;
        }
        try {
          assertValidLngLat(coords, 'selection');
        } catch (e: any) {
          toast({ title: 'Coordinate error', description: e.message, variant: 'destructive' } as any);
          return;
        }
      }

      const id = getParcelCompareId(hit) || `erf-${Date.now()}`;
      const title = hit.erfNumber ? `Erf ${hit.erfNumber}` : (hit.name || `Parcel ${id}`);
      const subtitle = hit.formattedAddress || hit.address?.street || hit.suburb || undefined;

      const compareItem: CompareItem = {
        id,
        type: 'parcel',
        title,
        ...(subtitle ? { subtitle } : {}),
        projectId: null,
        data: {
          id,
          erfNumber: hit.erfNumber ?? null,
          address: hit.formattedAddress || hit.address?.street || hit.name || null,
          suburb: hit.suburb || hit.allotmentArea || null,
          allotmentArea: hit.allotmentArea || hit.suburb || null,
          municipality: hit.municipality || 'City of Cape Town',
          zoning: hit.zoning || hit.zoningCode || null,
          lastValuation: hit.lastValuation ?? hit.valuationZar ?? hit.price ?? null,
          areaSqm: hit.areaSqm ?? hit.extentSqm ?? hit.extentM2 ?? hit.properties?.SHAPE_Area ?? null,
          sg26Code: hit.sg26Code ?? null,
          ...(typeof lng === 'number' && typeof lat === 'number' ? { center: { lng, lat } } : {}),
        },
      };

      compareState.addToCompare(compareItem);
      saveRecentSearch(hit.formattedAddress || hit.address?.street || hit.name || hit.erfNumber || query);
      const nextCount = compareState.compareItems.length + 1;
      if (nextCount >= MAX_COMPARE_ITEMS) {
        setIsOpen(false);
        toast({
          title: 'Comparison list full',
          description: `Added ${title}. All ${MAX_COMPARE_ITEMS} of ${MAX_COMPARE_ITEMS} comparison slots are filled.`,
        } as any);
      } else {
        setCompareStatusAnnouncement(
          `Added ${title} to comparison. ${nextCount} of ${MAX_COMPARE_ITEMS} slots used.`,
        );
      }
    },
    [compareState, getParcelCompareId, isParcelAlreadyComparing, query, resetSessionToken, saveRecentSearch, toast],
  );

  const handleOpenAreaProfile = useCallback(
    (suburbName: string) => {
      const cleaned = suburbName.trim();
      if (!cleaned) return;
      saveRecentSearch(cleaned);
      setIsOpen(false);
      navigate(`/app/areas/${toAreaSlug(cleaned)}`);
    },
    [navigate, saveRecentSearch],
  );

  const handleFocusSuburbOnMap = useCallback(
    (suburbName: string) => {
      const cleaned = suburbName.trim();
      if (!cleaned) return;
      saveRecentSearch(cleaned);
      setIsOpen(false);
      navigate(`/app/map?allotmentArea=${encodeURIComponent(cleaned)}`);
    },
    [navigate, saveRecentSearch],
  );

  // Handle item selection (Erf, Address, Place) — EPSG guarded, tenant-agnostic
  const handleSelectHit = async (hit: any) => {
    if (isCompareMode) {
      await handleAddParcelHitToCompare(hit);
      return;
    }

    // Google Place needs detail fetch
    if (hit._isGooglePlace && hit._placePrediction) {
      try {
        const res = await fetchWithAuthRetry(`/api/maps/places/${hit._placePrediction.placeId}`);
        if (res.ok) {
          const details = await res.json();
          const loc = details.location || details.geometry?.location || details?.places?.[0]?.location;
          const lat = loc?.latitude ?? loc?.lat ?? details.lat;
          const lng = loc?.longitude ?? loc?.lng ?? details.lng;
          if (typeof lat === 'number' && typeof lng === 'number') {
            const coords: LngLatTuple = [lng, lat];
            if (!isValidLngLat(coords)) {
              toast({ title: 'Invalid location', description: 'Selected place has invalid coordinates and was rejected.', variant: 'destructive' } as any);
              return;
            }
            hit = { ...hit, lat, lng, center: { lat, lng }, geometry: { type: 'Point', coordinates: [lng, lat] } };
          }
          hit.formattedAddress = details.formattedAddress || details.displayName?.text || hit.formattedAddress;
        }
        resetSessionToken();
      } catch (err) {
        console.warn('Place details fetch error', err);
        toast({ title: 'Place details failed', description: 'Could not load place details.', variant: 'destructive' } as any);
        return;
      }
    }

    // Lazy-load polygon geometry for instant cadastre records if needed
    if ((hit._isInstantCadastre || hit.isOffline) && (!hit.geometry || hit.geometry.type === 'Point')) {
      try {
        const geom = await getOfflineGeometry(hit.objectID || hit.id);
        if (geom) {
          hit = { ...hit, geometry: geom };
        }
      } catch (_e) {
        // fallback point geometry handled below
      }
    }

    saveRecentSearch(hit.formattedAddress || hit.address?.street || hit.name || hit.erfNumber || query);
    setIsOpen(false);

    const lng = hit.lng ?? hit._geoloc?.lng ?? hit.location?.lng ?? hit.center?.lng ?? (hit.geometry?.coordinates && hit.geometry.coordinates[0]);
    const lat = hit.lat ?? hit._geoloc?.lat ?? hit.location?.lat ?? hit.center?.lat ?? (hit.geometry?.coordinates && hit.geometry.coordinates[1]);
    if (typeof lng === 'number' && typeof lat === 'number') {
      const coords: LngLatTuple = [lng, lat];
      if (!isValidLngLat(coords)) {
        toast({ title: 'Invalid coordinates', description: `Selection [${lng}, ${lat}] rejected per EPSG:4326 guards.`, variant: 'destructive' } as any);
        return;
      }
      try { assertValidLngLat(coords, 'selection'); } catch (e: any) {
        toast({ title: 'Coordinate error', description: e.message, variant: 'destructive' } as any);
        return;
      }
    }

    const formattedRecord: ParcelRecord = {
      id: hit.objectID || hit.id || `erf-${Date.now()}`,
      erfNumber: hit.erfNumber || hit.name || `Erf ${hit.objectID || hit.id || ''}`,
      allotmentArea: hit.allotmentArea || hit.suburb || 'Cape Town',
      address: hit.formattedAddress || hit.address?.street || hit.name || (lat && lng ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : 'Cape Town Property'),
      suburb: hit.suburb || hit.allotmentArea || 'Cape Town',
      municipality: hit.municipality || 'City of Cape Town',
      zoning: hit.zoning || hit.zoningCode || 'SR1',
      lastValuation: hit.lastValuation || hit.valuationZar || hit.price || 2500000,
      areaSqm: hit.areaSqm || hit.extentSqm || hit.extentM2 || hit.properties?.SHAPE_Area || 500,
      center: lng && lat ? { lng, lat } : undefined,
      geometry: hit.geometry || (lng && lat ? { type: 'Point', coordinates: [lng, lat] } : undefined),
      properties: hit
    };

    if (onSelectResult) {
      onSelectResult(formattedRecord);
    }
    window.dispatchEvent(new CustomEvent('omni:focus-erf', { detail: formattedRecord }));
    // Also emit map:center-on-feature for MapPage listeners
    if (lng && lat) {
      window.dispatchEvent(new CustomEvent('map:center-on-feature', { detail: { geometry: formattedRecord.geometry, parcelId: formattedRecord.id } }));
    }
    if (!location.pathname.includes('/map')) {
      navigate('/app/map', { state: buildParcelFocusHandoff({ parcel: formattedRecord }) });
    }
  };

  // Handle Layer Toggle
  const handleToggleLayerItem = (layerId: string) => {
    if (onToggleLayer) {
      onToggleLayer(layerId);
    }
    window.dispatchEvent(new CustomEvent('omni:toggle-layer', { detail: { layerId } }));
  };

  // Voice Search via Web Speech API
  const toggleVoiceListening = () => {
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) return;
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = 'en-ZA';
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onstart = () => setIsListening(true);
      recognition.onend = () => setIsListening(false);
      recognition.onerror = () => setIsListening(false);
      recognition.onresult = (event: any) => {
        const transcript = event.results[0]?.[0]?.transcript;
        if (transcript) {
          setQuery(transcript);
          if (filterMode === 'ai') {
            handleExecuteAiQuery(transcript);
          }
        }
      };
      recognitionRef.current = recognition;
      recognition.start();
    } catch (e) {
      console.warn('Voice recognition error:', e);
      setIsListening(false);
    }
  };

  // Preset AI Spatial Query prompts
  const AI_PRESET_PROMPTS = [
    'Show commercial zoned properties in CBD above R10M',
    'Find residential plots in Camps Bay with ocean proximity',
    'Display vacant land parcels in Bellville under R3M',
    'Highlight properties with high flood risk in False Bay'
  ];

  // Helper for extracting SG26 code
  const extractSg26 = (hit: any): string | null => {
    const candidates = [
      hit.sg26Code,
      hit.SG26_CODE,
      hit.properties?.SG26_CODE,
      hit.properties?.sg26Code
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c.length === 26) return c;
    }
    const erf = hit.erfNumber || hit.properties?.TAG_VALUE || hit.properties?.ERF_NO;
    if (erf && erf !== 'Unknown') {
      return formatSg26Code(erf);
    }
    return null;
  };

  // Helper for extracting zoning and styling pill
  const extractZoningBadge = (hit: any) => {
    const rawZoning = hit.zoning || hit.zoningCode || hit.zoningCategory || hit.properties?.ZONING || hit.properties?.zoningCode || hit.properties?.INT_ZONE_DESC;
    if (!rawZoning) return null;
    const z = String(rawZoning).trim();
    const upper = z.toUpperCase();
    let style = "bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-500/20";
    if (upper.startsWith('SR')) {
      style = "bg-state-success/10 text-state-success border-state-success/20";
    } else if (upper.startsWith('GR')) {
      style = "bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-500/20";
    } else if (upper.startsWith('GB') || upper.startsWith('MU')) {
      style = "bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-500/20";
    } else if (upper.startsWith('GI') || upper.startsWith('IND')) {
      style = "bg-state-warning/10 text-state-warning border-state-warning/20";
    } else if (upper.startsWith('OS')) {
      style = "bg-state-success/10 text-state-success border-state-success/20";
    }
    return { code: z, style };
  };

  // Helper for low-lying stormwater catchment check
  const isStormwaterRisk = (hit: any): boolean => {
    const sub = String(hit.suburb || hit.allotmentArea || hit.formattedAddress || hit.address || '');
    return isCapeFlatsLowLyingCatchment(sub, undefined, Boolean(hit.floodHazardArea));
  };

  // Helper for extracting extent/area in m² formatted with .toLocaleString() m²
  const extractAreaSqm = (hit: any): string | null => {
    const rawArea =
      hit.extentSqm ??
      hit.areaSqm ??
      hit.extentM2 ??
      hit.properties?.SHAPE_Area ??
      hit.properties?.OFC_AREA ??
      hit.properties?.['SHAPE.STArea()'] ??
      hit.properties?.extentSqm ??
      hit.properties?.areaSqm ??
      hit.properties?.extentM2;

    if (rawArea === undefined || rawArea === null || rawArea === '') return null;
    const num = typeof rawArea === 'number' ? rawArea : parseFloat(String(rawArea));
    if (isNaN(num) || num <= 0) return null;
    return `${Math.round(num).toLocaleString()} m²`;
  };

  // Helper for determining data confidence tier and truthful provenance source
  const extractConfidenceTier = (hit: any): DataConfidenceTier =>
    resolveSearchHitConfidence(hit).tier;

  const extractConfidenceSource = (hit: any): string =>
    resolveSearchHitConfidence(hit).source;

  const totalSearching = isSearching || isGoogleSearching;

  const showPagesSection =
    !isCompareMode && (filterMode === 'pages' || filterMode === 'all') && matchingPages.length > 0;
  const showSuburbsSection =
    (filterMode === 'all' || filterMode === 'address') && matchingSuburbs.length > 0;
  const showParcelsSection =
    (filterMode === 'address' || filterMode === 'places' || filterMode === 'all') &&
    combinedAddressResults.length > 0;

  const visiblePagesCount = showPagesSection ? matchingPages.length : 0;
  const visibleSuburbsCount = showSuburbsSection ? matchingSuburbs.length : 0;

  const selectableOptionIds = useMemo(() => {
    if (filterMode === 'ai' || filterMode === 'layers') return [];
    const ids: string[] = [];
    if (showPagesSection) {
      for (let i = 0; i < matchingPages.length; i += 1) {
        ids.push(`${searchInputId}-option-page-${i}`);
      }
    }
    if (showSuburbsSection) {
      for (let i = 0; i < matchingSuburbs.length; i += 1) {
        ids.push(`${searchInputId}-option-suburb-${i}`);
      }
    }
    if (showParcelsSection) {
      for (let i = 0; i < combinedAddressResults.length; i += 1) {
        ids.push(`${searchInputId}-option-parcel-${i}`);
      }
    }
    return ids;
  }, [
    filterMode,
    showPagesSection,
    showSuburbsSection,
    showParcelsSection,
    matchingPages.length,
    matchingSuburbs.length,
    combinedAddressResults.length,
    searchInputId,
  ]);

  const hasSelectableOptions = selectableOptionIds.length > 0;
  const effectiveSelectedIndex = hasSelectableOptions
    ? Math.min(Math.max(selectedIndex, 0), selectableOptionIds.length - 1)
    : -1;
  const activeOptionId =
    effectiveSelectedIndex >= 0 ? selectableOptionIds[effectiveSelectedIndex] : undefined;

  // Clamp selectedIndex when the combined selectable option count changes
  useEffect(() => {
    if (selectableOptionIds.length === 0) {
      if (selectedIndex !== 0) setSelectedIndex(0);
    } else if (selectedIndex >= selectableOptionIds.length) {
      setSelectedIndex(selectableOptionIds.length - 1);
    }
  }, [selectableOptionIds.length, selectedIndex]);

  const trimmedQuery = query.trim();
  const hasEmptySearchState = Boolean(
    trimmedQuery &&
      !totalSearching &&
      !isAiProcessing &&
      filterMode !== 'ai' &&
      matchingPages.length === 0 &&
      matchingSuburbs.length === 0 &&
      combinedAddressResults.length === 0 &&
      matchingLayers.length === 0,
  );

  const liveStatusMessage = useMemo(() => {
    if (compareStatusAnnouncement) return compareStatusAnnouncement;
    if (isListening) return 'Listening for voice search.';
    if (isAiProcessing) return 'Processing AI spatial query.';
    if (totalSearching) return 'Searching results.';
    if (hasEmptySearchState) return `No results found for "${trimmedQuery}".`;
    if (!isCompareMode && filterMode === 'layers' && matchingLayers.length > 0) {
      return `${matchingLayers.length} map ${matchingLayers.length === 1 ? 'layer' : 'layers'} available.`;
    }
    if (hasSelectableOptions) {
      const count = selectableOptionIds.length;
      return `${count} ${count === 1 ? 'result' : 'results'} available.`;
    }
    return voiceStatusAnnouncement;
  }, [
    compareStatusAnnouncement,
    isListening,
    isAiProcessing,
    totalSearching,
    hasEmptySearchState,
    trimmedQuery,
    isCompareMode,
    filterMode,
    matchingLayers.length,
    hasSelectableOptions,
    selectableOptionIds.length,
    voiceStatusAnnouncement,
  ]);

  return (
    <>
      {/* 1. Primary Search Trigger Input (Docked in Header / Toolbar) */}
      <div
        className={cn(
          "relative flex items-center min-h-[44px] h-auto min-w-0 w-auto sm:w-full max-w-md bg-surface-100/90 hover:bg-surface-200/80 border border-surface-200 rounded-xl p-0 sm:px-3 sm:py-1.5 transition-all duration-200 shadow-xs group",
          className
        )}
      >
        <button
          type="button"
          onClick={(e) => openDefaultPalette(e.currentTarget)}
          aria-label="Search pages, address, erf, AI spatial query, layers"
          className="flex items-center justify-center sm:justify-start sm:flex-1 shrink-0 min-w-[44px] sm:min-w-0 min-h-[44px] h-auto text-left bg-transparent border-none p-0 cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <Search className="w-4 h-4 text-surface-500 group-hover:text-primary-500 transition-colors shrink-0 sm:mr-2" />
          <span className="hidden sm:inline text-xs text-surface-700 select-none whitespace-normal break-words leading-snug pr-2 flex-1 min-w-0 font-medium">
            Search pages, address, erf, AI spatial query, layers
          </span>
        </button>
        <div className="hidden sm:flex items-center gap-1.5 shrink-0 ml-2 pointer-events-none">
          <kbd aria-hidden="true" className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono font-bold text-surface-700 bg-surface-200/60 border border-surface-300/60 rounded shadow-2xs">
            <span>⌘</span>
            <span>K</span>
          </kbd>
        </div>
      </div>

      {/* 2. Full Omni-Search Command Palette Modal Dialog */}
      {isOpen && (
        <OmniSearchErrorBoundary onClose={() => setIsOpen(false)}>
          <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogContent
              ref={paletteRef}
              size="2xl"
              align="top"
              hideCloseButton
              aria-label="Omni-search command palette"
              data-overlay-id="omni-search"
              data-overlay-modal-lock="true"
              className="bg-surface-50 border-surface-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh] p-0 gap-0"
            >
              <DialogTitle className="sr-only">
                {isCompareMode ? 'Add items to comparison' : 'Omni-search command palette'}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {isCompareMode
                  ? `Search parcels and suburbs to add to your comparison list. ${compareItems.length} of ${MAX_COMPARE_ITEMS} slots used.`
                  : 'Search addresses, erf parcels, Google Places, AI spatial queries, or map layers.'}
              </DialogDescription>
            {isCompareMode && (
              <div
                data-testid="omni-compare-banner"
                className="px-3 sm:px-4 py-2.5 border-b border-border-default bg-primary-500/10 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Layers className="w-4 h-4 text-primary-700 dark:text-primary-300 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-semibold text-fg-primary shrink-0">
                    Add to Comparison
                  </span>
                  <span className="text-xs text-fg-secondary hidden sm:inline truncate">
                    Select parcels or suburbs to append
                  </span>
                </div>
                <span
                  data-testid="omni-compare-slot-badge"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-elevated text-primary-700 dark:text-primary-300 border border-primary-500/20 shrink-0 whitespace-nowrap"
                >
                  <span>{compareItems.length} of {MAX_COMPARE_ITEMS}</span>
                  <span className="text-fg-secondary font-normal">
                    · {remainingCompareSlots === 0
                      ? 'Full'
                      : `${remainingCompareSlots} ${remainingCompareSlots === 1 ? 'slot' : 'slots'} left`}
                  </span>
                </span>
              </div>
            )}
            {/* Header Search Bar */}
            <div className="p-3 sm:p-4 border-b border-surface-200 flex items-center gap-3 bg-surface-100/50 focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-inset">
              <Search className="w-5 h-5 text-primary-500 shrink-0" />
              <input
                ref={inputRef}
                id={searchInputId}
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={hasSelectableOptions}
                aria-controls={listboxId}
                aria-activedescendant={activeOptionId}
                value={query}
                aria-label={
                  isCompareMode
                    ? 'Search parcels or suburbs to add to comparison'
                    : 'Search address, erf, AI spatial query, or layers'
                }
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (compareStatusAnnouncement) setCompareStatusAnnouncement('');
                }}
                onKeyDown={(e) => {
                  const activeIdx = effectiveSelectedIndex >= 0 ? effectiveSelectedIndex : 0;
                  if (e.key === 'Enter') {
                    if (!isCompareMode && filterMode === 'ai') {
                      handleExecuteAiQuery();
                    } else if (!isCompareMode && filterMode === 'pages' && matchingPages.length > 0) {
                      handleSelectPage(matchingPages[activeIdx] || matchingPages[0]);
                    } else if (visiblePagesCount > 0 && activeIdx < visiblePagesCount) {
                      handleSelectPage(matchingPages[activeIdx]);
                    } else if (
                      visibleSuburbsCount > 0 &&
                      activeIdx >= visiblePagesCount &&
                      activeIdx < visiblePagesCount + visibleSuburbsCount
                    ) {
                      const suburbIdx = activeIdx - visiblePagesCount;
                      const chosen = matchingSuburbs[suburbIdx] || matchingSuburbs[0];
                      if (chosen) {
                        if (isCompareMode) {
                          handleAddSuburbToCompare(chosen);
                        } else {
                          handleOpenAreaProfile(chosen.suburb);
                        }
                      }
                    } else if (showParcelsSection && combinedAddressResults.length > 0) {
                      const parcelIdx = Math.max(0, activeIdx - visiblePagesCount - visibleSuburbsCount);
                      handleSelectHit(combinedAddressResults[parcelIdx] || combinedAddressResults[0]);
                    } else if (results.length > 0) {
                      handleSelectHit(results[activeIdx] || results[0]);
                    }
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (hasSelectableOptions) {
                      setSelectedIndex((prev) => (prev + 1) % selectableOptionIds.length);
                    } else if (!isCompareMode && filterMode === 'layers' && matchingLayers.length > 0) {
                      setSelectedIndex((prev) => (prev + 1) % matchingLayers.length);
                    }
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (hasSelectableOptions) {
                      const count = selectableOptionIds.length;
                      setSelectedIndex((prev) => (prev - 1 + count) % count);
                    } else if (!isCompareMode && filterMode === 'layers' && matchingLayers.length > 0) {
                      const count = matchingLayers.length;
                      setSelectedIndex((prev) => (prev - 1 + count) % count);
                    }
                  }
                }}
                placeholder={
                  isCompareMode
                    ? filterMode === 'places'
                      ? 'Search Google Places to add to comparison'
                      : 'Search street address, Erf number, or suburb to compare'
                    : filterMode === 'pages'
                    ? "Jump to a workspace page (e.g. Heritage, Workspaces, Solar, Tasks)"
                    : filterMode === 'address'
                    ? "Type street address, Erf number, or suburb"
                    : filterMode === 'places'
                    ? "Search Google Places (Cape Town biased)"
                    : filterMode === 'ai'
                    ? "Ask AI: 'Show GB1 commercial plots in Claremont under R8M'"
                    : filterMode === 'layers'
                    ? "Filter map layers & stylers by name"
                    : "Search pages, addresses, erf plots, places, or layers"
                }
                className="flex-1 bg-transparent border-none outline-none text-sm sm:text-base text-surface-900 placeholder-surface-400 font-medium"
              />
              {totalSearching || isAiProcessing ? (
                <Loader2 className="w-4 h-4 text-primary-500 animate-spin shrink-0" aria-hidden="true" />
              ) : query ? (
                <IconButton
                  type="button"
                  size="compact"
                  icon={X}
                  label="Clear query"
                  onClick={() => setQuery('')}
                  className="text-surface-400 hover:text-surface-600 rounded-md"
                />
              ) : null}
              {speechRecognitionCtor && (
                <IconButton
                  type="button"
                  size="compact"
                  icon={isListening ? Mic : MicOff}
                  label="Voice search"
                  title={isListening ? "Stop voice search" : "Voice search (en-ZA)"}
                  aria-pressed={isListening}
                  onClick={toggleVoiceListening}
                  className={cn(
                    "rounded-lg border",
                    isListening
                      ? "bg-state-error-bg border-state-error-border text-state-error animate-pulse"
                      : "border-surface-200 text-surface-400 hover:text-surface-600 hover:bg-surface-100"
                  )}
                />
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="px-2 py-1 text-xs font-semibold text-surface-400 hover:text-surface-700 rounded-lg hover:bg-surface-100 transition-colors"
              >
                Esc
              </button>
            </div>

            {/* Quick Filter Chips — single Cmd+K listener, places mode integrated */}
            <div
              role="group"
              aria-label="Search mode"
              className="px-3 sm:px-4 py-2 border-b border-surface-200 bg-surface-100/40 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar"
            >
              <span className="text-[10px] font-bold text-surface-400 uppercase tracking-widest mr-1 shrink-0">
                Mode:
              </span>
              {!isCompareMode && (
                <button
                  type="button"
                  aria-pressed={filterMode === 'all'}
                  onClick={() => {
                    setFilterMode('all');
                    setSelectedIndex(0);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    filterMode === 'all'
                      ? "bg-primary-600 text-white shadow-xs"
                      : "bg-surface-100 text-surface-700 hover:bg-surface-200 hover:text-surface-900 border border-surface-200/60"
                  )}
                >
                  <Compass className="w-3 h-3" aria-hidden="true" />
                  <span>All</span>
                </button>
              )}
              {!isCompareMode && (
                <button
                  type="button"
                  aria-pressed={filterMode === 'pages'}
                  onClick={() => {
                    setFilterMode('pages');
                    setSelectedIndex(0);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    filterMode === 'pages'
                      ? "bg-primary-600 text-white shadow-xs"
                      : "bg-surface-100 text-surface-700 hover:bg-surface-200 hover:text-surface-900 border border-surface-200/60"
                  )}
                >
                  <Navigation className="w-3 h-3" aria-hidden="true" />
                  <span>Pages</span>
                </button>
              )}
              <button
                type="button"
                aria-pressed={filterMode === 'address'}
                onClick={() => {
                  setFilterMode('address');
                  setSelectedIndex(0);
                }}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  filterMode === 'address'
                    ? "bg-primary-600 text-white shadow-xs"
                    : "bg-surface-100 text-surface-700 hover:bg-surface-200 hover:text-surface-900 border border-surface-200/60"
                )}
              >
                <MapPin className="w-3 h-3 text-state-error" aria-hidden="true" />
                <span>Address / Erf Number</span>
              </button>
              <button
                type="button"
                aria-pressed={filterMode === 'places'}
                onClick={() => {
                  setFilterMode('places');
                  setSelectedIndex(0);
                }}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  filterMode === 'places'
                    ? "bg-primary-600 text-white shadow-xs"
                    : "bg-surface-100 text-surface-700 hover:bg-surface-200 hover:text-surface-900 border border-surface-200/60"
                )}
              >
                <Search className="w-3 h-3 text-primary-400" aria-hidden="true" />
                <span>Places (Google)</span>
              </button>
              {!isCompareMode && (
                <button
                  type="button"
                  aria-pressed={filterMode === 'ai'}
                  onClick={() => {
                    setFilterMode('ai');
                    setSelectedIndex(0);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    filterMode === 'ai'
                      ? "bg-primary-600 text-white shadow-xs"
                      : "bg-surface-100 text-surface-700 hover:bg-surface-200 hover:text-surface-900 border border-surface-200/60"
                  )}
                >
                  <span>AI spatial query</span>
                </button>
              )}
              {!isCompareMode && (
                <button
                  type="button"
                  aria-pressed={filterMode === 'layers'}
                  onClick={() => {
                    setFilterMode('layers');
                    setSelectedIndex(0);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                    filterMode === 'layers'
                      ? "bg-primary-600 text-white shadow-xs"
                      : "bg-surface-100 text-surface-700 hover:bg-surface-200 hover:text-surface-900 border border-surface-200/60"
                  )}
                >
                  <Layers className="w-3 h-3 text-state-success" aria-hidden="true" />
                  <span>Layer & Styler Filter</span>
                </button>
              )}
            </div>

            {/* Results Body */}
            <div className="flex-1 overflow-y-auto p-2 sm:p-3 divide-y divide-border-default">
              {/* Programmatic listbox owning selectable option IDs across Pages, Suburbs, and Parcels while keeping secondary action buttons outside role="listbox" and role="option" */}
              {hasSelectableOptions && (
                <div
                  id={listboxId}
                  role="listbox"
                  aria-label="Search results"
                  aria-owns={selectableOptionIds.join(' ')}
                  className="sr-only"
                />
              )}

              {/* AI Query Mode View */}
              {!isCompareMode && filterMode === 'ai' && (
                <div className="space-y-3 p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5">
                      Natural Language Spatial Synthesis
                    </span>
                    {query && (
                      <button
                        onClick={() => handleExecuteAiQuery()}
                        disabled={isAiProcessing}
                        className="px-3 py-1 bg-primary-500 hover:bg-primary-600 text-white text-xs font-bold rounded-lg shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                        title="Execute Query: Natural Language Spatial Synthesis"
                        aria-label="Execute Query: Natural Language Spatial Synthesis"
                      >
                        {isAiProcessing ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" /> : <CornerDownLeft className="w-3 h-3" aria-hidden="true" />}
                        <span>Execute Query</span>
                      </button>
                    )}
                  </div>
                  {aiError && (
                    <InlineAlert variant="error" className="rounded-xl">
                      {aiError}
                    </InlineAlert>
                  )}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold text-surface-500 uppercase tracking-widest block pl-1">
                      Recommended Query Prompts:
                    </span>
                    {AI_PRESET_PROMPTS.map((prompt, idx) => (
                      <button
                        key={idx}
                        onClick={() => {
                          setQuery(prompt);
                          handleExecuteAiQuery(prompt);
                        }}
                        className="w-full text-left px-3 py-2.5 rounded-xl bg-surface-100/60 hover:bg-primary-50 hover:border-primary-300 border border-surface-200/50 transition-all flex items-center justify-between group cursor-pointer"
                      >
                        <span className="text-xs font-medium text-surface-800 group-hover:text-primary-700">
                          "{prompt}"
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-surface-400 group-hover:text-primary-500 transition-transform group-hover:translate-x-0.5" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Workspace Pages Mode / All Mode Page Results */}
              {showPagesSection && (
                <div role="group" aria-labelledby={pagesGroupLabelId} className="space-y-1 p-2">
                  <span
                    id={pagesGroupLabelId}
                    className="text-[11px] font-bold text-surface-500 uppercase tracking-wider flex items-center gap-1.5 pb-1"
                  >
                    <Navigation className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                    Workspace Pages ({matchingPages.length})
                  </span>
                  {matchingPages.map((page, idx) => {
                    const PageIcon = page.icon;
                    const isSelected = effectiveSelectedIndex === idx;
                    const optionId = `${searchInputId}-option-page-${idx}`;
                    return (
                      <button
                        key={page.fullPath}
                        id={optionId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => handleSelectPage(page)}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        className={cn(
                          "w-full text-left flex items-center justify-between p-2.5 min-h-[44px] rounded-xl hover:bg-primary-50 dark:hover:bg-primary-950/40 border border-transparent hover:border-primary-200 dark:hover:border-primary-800 transition-all cursor-pointer group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                          isSelected && "bg-primary-50/70 dark:bg-primary-950/30 border-primary-300 dark:border-primary-800"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="p-2 rounded-lg bg-surface-100 dark:bg-surface-200 text-primary-600 dark:text-primary-400 group-hover:bg-primary-100 dark:group-hover:bg-primary-900/40 transition-colors shrink-0">
                            <PageIcon className="w-4 h-4" />
                          </div>
                          <div className="flex flex-col min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs font-bold text-surface-900 truncate">
                                {page.label}
                              </span>
                              <span className="text-[10px] font-mono text-surface-500 truncate">
                                {page.fullPath}
                              </span>
                            </div>
                            <span className="text-[11px] text-surface-600 truncate">
                              {page.description}
                            </span>
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-surface-500 group-hover:text-primary-500 transition-transform group-hover:translate-x-0.5 shrink-0 ml-2" />
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Layer & Styler Mode View */}
              {!isCompareMode && (filterMode === 'layers' || (filterMode === 'all' && matchingLayers.length > 0)) && (
                <div className="space-y-1.5 p-2">
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-state-success" />
                      Map Layers & Stylers ({matchingLayers.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {matchingLayers.map((layer) => {
                      const isActive = activeLayers.includes(layer.id);
                      return (
                        <button
                          key={layer.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => handleToggleLayerItem(layer.id)}
                          className={cn(
                            "flex w-full items-center justify-between p-2.5 rounded-xl border transition-all cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            isActive
                              ? "bg-state-success/15 border-state-success/30"
                              : "bg-surface-100/50 border-surface-200 hover:bg-surface-200/60"
                          )}
                          title={isActive ? `Disable ${layer.name} layer` : `Enable ${layer.name} layer`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: layer.color && layer.color !== 'transparent' ? layer.color : '#0ea5e9' }}
                              aria-hidden="true"
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-semibold text-surface-900 truncate" title={layer.name}>
                                {layer.name}
                              </span>
                              <span className="text-caption font-mono text-surface-400 truncate">
                                {layer.id}
                              </span>
                            </div>
                          </div>
                          <span
                            aria-hidden="true"
                            className={cn(
                              "p-1 rounded-md shrink-0 ml-2",
                              isActive
                                ? "text-state-success bg-state-success-bg"
                                : "text-surface-400"
                            )}
                          >
                            {isActive ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Suburb & Area Profiles — direct /app/areas/:slug navigation alongside map focus */}
              {showSuburbsSection && (
                <div role="group" aria-labelledby={suburbsGroupLabelId} className="space-y-1 p-2">
                  <span
                    id={suburbsGroupLabelId}
                    className="text-[11px] font-bold text-surface-500 uppercase tracking-wider flex items-center gap-1.5 pb-1"
                  >
                    <MapPinned className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                    Suburbs &amp; Areas ({matchingSuburbs.length})
                  </span>
                  {matchingSuburbs.map((suburbItem, idx) => {
                    const rowIndex = visiblePagesCount + idx;
                    const isSelected = effectiveSelectedIndex === rowIndex;
                    const optionId = `${searchInputId}-option-suburb-${idx}`;
                    const alreadyAdded = isCompareMode && isSuburbAlreadyComparing(suburbItem.suburb);
                    return (
                      <div
                        key={suburbItem.suburb}
                        onMouseEnter={() => setSelectedIndex(rowIndex)}
                        className={cn(
                          "flex items-center justify-between gap-2 p-1.5 rounded-xl border border-transparent hover:bg-primary-50 dark:hover:bg-primary-950/40 hover:border-primary-200 dark:hover:border-primary-800 transition-all",
                          isSelected && "bg-primary-50/70 dark:bg-primary-950/30 border-primary-300 dark:border-primary-800"
                        )}
                      >
                        <button
                          id={optionId}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          aria-disabled={alreadyAdded || undefined}
                          onClick={() => {
                            if (isCompareMode) {
                              handleAddSuburbToCompare(suburbItem);
                            } else {
                              handleOpenAreaProfile(suburbItem.suburb);
                            }
                          }}
                          className={cn(
                            "flex flex-1 items-center justify-between gap-3 min-w-0 min-h-[44px] px-2 py-1.5 rounded-lg text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            alreadyAdded ? "cursor-default opacity-80" : "cursor-pointer"
                          )}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div className="p-2 rounded-lg bg-muted text-primary-600 dark:text-primary-400 group-hover:bg-primary-100 dark:group-hover:bg-primary-900/40 transition-colors shrink-0">
                              <MapPinned className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="flex flex-col min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs font-bold text-fg-primary truncate">
                                  {suburbItem.suburb}
                                </span>
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-primary-100 text-primary-700 shrink-0">
                                  Area profile
                                </span>
                              </div>
                              <span className="text-[11px] text-fg-secondary truncate">
                                {suburbItem.medianValueZar != null
                                  ? `Median R ${Math.round(suburbItem.medianValueZar).toLocaleString('en-ZA')}`
                                  : 'Live suburb profile'}
                                {suburbItem.propertyCount > 0
                                  ? ` · ${suburbItem.propertyCount.toLocaleString('en-ZA')} properties`
                                  : ''}
                              </span>
                            </div>
                          </div>
                          {isCompareMode ? (
                            alreadyAdded ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-state-success-bg text-state-success border border-state-success-border shrink-0">
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                Added
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20 shrink-0">
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                Add to Compare
                              </span>
                            )
                          ) : (
                            <ArrowRight className="w-4 h-4 text-surface-400 group-hover:text-primary-500 transition-transform group-hover:translate-x-0.5 shrink-0" aria-hidden="true" />
                          )}
                        </button>
                        {!isCompareMode && (
                          <button
                            type="button"
                            onClick={() => handleFocusSuburbOnMap(suburbItem.suburb)}
                            aria-label={`View on map: ${suburbItem.suburb}`}
                            className="inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-2.5 py-2 rounded-lg border border-border-default bg-elevated text-xs font-medium text-fg-secondary hover:bg-muted hover:text-primary-700 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          >
                            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>View on map</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Address / Erf + Places Parcel Hits — unified Algolia → Google → Erf */}
              {showParcelsSection && (
                <div role="group" aria-labelledby={parcelsGroupLabelId} className="space-y-1 p-2">
                  <span
                    id={parcelsGroupLabelId}
                    className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5 pb-1"
                  >
                    <MapPin className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                    {filterMode === 'places' ? `Google Places (${googleResults.length})` : `Parcels & Places (${combinedAddressResults.length})`}
                  </span>
                  {combinedAddressResults.map((hit, idx) => {
                    const sg26 = extractSg26(hit);
                    const zoningBadge = extractZoningBadge(hit);
                    const isLowLying = isStormwaterRisk(hit);
                    const suburbName = hit.suburb || hit.allotmentArea || hit.properties?.Town_name;
                    const profileSuburb = extractSuburbLabelFromHit(hit);
                    const areaFormatted = extractAreaSqm(hit);
                    const confidenceTier = extractConfidenceTier(hit);
                    const rowIndex = visiblePagesCount + visibleSuburbsCount + idx;
                    const isSelected = effectiveSelectedIndex === rowIndex;
                    const optionId = `${searchInputId}-option-parcel-${idx}`;
                    const alreadyAdded = isCompareMode && isParcelAlreadyComparing(hit);

                    return (
                      <div
                        key={hit.objectID || hit.id || idx}
                        onMouseEnter={() => setSelectedIndex(rowIndex)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 p-1.5 rounded-xl hover:bg-primary-50 dark:hover:bg-primary-950/40 border border-transparent hover:border-primary-200 dark:hover:border-primary-800 transition-all",
                          isSelected && "bg-primary-50/70 dark:bg-primary-950/30 border-primary-300 dark:border-primary-800"
                        )}
                      >
                        <button
                          id={optionId}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          aria-disabled={alreadyAdded || undefined}
                          onClick={() => handleSelectHit(hit)}
                          className={cn(
                            "flex flex-1 items-center justify-between min-w-0 min-h-[44px] p-1.5 rounded-lg group text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            alreadyAdded ? "cursor-default opacity-80" : "cursor-pointer"
                          )}
                        >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="p-2 rounded-lg bg-muted text-primary-500 group-hover:bg-primary-100 dark:group-hover:bg-primary-900 transition-colors shrink-0">
                            <Building className="w-4 h-4" />
                          </div>
                          <div className="flex flex-col min-w-0 space-y-1 flex-1">
                            {/* Top row: Erf/Name, Instant badge, Zoning badge, Confidence badge, Suburb pill, Low-lying indicator */}
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className="text-xs font-bold text-fg-primary truncate"
                                title={sg26 ? `Surveyor-General Key: ${sg26}` : undefined}
                              >
                                {hit.erfNumber ? `Erf ${hit.erfNumber}` : (hit.name || `Parcel ${hit.objectID || hit.id}`)}
                              </span>
                              {sg26 && (
                                <span
                                  aria-label={`Surveyor-General Key: ${sg26}`}
                                  className="text-caption font-mono px-1.5 py-0.5 rounded bg-surface-200/80 text-surface-700 border border-surface-300 shrink-0 truncate max-w-[180px]"
                                  title={`Surveyor-General Key: ${sg26}`}
                                >
                                  SG: {sg26}
                                </span>
                              )}
                              {isDemoFixtureHit(hit) && (
                                <span className="text-caption font-mono px-1.5 py-0.5 rounded bg-muted text-fg-secondary border border-border-default font-semibold flex items-center gap-0.5 shrink-0">
                                  Demo
                                </span>
                              )}
                              {!isDemoFixtureHit(hit) && isCachedOfflineHit(hit) && (
                                <span className="text-caption font-mono px-1.5 py-0.5 rounded bg-state-warning/10 text-state-warning border border-state-warning/20 font-semibold flex items-center gap-0.5 shrink-0">
                                  Cached
                                </span>
                              )}
                              {hit._isGooglePlace && (
                                <span className="text-caption font-mono px-1.5 py-0.5 rounded bg-state-info/10 text-state-info border border-state-info/20 shrink-0">
                                  Google
                                </span>
                              )}
                              {zoningBadge && (
                                <span
                                  aria-label={`Zoning: ${zoningBadge.code}`}
                                  title={zoningBadge.code}
                                  className={cn("text-caption font-mono font-bold px-1.5 py-0.5 rounded border max-w-[180px] truncate", zoningBadge.style)}
                                >
                                  {zoningBadge.code}
                                </span>
                              )}
                              <ConfidenceBadge
                                tier={confidenceTier}
                                size="sm"
                                source={extractConfidenceSource(hit)}
                                className="shrink-0"
                              />
                              {suburbName && (
                                <span className="text-caption font-medium px-1.5 py-0.5 rounded bg-muted/80 text-fg-secondary border border-border-default/40 shrink-0 truncate max-w-[120px]">
                                  {suburbName}
                                </span>
                              )}
                              {isLowLying && (
                                <span className="text-caption font-semibold px-1.5 py-0.5 rounded bg-primary-500/10 text-primary-700 dark:text-state-info border border-primary-500/20 shrink-0" title="Low-lying stormwater retention basin">
                                  🌊 Low-Lying
                                </span>
                              )}
                            </div>
                            {/* Bottom row: Formatted address + Area (m²) pill */}
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[11px] text-fg-secondary truncate">
                                {hit.formattedAddress || hit.address?.street || hit.address || hit.suburb || 'City of Cape Town'}
                              </span>
                              {areaFormatted && (
                                <span
                                  className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-muted/80 text-fg-secondary border border-border-default shrink-0"
                                  title={`Cadastral Extent: ${areaFormatted}`}
                                  aria-label={`Area: ${areaFormatted}`}
                                >
                                  {areaFormatted}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {/* Right column: Last valuation (if available) + Compare badge or Arrow icon */}
                        <div className="flex items-center gap-2 shrink-0 ml-3">
                          {hit.lastValuation && (
                            <span className="text-xs font-mono font-bold text-state-success">
                              R {(Number(hit.lastValuation) / 1000000).toFixed(1)}M
                            </span>
                          )}
                          {isCompareMode ? (
                            alreadyAdded ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-state-success-bg text-state-success border border-state-success-border shrink-0">
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                Added
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20 shrink-0">
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                Add to Compare
                              </span>
                            )
                          ) : (
                            <ArrowRight className="w-4 h-4 text-surface-400 group-hover:text-primary-500 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                          )}
                        </div>
                        </button>
                        {!isCompareMode && profileSuburb && (
                          <button
                            type="button"
                            onClick={() => handleOpenAreaProfile(profileSuburb)}
                            aria-label={`Area profile: ${profileSuburb}`}
                            className="inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-2.5 py-2 rounded-lg border border-border-default bg-elevated text-xs font-medium text-primary-700 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-950/40 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          >
                            <MapPinned className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Area profile</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {totalSearching && (
                    <div className="flex items-center justify-center gap-2 py-2 text-[11px] text-surface-400">
                      <Loader2 className="w-3 h-3 animate-spin" /> Searching Algolia + Places…
                    </div>
                  )}
                </div>
              )}

              {/* Recent Searches (When query is empty) */}
              {!query && recentSearches.length > 0 && filterMode !== 'ai' && (
                <div className="p-2 space-y-1.5">
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[11px] font-bold text-surface-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-surface-400" />
                      Recent Searches
                    </span>
                    <button
                      type="button"
                      onClick={clearAllRecentSearches}
                      className="inline-flex min-h-6 items-center px-1.5 rounded text-[10px] font-bold text-surface-400 hover:text-fg-secondary transition-colors cursor-pointer target-min-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      Clear All
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {recentSearches.map((item, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center rounded-lg bg-muted text-xs font-medium text-fg-secondary overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setQuery(item);
                          }}
                          className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                        >
                          <Clock className="w-3 h-3 text-surface-400 shrink-0" aria-hidden="true" />
                          <span className="truncate max-w-[200px]">{item}</span>
                        </button>
                        <IconButton
                          type="button"
                          size="compact"
                          icon={X}
                          label={`Remove ${item} from recent searches`}
                          onClick={() => {
                            removeRecentSearch(item);
                          }}
                          iconClassName="w-3 h-3"
                          className="rounded-none text-surface-400 hover:text-fg-secondary hover:bg-muted"
                        />
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Empty search state */}
              {query && !totalSearching && !isAiProcessing && matchingPages.length === 0 && matchingSuburbs.length === 0 && combinedAddressResults.length === 0 && matchingLayers.length === 0 && (
                <div className="py-8 text-center flex flex-col items-center justify-center gap-2">
                  <Search className="w-8 h-8 text-surface-300 dark:text-surface-600" />
                  <p className="text-xs font-semibold text-fg-secondary">
                    No results found for "{query}"
                  </p>
                  <p className="text-[11px] text-surface-400 max-w-xs">
                    {isCompareMode
                      ? 'Try searching by street address, Erf number, or Cape Town suburb name.'
                      : 'Try switching filter modes or asking an AI spatial query like "Find SR1 properties in Rondebosch".'}
                  </p>
                  {erfAuthNotice && (
                    <button
                      type="button"
                      onClick={() => navigate('/sign-in')}
                      className="mt-1 min-h-6 text-[11px] font-semibold text-primary-600 hover:text-primary-700 underline"
                    >
                      {erfAuthNotice}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Persistent polite status region for WCAG 2.2 SC 4.1.3 */}
            <div
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="sr-only"
            >
              {liveStatusMessage}
            </div>

            {/* Footer Status & Navigation Help */}
            <div className="px-4 py-2.5 bg-surface-100/60 border-t border-surface-200 text-[10px] text-surface-600 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-surface-200 rounded text-caption font-mono">↑↓</kbd> Navigate
                </span>
                <span className="flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-surface-200 rounded text-caption font-mono">↵</kbd> Select
                </span>
                <span className="flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-surface-200 rounded text-caption font-mono">Esc</kbd> Close
                </span>
              </div>
              <span className="font-mono font-medium text-state-success">
                EPSG:4326 Coordinate Sync
              </span>
            </div>
            </DialogContent>
          </Dialog>
        </OmniSearchErrorBoundary>
      )}
    </>
  );
};
