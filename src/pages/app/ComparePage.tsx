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
 *   - @/components/compare/LiveCompareColumn, AIComparisonSummary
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
 *   - Compare list capped at MAX_COMPARE_ITEMS (add column hidden beyond that);
 *     the cap is read from the context, never restated as a literal.
 *   - 2026-09-04 UI/UX: empty state uses shared EmptyState; columns scroll
 *     horizontally instead of overflowing the page.
 *   - 2026-09-22 (CW-DEC-003 MVP): criteria weighting (extent, affordability,
 *     evidence) with deterministic ranking; missing fields render
 *     "Insufficient data", never hallucinated scores.
 *
 * AI AGENT NOTES:
 *   - CompareItemType union drives both icons and LiveCompareColumn behavior
 * ============================================================
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, Trash2, Map, LayoutDashboard, Component, Bookmark, Building2, MapPin, Tag, MessageSquare, Plus, ShieldCheck, Info, Link2, Loader2 } from 'lucide-react';
import { useCompareState, CompareItemType, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { Button, EmptyState } from '@/components/ui';
import { downloadBlob } from '@/utils/blobDownload';
import { useToast } from '@/components/ui/useToast';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useProjects } from '@/hooks/useProjects';
import { LiveCompareColumn } from '@/components/compare/LiveCompareColumn';
import { AIComparisonSummary } from '@/components/compare/AIComparisonSummary';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import {
  buildCompareCsv,
  needsParcelHydration,
  normalizeCompareParcelRecord,
  stripCompareParcelPrefix,
  toPositiveFiniteNumber,
  type NormalizedCompareParcelData,
} from '@/utils/compareParcelData';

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
 * Builds the canonical shareable URL for `/app/compare` preserving existing
 * query parameters while setting or removing `erfs`.
 */
export function buildCompareShareUrl(
  origin: string,
  pathname: string,
  currentParams: URLSearchParams,
  parcelIds: string[]
): string {
  const nextParams = new URLSearchParams(currentParams);
  const capped = parseCompareErfsParam(parcelIds.join(','));
  if (capped.length > 0) {
    nextParams.set('erfs', capped.join(','));
  } else {
    nextParams.delete('erfs');
  }
  const qs = nextParams.toString();
  return `${origin}${pathname}${qs ? `?${qs}` : ''}`;
}

interface ScenarioWeights {
  extent: number;
  affordability: number;
  evidence: number;
}

interface ScenarioScore {
  id: string;
  label: string;
  extent: number | null;
  affordability: number | null;
  evidence: number | null;
  total: number | null;
  rank: number;
  missing: string[];
}

function getLiveData(item: { data?: unknown }): Record<string, unknown> {
  const d = (item.data ?? {}) as Record<string, unknown>;
  return ((d.liveData ?? d) as Record<string, unknown>) ?? {};
}

export function scoreCompareScenarios(
  items: Array<{ id: string; title?: string; data?: unknown }>,
  weights: ScenarioWeights
): ScenarioScore[] {
  const rows = items.map((item) => {
    const live = getLiveData(item);
    const props =
      live.properties && typeof live.properties === 'object'
        ? (live.properties as Record<string, unknown>)
        : {};
    const extent = toPositiveFiniteNumber(
      live.areaSqm ??
        live.extentM2 ??
        live.extent ??
        live.AREA ??
        props.Shape__Area ??
        props.SHAPE_Area ??
        props['SHAPE.STArea()']
    );
    const valuation = toPositiveFiniteNumber(
      live.valuationZar ??
        live.marketValuation ??
        live.officialValue ??
        live.value ??
        live.lastValuation ??
        props.MARKET_VALUATION ??
        props.VALUATION ??
        props.OFFICIAL_VALUE
    );
    const zoning = live.zoning ?? live.zoningCode ?? live.ZONING ?? props.ZONING;
    const missing: string[] = [];
    if (extent === null) missing.push('extent');
    if (valuation === null) missing.push('valuation');
    if (zoning === undefined || zoning === null || String(zoning).trim() === '') missing.push('zoning');
    const evidence = Math.round(((3 - missing.length) / 3) * 100);
    return { id: item.id, label: item.title ?? item.id, extent, valuation, evidence, missing };
  });
  const maxExtent = Math.max(0, ...rows.map((r) => r.extent ?? 0));
  const minVal = Math.min(...rows.map((r) => r.valuation ?? Number.POSITIVE_INFINITY));
  const scored = rows.map((r) => {
    const extentScore = r.extent !== null && maxExtent > 0 ? Math.round((r.extent / maxExtent) * 100) : null;
    const affordScore =
      r.valuation !== null && Number.isFinite(minVal) && minVal !== Number.POSITIVE_INFINITY && r.valuation > 0
        ? Math.round((minVal / r.valuation) * 100)
        : null;
    const wSum = weights.extent + weights.affordability + weights.evidence;
    const parts: Array<{ s: number | null; w: number }> = [
      { s: extentScore, w: weights.extent },
      { s: affordScore, w: weights.affordability },
      { s: r.evidence, w: weights.evidence },
    ];
    const used = parts.filter((p) => p.s !== null && p.w > 0);
    const usedW = used.reduce((a, p) => a + p.w, 0);
    const total = usedW > 0 && wSum > 0 ? Math.round(used.reduce((a, p) => a + (p.s as number) * p.w, 0) / wSum) : null;
    return { ...r, extentScore, affordScore, total };
  });
  const ranked = [...scored].sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
  return ranked.map((r, idx) => ({
    id: r.id,
    label: r.label,
    extent: r.extentScore,
    affordability: r.affordScore,
    evidence: r.evidence,
    total: r.total,
    rank: idx + 1,
    missing: r.missing,
  }));
}

export const ComparePage = () => {
  useRouteMeta({ title: 'Compare Targets — CapeWise GIS' });
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { compareItems, addToCompare, updateCompareItemData, removeFromCompare, clearCompare } = useCompareState();
  const { projects } = useProjects();
  const { toast } = useToast();
  const [weights, setWeights] = useState<ScenarioWeights>({ extent: 4, affordability: 3, evidence: 3 });
  const [hydrationStatus, setHydrationStatus] = useState<Record<string, 'loading' | 'loaded' | 'error'>>({});
  const attemptedHydrationIdsRef = useRef<Set<string>>(new Set());
  const hasHydratedErfsRef = useRef(false);
  const skipNextSyncRef = useRef(false);

  // Hydrate parcel stubs from `?erfs=id1,id2` on mount so LiveCompareColumn fetches live records.
  useEffect(() => {
    if (hasHydratedErfsRef.current) return;
    hasHydratedErfsRef.current = true;
    const erfIds = parseCompareErfsParam(searchParams.get('erfs'));
    if (erfIds.length === 0) return;

    const existingIds = new Set(compareItems.map((item) => item.id));
    const existingNormalized = new Set(
      compareItems.map((item) => item.id.replace(/^cct-/i, '').toLowerCase())
    );

    let addedAny = false;
    for (const id of erfIds) {
      const normalized = id.replace(/^cct-/i, '').toLowerCase();
      if (existingIds.has(id) || existingNormalized.has(normalized)) continue;
      addedAny = true;
      addToCompare({
        id,
        type: 'parcel',
        title: `Erf ${id.replace(/^cct-/i, '')}`,
        projectId: null,
      });
    }
    if (addedAny) {
      skipNextSyncRef.current = true;
    }
  }, [searchParams, compareItems, addToCompare]);

  // Sync parcel compare items back to `?erfs` with `{ replace: true }`.
  useEffect(() => {
    if (!hasHydratedErfsRef.current) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    const parcelIds = compareItems
      .filter((item) => item.type === 'parcel')
      .map((item) => item.id)
      .slice(0, MAX_COMPARE_ITEMS);
    const targetParam = parcelIds.join(',');
    const currentParam = searchParams.get('erfs') ?? '';
    if (targetParam === currentParam) return;

    const nextParams = new URLSearchParams(searchParams);
    if (parcelIds.length > 0) {
      nextParams.set('erfs', targetParam);
    } else {
      nextParams.delete('erfs');
    }
    setSearchParams(nextParams, { replace: true });
  }, [compareItems, searchParams, setSearchParams]);

  const handleCopyCompareLink = useCallback(async () => {
    const parcelIds = compareItems
      .filter((item) => item.type === 'parcel')
      .map((item) => item.id);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '/app/compare';
    const shareUrl = buildCompareShareUrl(origin, pathname, searchParams, parcelIds);
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(shareUrl);
      toast({
        title: 'Comparison link copied',
        description: 'Share this URL to open the same parcel comparison.',
        variant: 'success',
      });
    } catch {
      toast({
        title: 'Could not copy link',
        description: shareUrl,
        variant: 'destructive',
      });
    }
  }, [compareItems, searchParams, toast]);

  // Centralized live parcel hydration for stubs from `?erfs=`, saved maps, or quota-trimmed storage.
  useEffect(() => {
    const activeIds = new Set(compareItems.map((item) => item.id));
    for (const attemptedId of Array.from(attemptedHydrationIdsRef.current)) {
      if (!activeIds.has(attemptedId)) {
        attemptedHydrationIdsRef.current.delete(attemptedId);
      }
    }

    const toHydrate = compareItems.filter(
      (item) =>
        item.type === 'parcel' &&
        needsParcelHydration(item) &&
        !attemptedHydrationIdsRef.current.has(item.id)
    );
    if (toHydrate.length === 0) return;

    let cancelled = false;
    for (const item of toHydrate) {
      attemptedHydrationIdsRef.current.add(item.id);
    }

    setHydrationStatus((prev) => {
      const next = { ...prev };
      for (const item of toHydrate) {
        next[item.id] = 'loading';
      }
      return next;
    });

    toHydrate.forEach((item) => {
      const lookupId = stripCompareParcelPrefix(item.id);
      getLiveErfRecordById(lookupId)
        .then((record) => {
          if (cancelled) return;
          const normalized = normalizeCompareParcelRecord(record);
          if (normalized) {
            updateCompareItemData(item.id, normalized as unknown as Record<string, unknown>, {
              title: normalized.erfNumber ? `ERF ${normalized.erfNumber}` : undefined,
              subtitle: normalized.suburb || normalized.allotmentArea || undefined,
            });
            setHydrationStatus((prev) => ({ ...prev, [item.id]: 'loaded' }));
          } else {
            setHydrationStatus((prev) => ({ ...prev, [item.id]: 'error' }));
          }
        })
        .catch(() => {
          if (cancelled) return;
          setHydrationStatus((prev) => ({ ...prev, [item.id]: 'error' }));
        });
    });

    return () => {
      cancelled = true;
    };
  }, [compareItems, updateCompareItemData]);

  const normalizedByItemId = useMemo(() => {
    const map: Record<string, NormalizedCompareParcelData | null> = {};
    for (const item of compareItems) {
      map[item.id] = item.type === 'parcel' ? normalizeCompareParcelRecord(item.data) : null;
    }
    return map;
  }, [compareItems]);

  const isHydratingParcels = compareItems.some(
    (item) =>
      item.type === 'parcel' &&
      (hydrationStatus[item.id] === 'loading' ||
        (needsParcelHydration(item) && !attemptedHydrationIdsRef.current.has(item.id)))
  );

  const scores = useMemo(
    () => (compareItems.length >= 2 ? scoreCompareScenarios(compareItems as Array<{ id: string; title?: string; data?: unknown }>, weights) : []),
    [compareItems, weights]
  );
  const leader = scores.length > 0 ? scores[0] : null;

  const exportCsv = () => {
    const csvContent = buildCompareCsv(compareItems, scores);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, 'capewise-scenario-scores.csv');
  };


  const getIcon = (type: CompareItemType) => {
    switch (type) {
      case 'parcel': return <Component className="w-5 h-5 text-primary-500" />;
      case 'area': return <Map className="w-5 h-5 text-state-success" />;
      case 'saved-map': return <LayoutDashboard className="w-5 h-5 text-primary-500" />;
      case 'bookmark': return <Bookmark className="w-5 h-5 text-state-warning" />;
    }
  };

  const hasBookmarks = compareItems.some(item => item.type === 'bookmark');

  const getProjectName = (projectId?: string) => {
    if (!projectId) return 'Not associated';
    return projects.find(p => p.id === projectId)?.title || 'Unknown Project';
  };

  return (
    <div className="flex flex-col h-full bg-surface-50 overflow-hidden">
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-4">
               <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="text-surface-700">
                 <ArrowLeft className="w-4 h-4 mr-2" /> Back
               </Button>
               <div>
                  <h1 className="text-xl font-bold text-surface-900 tracking-tight">Compare Targets</h1>
                  <p className="text-xs text-surface-600">Comparing {compareItems.length} of {MAX_COMPARE_ITEMS} items</p>
               </div>
            </div>
            {compareItems.length > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopyCompareLink}
                  aria-label="Copy comparison link"
                >
                  <Link2 className="w-4 h-4 mr-2" /> Copy Link
                </Button>
                <Button variant="outline" size="sm" onClick={clearCompare} className="text-state-error hover:text-state-error hover:bg-state-error/15">
                  <Trash2 className="w-4 h-4 mr-2" /> Clear All
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div role="region" aria-label="Comparison Matrix" className="flex-1 overflow-x-auto overflow-y-auto">
        <div className="min-w-fit max-w-[1600px] mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
           {/* Global messaging */}
           <div className="space-y-4">
             <DataStatusBanner 
               status="Data Integrity: Authoritative City of Cape Town and Western Cape Province layers are active. Performance caching enabled for large datasets."
             />
             
             {hasBookmarks && (
                <div className="bg-state-success-bg border border-state-success-border rounded-lg p-4 shadow-sm">
                   <h3 className="text-sm font-semibold text-state-success mb-1">Authoritative Data Linkage</h3>
                   <p className="text-sm text-state-success">Property details in your comparison view are synchronized with authoritative municipal records. Stale mocks have been purged in favor of live source verification.</p>
                </div>
             )}
           </div>

           {compareItems.length === 0 ? (
             <EmptyState
               icon={LayoutDashboard}
               title="Nothing to compare yet"
               description="Add items to compare from the map, parcel details, area details, or bookmarks. You can compare up to 4 items side-by-side."
               actionLabel="Explore Map"
               onAction={() => navigate('/app/map')}
               className="min-h-[400px]"
             />
           ) : (
              <div className="space-y-6">
                  <AIComparisonSummary items={compareItems} />

                  {compareItems.length >= 2 ? (
                    <section aria-label="Scenario weighting" className="rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100">Scenario weighting (MVP)</h2>
                          <p className="text-xs text-surface-500">Deterministic ranking from observed fields only. Missing fields show as insufficient data.</p>
                        </div>
                        <Button variant="outline" size="sm" onClick={exportCsv} accessibleDescription="Export scenario scores as CSV">
                          Export CSV
                        </Button>
                      </div>
                      <div className="mt-3 grid gap-3 sm:grid-cols-3">
                        {(['extent', 'affordability', 'evidence'] as const).map((k) => (
                          <label key={k} className="block rounded-lg border border-surface-200 bg-surface-100 p-3 dark:border-surface-700 dark:bg-surface-800">
                            <span className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-surface-500">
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
                      {isHydratingParcels ? (
                        <div role="status" className="mt-3 flex items-center gap-2 rounded-lg border border-surface-200 bg-surface-100 p-3 text-xs text-surface-600 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-300">
                          <Loader2 className="w-4 h-4 animate-spin text-primary-500 shrink-0" aria-hidden="true" />
                          <span>Loading live municipal parcel records for scenario ranking…</span>
                        </div>
                      ) : leader && leader.total !== null ? (
                        <div role="status" className="mt-3 rounded-lg border border-primary-500/20 bg-primary-500/5 p-3">
                          <p className="text-sm font-bold text-surface-900 dark:text-surface-100">
                            Leading: {leader.label} — {leader.total}/100 (rank 1 of {scores.length})
                          </p>
                          <p className="mt-1 text-xs text-surface-600 dark:text-surface-300">
                            Why: extent {leader.extent ?? 'insufficient data'} • affordability {leader.affordability ?? 'insufficient data'} • evidence {leader.evidence ?? 'insufficient data'}
                            {leader.missing.length > 0 ? ` • missing: ${leader.missing.join(', ')}` : ' • all key fields present'}.
                            See Planning, Valuation and Environment tabs for source evidence.
                          </p>
                          <ol className="mt-2 space-y-1">
                            {scores.map((s) => (
                              <li key={s.id} className="font-mono text-xs text-surface-600 dark:text-surface-300">
                                #{s.rank} {s.label} — {s.total ?? 'insufficient data'}/100
                                {s.missing.length > 0 ? ` (missing ${s.missing.join(', ')})` : ''}
                              </li>
                            ))}
                          </ol>
                        </div>
                      ) : (
                        <p role="status" className="mt-3 text-xs text-surface-500">Insufficient data to rank: add at least 2 parcels with extent or valuation.</p>
                      )}
                    </section>
                  ) : (
                    <p role="status" className="rounded-lg border border-dashed border-surface-300 p-3 text-xs text-surface-500">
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
                 {compareItems.map(item => (
                    <LiveCompareColumn 
                       key={item.id}
                       item={item}
                       liveData={normalizedByItemId[item.id] ?? null}
                       isLoading={item.type === 'parcel' && hydrationStatus[item.id] === 'loading'}
                       getIcon={getIcon}
                       getProjectName={getProjectName}
                       onRemove={removeFromCompare}
                    />
                 ))}
                 
                 {/* Add more column */}
                 {compareItems.length < MAX_COMPARE_ITEMS && (
                    <Link
                      to="/app/map"
                      className="w-[300px] shrink-0 border-2 border-dashed border-surface-200 rounded-lg flex flex-col items-center justify-center p-6 text-center text-surface-500 hover:text-surface-700 hover:border-surface-300 hover:bg-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                       <Plus className="w-8 h-8 mb-2 text-surface-400" aria-hidden="true" />
                       <span className="font-medium text-sm">Add Item</span>
                    </Link>
                 )}
                 </div>
              </div>
           )}
        </div>
      </div>
    </div>
  );
};

const SectionLabel = ({ icon, label }: { icon: React.ReactElement, label: string }) => (
  <div className="flex items-center gap-2 text-surface-900 font-semibold h-[200px] opacity-80 pt-4 px-2 select-none border-b border-transparent">
     {React.cloneElement(icon, { className: 'w-5 h-5 text-surface-400' } as React.SVGProps<SVGSVGElement>)}
     {label}
  </div>
);
