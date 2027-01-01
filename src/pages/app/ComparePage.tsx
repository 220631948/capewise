/**
 * ============================================================
 * FILE: src/pages/app/ComparePage.tsx
 * PURPOSE:
 *   Side-by-side comparison view for up to MAX_COMPARE_ITEMS compare items
 *   (parcels, areas, saved maps, bookmarks). Renders live comparison columns
 *   plus an AI-generated comparison summary.
 *
 * RESPONSIBILITIES:
 *   - Render compare columns from CompareContext state
 *   - Show AI comparison summary via AIComparisonSummary
 *   - Provide weighted scenario ranking with transparent criteria (CW-DEC-003 MVP)
 *   - Provide clear-all and per-column remove actions
 *   - Show project attribution and add-item affordance
 *
 * ARCHITECTURE ROLE:
 *   Route-level page consuming the global CompareContext; delegates heavy
 *   rendering to compare components.
 *
 * KEY ELEMENTS:
 *   - ComparePage component (named export)
 *   - getIcon type-to-icon mapping
 *   - LiveCompareColumn / AIComparisonSummary composition
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (useCompareState, CompareItemType,
 *     MAX_COMPARE_ITEMS)
 *   - @/components/compare/LiveCompareColumn, AIComparisonSummary, CompareTargetSearch
 *   - @/hooks/useProjects
 *   - @/components/ui (Button, DataStatusBanner)
 *
 * DATA FLOW:
 *   Input:
 *     compareItems from CompareContext; projects for name lookup
 *   Output:
 *     Comparison columns UI; compare-tray mutations; navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Made ComparePage guest-aware for public /app/compare previews:
 *     disables useProjects when signed out, renders a concise guest preview banner
 *     preserving ?erfs=&areas= return URLs, and gates AIComparisonSummary and
 *     CompareExportDialog behind inline sign-in prompts.
 *   - 2026-12-30: Added responsive flex-wrap layout on the header title and action
 *     group so Back, Export Dossier, Copy Link, and Clear All stay within 390px
 *     viewports without horizontal clipping.
 *   - 2026-12-28: Embedded inline CompareTargetSearch combobox in the empty
 *     state (above secondary Explore Map button) and Add Item slot card (with
 *     secondary Pick from Map link) so analysts can add parcels and suburbs
 *     without leaving /app/compare.
 *   - 2026-12-27: Extended URL hydration, query sync, and buildCompareShareUrl
 *     to preserve `?areas=slug1,slug2` alongside `?erfs=` with combined
 *     MAX_COMPARE_ITEMS enforcement and area retry support.
 *   - Compare list capped at MAX_COMPARE_ITEMS (add column hidden beyond that);
 *     the cap is read from the context, never restated as a literal.
 *   - 2026-09-04 UI/UX: empty state uses shared EmptyState; columns scroll
 *     horizontally instead of overflowing the page.
 *   - 2026-09-22 (CW-DEC-003 MVP): criteria weighting (extent, affordability,
 *     evidence) with deterministic ranking; missing fields render
 *     "Insufficient data", never hallucinated scores.
 *   - 2026-12-26: Unified around canonical ComparisonDossier snapshot,
 *     weight-preserving share URLs, and multi-format export dialog (CSV/GeoJSON/PDF).
 *   - 2026-12-26: Wired per-column and scenario-weighting retry controls via
 *     `hydrateItem` and `hydrateAllItems`.
 *
 * AI AGENT NOTES:
 *   - CompareItemType union drives both icons and LiveCompareColumn behavior
 * ============================================================
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { HeadingSection, SectionHeading } from '@/components/ui/SectionHeading';
import {
  ArrowLeft,
  Trash2,
  Map as MapIcon,
  LayoutDashboard,
  Component,
  Bookmark,
  Building2,
  MapPin,
  Tag,
  MessageSquare,
  Plus,
  ShieldCheck,
  Info,
  Link2,
  Download,
  Loader2,
  RefreshCw,
  LogIn,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompareState, CompareItemType, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { Button } from '@/components/ui';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useProjects } from '@/hooks/useProjects';
import { LiveCompareColumn } from '@/components/compare/LiveCompareColumn';
import { AIComparisonSummary } from '@/components/compare/AIComparisonSummary';
import {
  CompareTargetSearch,
  type CompareTargetSearchTestOverrides,
} from '@/components/compare/CompareTargetSearch';
import {
  CompareExportDialog,
  type CompareExportFormat,
} from '@/components/compare/CompareExportDialog';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';
import {
  DEFAULT_SCENARIO_WEIGHTS,
  assembleComparisonDossier,
  exportComparisonDossierCsv,
  exportComparisonDossierGeoJson,
  normalizeParcelToDossierEntry,
  scoreComparisonDossierEntries,
  type ComparisonDossierEntry,
  type ScenarioScore,
  type ScenarioWeights,
} from '@/services/comparisonDossierService';
import { generateComparisonDossierPDF } from '@/utils/pdfGenerator';
import { normalizeAreaSlug } from '@/utils/areaSlug';

const WEIGHT_PARAM_KEYS = {
  extent: 'w_extent',
  affordability: 'w_affordability',
  evidence: 'w_evidence',
} as const;

function clampWeight(raw: string | null, fallback: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(5, Math.max(0, Math.round(parsed)));
}

/**
 * Parses a comma-separated `?erfs=id1,id2` query value into deduplicated,
 * non-empty parcel IDs capped at MAX_COMPARE_ITEMS.
 */
export function parseCompareErfsParam(raw: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const cleaned = part.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= MAX_COMPARE_ITEMS) break;
  }
  return result;
}

/**
 * Parses a comma-separated `?areas=slug1,slug2` query value into deduplicated,
 * non-empty area slugs capped at MAX_COMPARE_ITEMS.
 */
export function parseCompareAreasParam(raw: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const normalizedKey = normalizeAreaSlug(cleaned).toLowerCase() || cleaned.toLowerCase();
    if (seen.has(normalizedKey)) continue;
    seen.add(normalizedKey);
    result.push(cleaned);
    if (result.length >= MAX_COMPARE_ITEMS) break;
  }
  return result;
}

/**
 * Parses optional scenario weight query parameters (`w_extent`, `w_affordability`,
 * `w_evidence`), clamping valid integers to `[0, 5]` and falling back to defaults.
 */
export function parseCompareWeightsParam(params: URLSearchParams): ScenarioWeights {
  return {
    extent: clampWeight(params.get(WEIGHT_PARAM_KEYS.extent), DEFAULT_SCENARIO_WEIGHTS.extent),
    affordability: clampWeight(
      params.get(WEIGHT_PARAM_KEYS.affordability),
      DEFAULT_SCENARIO_WEIGHTS.affordability
    ),
    evidence: clampWeight(
      params.get(WEIGHT_PARAM_KEYS.evidence),
      DEFAULT_SCENARIO_WEIGHTS.evidence
    ),
  };
}

/**
 * Builds the canonical shareable URL for `/app/compare` preserving existing
 * query parameters while setting or removing `erfs` and `areas` (capped
 * jointly at MAX_COMPARE_ITEMS) and optionally encoding scenario weights
 * (`w_extent`, `w_affordability`, `w_evidence`).
 */
export function buildCompareShareUrl(
  origin: string,
  pathname: string,
  currentParams: URLSearchParams,
  parcelIds: string[],
  weights?: ScenarioWeights,
  areaIds: string[] = []
): string {
  const nextParams = new URLSearchParams(currentParams);
  const cappedErfs = parseCompareErfsParam(parcelIds.join(','));
  const remainingSlots = Math.max(0, MAX_COMPARE_ITEMS - cappedErfs.length);
  const cappedAreas = parseCompareAreasParam(areaIds.join(',')).slice(0, remainingSlots);
  const hasAnyTargets = cappedErfs.length > 0 || cappedAreas.length > 0;

  if (cappedErfs.length > 0) {
    nextParams.set('erfs', cappedErfs.join(','));
  } else {
    nextParams.delete('erfs');
  }

  if (cappedAreas.length > 0) {
    nextParams.set('areas', cappedAreas.join(','));
  } else {
    nextParams.delete('areas');
  }

  if (hasAnyTargets) {
    if (weights) {
      nextParams.set(WEIGHT_PARAM_KEYS.extent, String(clampWeight(String(weights.extent), DEFAULT_SCENARIO_WEIGHTS.extent)));
      nextParams.set(
        WEIGHT_PARAM_KEYS.affordability,
        String(clampWeight(String(weights.affordability), DEFAULT_SCENARIO_WEIGHTS.affordability))
      );
      nextParams.set(
        WEIGHT_PARAM_KEYS.evidence,
        String(clampWeight(String(weights.evidence), DEFAULT_SCENARIO_WEIGHTS.evidence))
      );
    }
  } else if (weights) {
    nextParams.delete(WEIGHT_PARAM_KEYS.extent);
    nextParams.delete(WEIGHT_PARAM_KEYS.affordability);
    nextParams.delete(WEIGHT_PARAM_KEYS.evidence);
  }
  const qs = nextParams.toString();
  return `${origin}${pathname}${qs ? `?${qs}` : ''}`;
}

export function scoreCompareScenarios(
  items: Array<ComparisonDossierEntry | { id: string; title?: string; data?: unknown }>,
  weights: ScenarioWeights
): ScenarioScore[] {
  const entries = items.map((item) => {
    if ('hydrationStatus' in item && 'provenance' in item) {
      return item as ComparisonDossierEntry;
    }
    return normalizeParcelToDossierEntry({
      id: item.id,
      type: 'parcel',
      title: item.title ?? item.id,
      projectId: null,
      data: item.data,
    });
  });
  return scoreComparisonDossierEntries(entries, weights);
}

export interface ComparePageProps {
  /** Optional search provider overrides for deterministic unit tests. */
  _searchTestOverrides?: CompareTargetSearchTestOverrides;
}

export const ComparePage = ({ _searchTestOverrides }: ComparePageProps = {}) => {
  useRouteMeta({ title: 'Compare Targets — CapeWise GIS' });
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const isAuthenticated = Boolean(user);
  const signInState = { from: location };
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    compareItems,
    dossierEntries,
    hydrationStatus,
    addToCompare,
    removeFromCompare,
    clearCompare,
    restoreCompareItems,
    hydrateItem,
    hydrateAllItems,
  } = useCompareState();
  const { deferDelete } = useDestructiveAction();
  const { projects } = useProjects({ enabled: isAuthenticated });
  const { toast } = useToast();
  const [weights, setWeights] = useState<ScenarioWeights>(() =>
    parseCompareWeightsParam(searchParams)
  );
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [guestAuthPrompt, setGuestAuthPrompt] = useState<string | null>(null);
  const [activeExportFormat, setActiveExportFormat] = useState<CompareExportFormat | null>(null);
  const hasHydratedErfsRef = useRef(false);
  const skipNextSyncRef = useRef(false);

  // Hydrate parcel and area stubs from `?erfs=id1,id2` and `?areas=slug1,slug2` on mount
  // so CompareContext auto-hydrates live records while enforcing MAX_COMPARE_ITEMS jointly.
  useEffect(() => {
    if (hasHydratedErfsRef.current) return;
    hasHydratedErfsRef.current = true;
    const erfIds = parseCompareErfsParam(searchParams.get('erfs'));
    const areaIds = parseCompareAreasParam(searchParams.get('areas'));
    if (erfIds.length === 0 && areaIds.length === 0) return;

    const existingIds = new Set(compareItems.map((item) => item.id));
    const existingNormalizedParcels = new Set(
      compareItems
        .filter((item) => item.type === 'parcel')
        .map((item) => item.id.replace(/^cct-/i, '').toLowerCase())
    );
    const existingNormalizedAreas = new Set(
      compareItems
        .filter((item) => item.type === 'area')
        .map((item) => normalizeAreaSlug(item.id).toLowerCase())
    );

    let totalCount = compareItems.length;
    let addedAny = false;

    for (const id of erfIds) {
      if (totalCount >= MAX_COMPARE_ITEMS) break;
      const normalized = id.replace(/^cct-/i, '').toLowerCase();
      if (existingIds.has(id) || existingNormalizedParcels.has(normalized)) continue;
      existingIds.add(id);
      existingNormalizedParcels.add(normalized);
      totalCount += 1;
      addedAny = true;
      addToCompare({
        id,
        type: 'parcel',
        title: `Erf ${id.replace(/^cct-/i, '')}`,
        projectId: null,
      });
    }

    for (const slug of areaIds) {
      if (totalCount >= MAX_COMPARE_ITEMS) break;
      const normalized = normalizeAreaSlug(slug).toLowerCase();
      if (existingIds.has(slug) || (normalized && existingNormalizedAreas.has(normalized))) continue;
      existingIds.add(slug);
      if (normalized) existingNormalizedAreas.add(normalized);
      totalCount += 1;
      addedAny = true;
      const formattedTitle =
        normalizeAreaSlug(slug).replace(/\b\w/g, (c) => c.toUpperCase()) || slug;
      addToCompare({
        id: slug,
        type: 'area',
        title: formattedTitle,
        projectId: null,
      });
    }

    if (addedAny) {
      skipNextSyncRef.current = true;
    }
  }, [searchParams, compareItems, addToCompare]);

  // Sync parcel/area compare items and scenario weights back to URL params with `{ replace: true }`.
  useEffect(() => {
    if (!hasHydratedErfsRef.current) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    const cappedItems = compareItems.slice(0, MAX_COMPARE_ITEMS);
    const parcelIds = cappedItems
      .filter((item) => item.type === 'parcel')
      .map((item) => item.id);
    const areaIds = cappedItems
      .filter((item) => item.type === 'area')
      .map((item) => item.id);
    const targetErfs = parcelIds.join(',');
    const targetAreas = areaIds.join(',');
    const currentErfs = searchParams.get('erfs') ?? '';
    const currentAreas = searchParams.get('areas') ?? '';
    const hasAnyTargets = parcelIds.length > 0 || areaIds.length > 0;
    const hasCustomWeights =
      weights.extent !== DEFAULT_SCENARIO_WEIGHTS.extent ||
      weights.affordability !== DEFAULT_SCENARIO_WEIGHTS.affordability ||
      weights.evidence !== DEFAULT_SCENARIO_WEIGHTS.evidence;
    const hasUrlWeights =
      searchParams.has(WEIGHT_PARAM_KEYS.extent) ||
      searchParams.has(WEIGHT_PARAM_KEYS.affordability) ||
      searchParams.has(WEIGHT_PARAM_KEYS.evidence);

    const shouldEncodeWeights = hasAnyTargets && (hasCustomWeights || hasUrlWeights);

    const nextParams = new URLSearchParams(searchParams);
    if (parcelIds.length > 0) {
      nextParams.set('erfs', targetErfs);
    } else {
      nextParams.delete('erfs');
    }

    if (areaIds.length > 0) {
      nextParams.set('areas', targetAreas);
    } else {
      nextParams.delete('areas');
    }

    if (shouldEncodeWeights) {
      nextParams.set(WEIGHT_PARAM_KEYS.extent, String(weights.extent));
      nextParams.set(WEIGHT_PARAM_KEYS.affordability, String(weights.affordability));
      nextParams.set(WEIGHT_PARAM_KEYS.evidence, String(weights.evidence));
    } else if (!hasAnyTargets) {
      nextParams.delete(WEIGHT_PARAM_KEYS.extent);
      nextParams.delete(WEIGHT_PARAM_KEYS.affordability);
      nextParams.delete(WEIGHT_PARAM_KEYS.evidence);
    }

    if (
      nextParams.toString() === searchParams.toString() &&
      targetErfs === currentErfs &&
      targetAreas === currentAreas
    ) {
      return;
    }
    setSearchParams(nextParams, { replace: true });
  }, [compareItems, weights, searchParams, setSearchParams]);

  const handleCopyCompareLink = useCallback(async () => {
    const cappedItems = compareItems.slice(0, MAX_COMPARE_ITEMS);
    const parcelIds = cappedItems
      .filter((item) => item.type === 'parcel')
      .map((item) => item.id);
    const areaIds = cappedItems
      .filter((item) => item.type === 'area')
      .map((item) => item.id);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '/app/compare';
    const shareUrl = buildCompareShareUrl(origin, pathname, searchParams, parcelIds, weights, areaIds);
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Comparison link copied',
        description: 'Share this URL to restore the selected parcels, areas, and scenario weights.',
        variant: 'success',
      });
    } catch {
      toast({
        title: 'Could not copy link',
        description: shareUrl,
        variant: 'destructive',
      });
    }
  }, [compareItems, searchParams, weights, toast]);

  // Single canonical ComparisonDossier snapshot powering scoring, columns, AI summary, and exports
  const dossier = useMemo(
    () => assembleComparisonDossier(compareItems, dossierEntries, weights),
    [compareItems, dossierEntries, weights]
  );

  const scores = dossier.scores;
  const leader = scores.length > 0 ? scores[0] : null;
  const entryById = useMemo(
    () => new Map(dossier.entries.map((entry) => [entry.id, entry])),
    [dossier.entries]
  );
  const scoreById = useMemo(
    () => new Map(scores.map((s) => [s.id, s])),
    [scores]
  );
  const isHydratingParcels = compareItems.some(
    (item) =>
      (item.type === 'parcel' || item.type === 'area') &&
      (hydrationStatus[item.id] === 'loading' ||
        entryById.get(item.id)?.hydrationStatus === 'loading')
  );

  const failedItems = useMemo(
    () =>
      compareItems.filter((item) => {
        if (item.type !== 'parcel' && item.type !== 'area') return false;
        const status = hydrationStatus[item.id] ?? entryById.get(item.id)?.hydrationStatus;
        if (status === 'loading') return false;
        const entryError = entryById.get(item.id)?.hydrationError;
        return status === 'error' || Boolean(entryError);
      }),
    [compareItems, hydrationStatus, entryById]
  );

  const failedParcelIds = useMemo(
    () => failedItems.map((item) => item.id),
    [failedItems]
  );

  const allFailedAreAreas =
    failedItems.length > 0 && failedItems.every((item) => item.type === 'area');
  const allFailedAreParcels =
    failedItems.length > 0 && failedItems.every((item) => item.type === 'parcel');

  const handleRetryParcel = useCallback(
    (id: string) => {
      void hydrateItem(id, { force: true });
    },
    [hydrateItem]
  );

  const handleRetryFailedParcels = useCallback(() => {
    if (failedParcelIds.length === 0) return;
    const totalHydratable = compareItems.filter(
      (item) => item.type === 'parcel' || item.type === 'area'
    ).length;
    if (failedParcelIds.length === totalHydratable) {
      void hydrateAllItems({ force: true });
      return;
    }
    void Promise.all(failedParcelIds.map((id) => hydrateItem(id, { force: true })));
  }, [compareItems, failedParcelIds, hydrateAllItems, hydrateItem]);

  const handleOpenExportDialog = useCallback(() => {
    if (!isAuthenticated) {
      setGuestAuthPrompt(
        'Sign in to export underwriting dossiers (CSV, GeoJSON, and PDF) from your comparison.'
      );
      return;
    }
    setExportDialogOpen(true);
  }, [isAuthenticated]);

  const handleExportDossier = useCallback(
    async (format: CompareExportFormat) => {
      if (dossier.entries.length === 0 || activeExportFormat !== null) return;
      setActiveExportFormat(format);
      try {
        let filename = '';
        if (format === 'csv') {
          filename = exportComparisonDossierCsv(dossier);
        } else if (format === 'geojson') {
          filename = exportComparisonDossierGeoJson(dossier);
        } else {
          filename = await generateComparisonDossierPDF(dossier);
        }
        toast({
          title: `Exported ${format.toUpperCase()} dossier`,
          description: `Downloaded ${filename}`,
          variant: 'success',
        });
        setExportDialogOpen(false);
      } catch (err: unknown) {
        toast({
          title: `Failed to export ${format.toUpperCase()}`,
          description: err instanceof Error ? err.message : 'An unexpected export error occurred.',
          variant: 'destructive',
        });
      } finally {
        setActiveExportFormat(null);
      }
    },
    [dossier, activeExportFormat, toast]
  );

  const getIcon = (type: CompareItemType) => {
    switch (type) {
      case 'parcel': return <Component className="w-5 h-5 text-primary-500" />;
      case 'area': return <MapIcon className="w-5 h-5 text-state-success" />;
      case 'saved-map': return <LayoutDashboard className="w-5 h-5 text-primary-500" />;
      case 'bookmark': return <Bookmark className="w-5 h-5 text-state-warning" />;
    }
  };

  const hasBookmarks = compareItems.some((item) => item.type === 'bookmark');
  const compareHeadingRef = useRef<HTMLHeadingElement>(null);
  const compareItemIds = useMemo(() => compareItems.map((item) => item.id), [compareItems]);
  const { registerItemRef: registerCompareItemRef, focusAfterDelete: focusAfterCompareRemove } =
    useListDeletionFocus({
      itemKeys: compareItemIds,
      fallbackRef: compareHeadingRef,
    });

  const handleRemoveCompareItem = useCallback(
    (id: string) => {
      focusAfterCompareRemove(id);
      removeFromCompare(id);
    },
    [focusAfterCompareRemove, removeFromCompare],
  );

  const handleClearAll = useCallback(() => {
    if (compareItems.length === 0) return;
    const snapshot = compareItems.map((item) => ({ ...item }));
    deferDelete({
      key: 'compare:clear-all',
      title: 'Compare list cleared',
      description: `Removed ${snapshot.length} comparison ${snapshot.length === 1 ? 'item' : 'items'}.`,
      undoAltText: 'Undo clearing comparison items',
      onOptimisticHide: () => {
        clearCompare();
      },
      onFocusAfterHide: () => {
        compareHeadingRef.current?.focus({ preventScroll: true });
      },
      onUndo: () => {
        restoreCompareItems(snapshot);
      },
      onCommit: () => {},
    });
  }, [clearCompare, compareItems, deferDelete, restoreCompareItems]);

  const getProjectName = (projectId?: string | null) => {
    if (!projectId) return 'Not associated';
    return projects.find((p) => p.id === projectId)?.title || 'Unknown Project';
  };

  return (
    <div className="flex flex-col h-full bg-surface-50 overflow-hidden">
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4 min-w-0">
              <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="text-surface-700 shrink-0">
                <ArrowLeft className="w-4 h-4 mr-2" /> Back
              </Button>
              <div className="min-w-0">
                <h1 ref={compareHeadingRef} tabIndex={-1} className="text-xl font-bold text-surface-900 tracking-tight focus:outline-none">Compare Targets</h1>
                <p className="text-xs text-surface-600">
                  Comparing {compareItems.length} of {MAX_COMPARE_ITEMS} items
                </p>
              </div>
            </div>
            {compareItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 max-w-full">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleOpenExportDialog}
                  aria-label="Export underwriting dossier"
                >
                  <Download className="w-4 h-4 mr-2" /> Export Dossier
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopyCompareLink}
                  aria-label="Copy comparison link"
                >
                  <Link2 className="w-4 h-4 mr-2" /> Copy Link
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleClearAll}
                  className="text-state-error hover:text-state-error hover:bg-state-error/15"
                >
                  <Trash2 className="w-4 h-4 mr-2" /> Clear All
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div role="region" aria-label="Comparison Matrix" className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="w-full min-w-0 max-w-[1600px] mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
          {/* Global messaging */}
          <div className="space-y-4">
            <DataStatusBanner
              status="Data Integrity: Authoritative City of Cape Town and Western Cape Province layers are active. Performance caching enabled for large datasets."
            />

            {!isAuthenticated && (
              <div
                role="region"
                aria-label="Guest compare preview options"
                className="rounded-lg border border-primary-tint bg-primary-tint p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm"
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-fg-primary-tint">
                    Guest Preview — Public Parcel &amp; Suburb Comparison
                  </p>
                  <p className="text-sm text-fg-secondary">
                    Compare live City of Cape Town parcels and suburbs, adjust deterministic scenario weights, and copy shareable links. Sign in for AI summaries and underwriting exports.
                  </p>
                </div>
                <Link
                  to="/sign-in"
                  state={signInState}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-fg-on-primary hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  Sign in
                </Link>
              </div>
            )}

            {!isAuthenticated && guestAuthPrompt && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-state-info-border bg-state-info-bg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <p className="text-sm font-medium text-fg-primary">{guestAuthPrompt}</p>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Link
                    to="/sign-in"
                    state={signInState}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md bg-primary-600 px-3.5 py-2 text-sm font-semibold text-fg-on-primary hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                    Sign in to continue
                  </Link>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-[44px]"
                    onClick={() => setGuestAuthPrompt(null)}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            )}

            {hasBookmarks && (
              <HeadingSection>
                <div className="bg-state-success-bg border border-state-success-border rounded-lg p-4 shadow-sm">
                  <SectionHeading className="text-sm font-semibold text-state-success mb-1">Authoritative Data Linkage</SectionHeading>
                  <p className="text-sm text-state-success">
                    Property details in your comparison view are synchronized with authoritative municipal records. Stale mocks have been purged in favor of live source verification.
                  </p>
                </div>
              </HeadingSection>
            )}
          </div>

          {compareItems.length === 0 ? (
            <section
              aria-label="Start a comparison"
              className="flex flex-col items-center justify-center p-8 sm:p-12 text-center border-2 border-dashed border-border-default rounded-xl bg-elevated/50 min-h-[420px]"
            >
              <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-4">
                <LayoutDashboard className="h-6 w-6 text-fg-secondary" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-semibold text-fg-primary mb-1">
                Nothing to compare yet
              </h2>
              <p className="text-sm text-fg-secondary max-w-md mb-6">
                Search by erf number, street address, or Cape Town suburb to compare up to{' '}
                {MAX_COMPARE_ITEMS} items side-by-side.
              </p>
              <CompareTargetSearch
                variant="empty"
                className="mb-6"
                _testOverrides={_searchTestOverrides}
              />
              <div className="flex items-center gap-3">
                <span className="text-xs text-surface-500">or</span>
                <Button variant="secondary" onClick={() => navigate('/app/map')}>
                  <MapIcon className="w-4 h-4 mr-2" aria-hidden="true" />
                  Explore Map
                </Button>
              </div>
            </section>
          ) : (
            <div className="space-y-6">
              {isAuthenticated ? (
                <AIComparisonSummary items={compareItems} dossier={dossier} />
              ) : compareItems.length >= 2 ? (
                <section
                  aria-label="AI Comparison Summary sign-in prompt"
                  className="rounded-xl border border-border-default bg-elevated p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <div className="rounded-lg bg-primary-500/10 p-2 text-primary-600 shrink-0">
                      <Sparkles className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-sm font-bold text-fg-primary">
                        AI Comparison Summary
                      </h2>
                      <p className="text-xs text-fg-secondary">
                        Sign in to generate an AI synthesis across your shortlisted parcels and suburbs while preserving your current comparison link.
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/sign-in"
                    state={signInState}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-fg-on-primary hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                    Sign in for AI Summary
                  </Link>
                </section>
              ) : null}

              {compareItems.length >= 2 ? (
                <HeadingSection>
                  <section
                    aria-label="Scenario weighting"
                    className="rounded-xl border border-border-default bg-elevated p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <SectionHeading className="text-sm font-bold text-fg-primary">
                          Scenario weighting
                        </SectionHeading>
                      <p className="text-xs text-surface-500">
                        Deterministic ranking from observed dossier fields only. Missing fields show as insufficient data.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleOpenExportDialog}
                      accessibleDescription="Open multi-format dossier export menu (CSV, GeoJSON, PDF)"
                    >
                      <Download className="w-4 h-4 mr-2" aria-hidden="true" />
                      Export Dossier (CSV / GeoJSON / PDF)
                    </Button>
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    {(['extent', 'affordability', 'evidence'] as const).map((k) => (
                      <label
                        key={k}
                        className="block rounded-lg border border-border-default bg-muted p-3"
                      >
                        <span className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-fg-secondary">
                          <span>{k}</span>
                          <span className="font-mono">{weights[k]}</span>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={5}
                          step={1}
                          value={weights[k]}
                          onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })}
                          aria-label={`${k} weight 0 to 5`}
                          className="mt-2 w-full"
                        />
                      </label>
                    ))}
                  </div>
                  {isHydratingParcels && (!leader || leader.total === null) ? (
                    <div role="status" className="mt-3 flex items-center gap-2 rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary">
                      <Loader2 className="w-4 h-4 animate-spin text-primary-500 shrink-0" aria-hidden="true" />
                      <span>Loading live municipal parcel records for scenario ranking…</span>
                    </div>
                  ) : leader && leader.total !== null ? (
                    <div role="status" className="mt-3 rounded-lg border border-primary-500/20 bg-primary-500/5 p-3">
                      <p className="text-sm font-bold text-fg-primary">
                        Leading: {leader.label} — {leader.total}/100 (rank 1 of {scores.length})
                      </p>
                      <p className="mt-1 text-xs text-fg-secondary">
                        Why: extent {leader.extent ?? 'insufficient data'} • affordability{' '}
                        {leader.affordability ?? 'insufficient data'} • evidence{' '}
                        {leader.evidence ?? 'insufficient data'}
                        {leader.missing.length > 0
                          ? ` • missing: ${leader.missing.join(', ')}`
                          : ' • all key fields present'}
                        . See Planning, Valuation and Environment tabs for source evidence.
                      </p>
                      <ol className="mt-2 space-y-1">
                        {scores.map((s) => (
                          <li key={s.id} className="font-mono text-xs text-fg-secondary">
                            #{s.rank} {s.label} — {s.total ?? 'insufficient data'}/100
                            {s.missing.length > 0 ? ` (missing ${s.missing.join(', ')})` : ''}
                          </li>
                        ))}
                      </ol>
                    </div>
                  ) : (
                    <p role="status" className="mt-3 text-xs text-surface-500">
                      Insufficient data to rank: add at least 2 parcels with extent or valuation.
                    </p>
                  )}
                  {failedParcelIds.length > 0 && (
                    <InlineAlert variant="error" className="mt-3 items-center">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span>
                          {allFailedAreAreas
                            ? failedParcelIds.length === 1
                              ? '1 area failed to load live municipal data.'
                              : `${failedParcelIds.length} areas failed to load live municipal data.`
                            : allFailedAreParcels
                              ? failedParcelIds.length === 1
                                ? '1 parcel failed to load live municipal data.'
                                : `${failedParcelIds.length} parcels failed to load live municipal data.`
                              : `${failedParcelIds.length} items failed to load live municipal data.`}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleRetryFailedParcels}
                          className="h-7 px-2.5 text-xs"
                        >
                          <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                          {allFailedAreAreas
                            ? failedParcelIds.length === 1
                              ? 'Retry Failed Area'
                              : 'Retry Failed Areas'
                            : allFailedAreParcels
                              ? failedParcelIds.length === 1
                                ? 'Retry Failed Parcel'
                                : 'Retry Failed Parcels'
                              : 'Retry Failed Items'}
                        </Button>
                      </div>
                    </InlineAlert>
                  )}
                </section>
                </HeadingSection>
              ) : (
                <p
                  role="status"
                  className="rounded-lg border border-dashed border-surface-300 p-3 text-xs text-surface-500"
                >
                  Add at least 2 items to enable weighted scenario ranking.
                </p>
              )}

              <div className="flex gap-6 pb-8 overflow-x-auto">
                {/* Left labels column */}
                <div className="w-48 shrink-0 flex flex-col gap-6 pt-[72px]">
                  <SectionLabel icon={<Info />} label="Summary" />
                  <SectionLabel icon={<Building2 />} label="Planning & Zoning" />
                  <SectionLabel icon={<Tag />} label="Market & Activity" />
                  <SectionLabel icon={<MapPin />} label="Context & Accessibility" />
                  <SectionLabel icon={<MessageSquare />} label="User Notes" />
                  <SectionLabel icon={<ShieldCheck />} label="Provenance" />
                </div>

                {/* Comparison Columns */}
                {compareItems.map((item) => (
                  <LiveCompareColumn
                    key={item.id}
                    item={item}
                    entry={entryById.get(item.id)}
                    score={scoreById.get(item.id)}
                    getIcon={getIcon}
                    getProjectName={getProjectName}
                    onRemove={handleRemoveCompareItem}
                    onRetry={handleRetryParcel}
                    removeButtonRef={registerCompareItemRef(item.id)}
                  />
                ))}

                {/* Add more column */}
                {compareItems.length < MAX_COMPARE_ITEMS && (
                  <section
                    aria-label="Add comparison item"
                    className="w-[300px] shrink-0 border-2 border-dashed border-border-default rounded-xl bg-elevated p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-fg-primary">
                          <Plus className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
                          <span className="font-semibold text-sm">Add Item</span>
                        </div>
                        <span className="text-xs font-mono text-fg-secondary bg-muted px-2 py-0.5 rounded-full border border-border-default">
                          {compareItems.length}/{MAX_COMPARE_ITEMS}
                        </span>
                      </div>
                      <p className="text-xs text-fg-secondary">
                        Search for another erf, address, or suburb to append a live column.
                      </p>
                      <CompareTargetSearch
                        variant="slot"
                        _testOverrides={_searchTestOverrides}
                      />
                    </div>

                    <div className="pt-3 border-t border-border-default">
                      <Link
                        to="/app/map"
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-border-default bg-muted hover:bg-surface-200 px-3 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <MapIcon className="w-4 h-4 text-primary-500" aria-hidden="true" />
                        Pick from Map
                      </Link>
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {isAuthenticated && (
        <CompareExportDialog
          isOpen={exportDialogOpen}
          onClose={() => setExportDialogOpen(false)}
          dossier={dossier}
          activeExportFormat={activeExportFormat}
          onExport={handleExportDossier}
        />
      )}
    </div>
  );
};

const SectionLabel = ({ icon, label }: { icon: React.ReactElement; label: string }) => (
  <div className="flex items-center gap-2 text-surface-900 font-semibold h-[220px] opacity-80 pt-4 px-2 select-none border-b border-transparent">
    {React.cloneElement(icon, { className: 'w-5 h-5 text-surface-400' } as React.SVGProps<SVGSVGElement>)}
    {label}
  </div>
);
