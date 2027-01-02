/**
 * ============================================================
 * FILE: src/pages/app/AreaDetailPage.tsx
 * PURPOSE:
 *   Detailed multi-tab analysis view for a planning area/precinct in Cape
 *   Town. Aggregates overview, planning & policy, market signals,
 *   environmental analysis, infrastructure & services, projects & activity,
 *   and provenance information for one area identifier from the URL.
 *
 * RESPONSIBILITIES:
 *   - Render live-backed area analysis tabs
 *   - Hydrate suburb roll statistics from GET /api/suburbs with error recovery
 *   - Support adding/removing the hydrated area to the compare tray
 *   - Open bookmark and project-linking dialogs for the area
 *   - Show data status, error/retry, or not-found banners and provenance card
 *
 * ARCHITECTURE ROLE:
 *   Route-level page under /app/areas/:areaId; consumes compare state and
 *   shared map components rather than owning its own data layer.
 *
 * KEY ELEMENTS:
 *   - AreaDetailPage component (named export)
 *   - tabs state switching between analysis sections
 *   - handleCompareClick / AddBookmarkDialog integration
 *
 * DEPENDENCIES:
 *   - react-router useParams/Link
 *   - @/contexts/CompareContext (useCompareState)
 *   - @/components/ui (DataStatusBanner, Button, ProvenanceCard)
 *   - @/components/map/AddBookmarkDialog, EnvironmentalSummaryCard
 *
 * DATA FLOW:
 *   Input:
 *     areaId route parameter; compare state; bookmark dialog actions
 *   Output:
 *     Tabbed area analysis UI; compare tray updates; bookmark creation
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Gated guest Compare clicks behind the inline guestPromptAction
 *     sign-in prompt so unauthenticated visitors do not mutate hidden compare state.
 *   - 2026-12-28: Made AreaDetailPage guest-aware via useAuth(): loads public
 *     GET /api/suburbs stats for guests, skips bookmark/project fetches when
 *     signed out, and gates Bookmark Area, Link to Project, and Area Summary
 *     behind clear sign-in prompts with return-URL state preservation.
 *   - 2026-12-27: Fixed Compare handoff (displayAreaName + hydrated GV2025 metrics),
 *     separated /api/suburbs HTTP 429/502/504/network errors with Retry from HTTP 200
 *     not-found states, removed stale DEMO warning banner and Population & Density
 *     placeholder row, and wired opt-in POST /api/analytics/area-summary synthesis in
 *     Planning & Policy and Infrastructure & Services tabs.
 *   - 2026-12-25: Pointed breadcrumb to /app/suburbs, added header View on Map link
 *     (/app/map?allotmentArea=...), wired Projects & Activity tab to live useBookmarks()
 *     and useProjects() records with project links and notes, and enforced 44px touch
 *     targets with visible focus rings.
 *   - 2026-12-24: Hydrated live suburb roll statistics from GET /api/suburbs and
 *     wired the header "Link to Project" button to LinkToProjectDialog.
 *   - 2026-12-21: Added useAppTitleOverride to refine document.title with the
 *     formatted area name derived from the areaId route parameter.
 *
 * AI AGENT NOTES:
 *   - Preserve normalizeAreaSlug, matchSuburbForAreaId, and getLinkedAreaProjects
 *     exports for unit test compatibility.
 *   - Never persist raw GeoJSON geometry polygons inside CompareItem.data.
 * ============================================================
 */
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, Link, useLocation } from 'react-router';
import { Map as MapIcon, MapPin, ChevronRight, Activity, Layers, Info, FolderPlus, FolderKanban, Bookmark, ArrowUpRight, RefreshCw, LogIn } from 'lucide-react';
import { Button, ProvenanceCard, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/useToast';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { HeadingSection } from '@/components/ui/SectionHeading';
import { AddBookmarkDialog } from '@/components/map/AddBookmarkDialog';
import { LinkToProjectDialog } from '@/components/workspace/LinkToProjectDialog';
import { useCompareState, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { useAuth } from '@/contexts/AuthContext';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import {
  AreaSpatialSummaryPanel,
  mapAreaSummaryHttpError,
  type AreaSpatialSummaryState,
} from '@/components/area/AreaSpatialSummaryPanel';
import { useAppTitleOverride } from '@/hooks/useAppRouteTitle';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useBookmarks, type Bookmark as SavedBookmark } from '@/hooks/useBookmarks';
import { useProjects, type SavedProject } from '@/hooks/useProjects';
import { normalizeAreaSlug, matchSuburbForAreaId } from '@/utils/areaSlug';
import { formatZar } from '@/utils/formatters';
import { computeValidatedSuburbBbox, fetchSuburbForAreaId } from '@/utils/suburbLookup';
import { auth } from '@/lib/firebase';
import type { SuburbListItem } from '@/types/suburb';

export { normalizeAreaSlug, matchSuburbForAreaId };

export interface LinkedAreaProject {
  bookmark: SavedBookmark;
  projectId: string;
  project: SavedProject | null;
}

export function getLinkedAreaProjects(
  areaId: string | undefined,
  bookmarks: SavedBookmark[],
  projects: SavedProject[],
): LinkedAreaProject[] {
  if (!areaId) return [];
  const normalizedCurrentId = normalizeAreaSlug(areaId).toLowerCase();
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  return bookmarks
    .filter((b) => {
      if (b.type !== 'area' || !b.projectId) return false;
      const refId = typeof b.featureRef?.id === 'string' ? b.featureRef.id : '';
      if (!refId) return false;
      return (
        refId === areaId ||
        normalizeAreaSlug(refId).toLowerCase() === normalizedCurrentId
      );
    })
    .map((bookmark) => ({
      bookmark,
      projectId: bookmark.projectId as string,
      project: bookmark.projectId ? projectMap.get(bookmark.projectId) ?? null : null,
    }));
}

const AREA_ZAR_OPTIONS = {
  fallback: 'Not available from source',
  spaceAfterSymbol: true,
} as const;

export const AreaDetailPage = () => {
  const { areaId } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const isAuthenticated = Boolean(user);
  const normalizedArea = areaId ? normalizeAreaSlug(areaId) : '';
  const formattedArea = normalizedArea
    ? normalizedArea.replace(/\b\w/g, (c) => c.toUpperCase())
    : null;
  const [matchedSuburb, setMatchedSuburb] = useState<SuburbListItem | null>(null);
  const [suburbSource, setSuburbSource] = useState<string | null>(null);
  const [suburbError, setSuburbError] = useState<string | null>(null);
  const [suburbFetchNonce, setSuburbFetchNonce] = useState(0);
  const [isLoadingSuburb, setIsLoadingSuburb] = useState(Boolean(areaId));
  const [areaSummaryState, setAreaSummaryState] = useState<AreaSpatialSummaryState>({
    isLoading: false,
    error: null,
    errorStatus: null,
    result: null,
  });
  const summaryAbortRef = useRef<AbortController | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [bookmarkDialogOpen, setBookmarkDialogOpen] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [guestPromptAction, setGuestPromptAction] = useState<string | null>(null);
  const { addToCompare, isComparing, removeFromCompare } = useCompareState();
  const { toast } = useToast();
  const {
    bookmarks,
    isLoading: isLoadingBookmarks,
    error: bookmarksError,
    fetchBookmarks,
  } = useBookmarks(undefined, { enabled: isAuthenticated });
  const {
    projects,
    isLoading: isLoadingProjects,
    error: projectsError,
    fetchProjects,
  } = useProjects({ enabled: isAuthenticated });

  const displayAreaName = matchedSuburb?.suburb || formattedArea || areaId || 'Area';
  const mapSuburbQuery = matchedSuburb?.suburb || formattedArea || normalizedArea;
  const mapHref = mapSuburbQuery
    ? `/app/map?allotmentArea=${encodeURIComponent(mapSuburbQuery)}`
    : '/app/map';

  const linkedAreaProjects = useMemo(
    () => getLinkedAreaProjects(areaId, bookmarks, projects),
    [areaId, bookmarks, projects],
  );

  const bboxValidation = useMemo(
    () => computeValidatedSuburbBbox(matchedSuburb?.geometry),
    [matchedSuburb?.geometry],
  );

  useEffect(() => {
    summaryAbortRef.current?.abort();
    summaryAbortRef.current = null;
    setAreaSummaryState({
      isLoading: false,
      error: null,
      errorStatus: null,
      result: null,
    });
    setGuestPromptAction(null);
    return () => {
      summaryAbortRef.current?.abort();
      summaryAbortRef.current = null;
    };
  }, [areaId]);

  useRouteMeta({
    title: displayAreaName ? `${displayAreaName} — Area Analysis — CapeWise GIS` : 'Area Analysis — CapeWise GIS',
  });
  useAppTitleOverride(displayAreaName);

  useEffect(() => {
    let cancelled = false;
    if (!areaId || !normalizedArea) {
      setMatchedSuburb(null);
      setSuburbSource(null);
      setSuburbError(null);
      setIsLoadingSuburb(false);
      return;
    }

    const controller = new AbortController();

    const fetchSuburb = async () => {
      setIsLoadingSuburb(true);
      setMatchedSuburb(null);
      setSuburbSource(null);
      setSuburbError(null);
      try {
        const result = await fetchSuburbForAreaId(areaId, { signal: controller.signal });
        if (cancelled || controller.signal.aborted) return;
        setMatchedSuburb(result.suburb);
        setSuburbSource(result.source);
        setSuburbError(null);
      } catch (err: unknown) {
        if (cancelled || controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setMatchedSuburb(null);
        setSuburbSource(null);
        setSuburbError(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to reach the suburb valuation service. Check your connection and try again.',
        );
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setIsLoadingSuburb(false);
        }
      }
    };

    void fetchSuburb();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [areaId, normalizedArea, suburbFetchNonce]);

  const handleRetrySuburb = useCallback(() => {
    setSuburbFetchNonce((n) => n + 1);
  }, []);

  const handleGenerateAreaSummary = useCallback(async () => {
    if (!isAuthenticated) {
      setGuestPromptAction('generate an AI area summary');
      return;
    }
    if (!bboxValidation.ok) return;

    summaryAbortRef.current?.abort();
    const controller = new AbortController();
    summaryAbortRef.current = controller;

    setAreaSummaryState((prev) => ({
      ...prev,
      isLoading: true,
      error: null,
      errorStatus: null,
    }));

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const response = await fetch('/api/analytics/area-summary', {
        method: 'POST',
        headers,
        body: JSON.stringify({ bbox: bboxValidation.bbox }),
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!response.ok) {
        setAreaSummaryState((prev) => ({
          ...prev,
          isLoading: false,
          error: mapAreaSummaryHttpError(response.status, payload),
          errorStatus: response.status,
        }));
        return;
      }

      const summaryText =
        typeof payload?.summary === 'string' && payload.summary.trim().length > 0
          ? payload.summary
          : 'No spatial summary text was returned.';
      const rawData =
        payload?.data && typeof payload.data === 'object'
          ? (payload.data as Record<string, unknown>)
          : {};
      const returnedBbox =
        Array.isArray(rawData.bbox) && rawData.bbox.length === 4
          ? (rawData.bbox as [number, number, number, number])
          : bboxValidation.bbox;

      setAreaSummaryState({
        isLoading: false,
        error: null,
        errorStatus: null,
        result: {
          summary: summaryText,
          data: {
            bbox: returnedBbox,
            terrainStats:
              rawData.terrainStats && typeof rawData.terrainStats === 'object'
                ? (rawData.terrainStats as {
                    avgElevation?: number | string | null;
                    maxSlope?: number | string | null;
                    unitElevation?: string;
                    unitSlope?: string;
                    sampleCount?: number;
                    provenance?: string;
                  })
                : undefined,
            bigquery: typeof rawData.bigquery === 'string' ? rawData.bigquery : undefined,
          },
          generatedAt: new Date().toISOString(),
        },
      });
    } catch (err: unknown) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return;
      }
      setAreaSummaryState((prev) => ({
        ...prev,
        isLoading: false,
        error: 'Unable to reach the area summary service. Check your connection and try again.',
        errorStatus: null,
      }));
    } finally {
      if (summaryAbortRef.current === controller) {
        summaryAbortRef.current = null;
      }
    }
  }, [bboxValidation, isAuthenticated]);

  const handleBookmarkClick = () => {
    if (!areaId) return;
    if (!isAuthenticated) {
      setGuestPromptAction('bookmark this area');
      return;
    }
    setBookmarkDialogOpen(true);
  };

  const handleLinkToProjectClick = () => {
    if (!areaId) return;
    if (!isAuthenticated) {
      setGuestPromptAction('link this area to a workspace project');
      return;
    }
    setLinkDialogOpen(true);
  };

  const handleCompareClick = () => {
    if (!areaId) return;
    if (!isAuthenticated) {
      setGuestPromptAction('compare this area with other Cape Town suburbs');
      return;
    }
    if (isComparing(areaId)) {
      removeFromCompare(areaId);
    } else {
      const hydratedData = matchedSuburb
        ? {
            suburb: matchedSuburb.suburb,
            municipality: 'City of Cape Town',
            medianValueZar: matchedSuburb.medianValueZar,
            marketValuation: matchedSuburb.medianValueZar,
            valuationZar: matchedSuburb.medianValueZar,
            zarPerSqm: matchedSuburb.zarPerSqm,
            propertyCount: matchedSuburb.propertyCount,
            valueChangePct: matchedSuburb.valueChangePct,
            provenanceBadge: matchedSuburb.provenanceBadge,
            provenance: {
              sourceId: 'coct-valuations-suburbs-gv2025',
              sourceName:
                suburbSource ||
                'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
              retrievalTimestamp: new Date().toISOString(),
              verificationStatus: 'verified-source-record',
            },
          }
        : undefined;

      const result = addToCompare({
        id: areaId,
        type: 'area',
        title: displayAreaName,
        projectId: null,
        ...(hydratedData ? { data: hydratedData } : {}),
      });
      if (result === 'full') {
        toast({
          title: 'Comparison tray is full',
          description: `The tray already holds ${MAX_COMPARE_ITEMS} items. Remove one before adding another area.`,
          variant: 'destructive',
        });
      }
    }
  };

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'planning', label: 'Planning & Policy' },
    { id: 'market', label: 'Market Signals' },
    { id: 'env', label: 'Environmental Analysis' },
    { id: 'infrastructure', label: 'Infrastructure & Services' },
    { id: 'projects', label: 'Projects & Activity' },
    { id: 'provenance', label: 'Provenance' },
  ];

  return (
    <Tabs
      value={activeTab}
      onValueChange={setActiveTab}
      className="flex flex-col h-full bg-surface-50"
    >
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-surface-500 mb-1">
                <Link
                  to="/app/suburbs"
                  className="inline-flex items-center min-h-[44px] -my-2 pr-1 hover:text-surface-900 transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Suburbs &amp; Areas
                </Link>
                <ChevronRight className="w-4 h-4 mx-1" aria-hidden="true" />
                <span>Area Analysis</span>
              </div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2 capitalize">
                <MapIcon className="w-6 h-6 text-primary-600" aria-hidden="true" />
                {displayAreaName}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={mapHref}
                aria-label={`View on map: ${displayAreaName}`}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3 py-2 rounded-lg border border-surface-200 bg-surface-50 text-xs font-medium text-surface-700 hover:bg-surface-100 hover:text-primary-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
              >
                <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>View on map</span>
              </Link>
              <Button
                variant={isAuthenticated && isComparing(areaId!) ? "secondary" : "outline"}
                size="sm"
                className="min-h-[44px]"
                onClick={handleCompareClick}
                disabled={!areaId}
              >
                <Layers className="w-4 h-4 mr-2" aria-hidden="true" />
                {isAuthenticated && isComparing(areaId!) ? 'Remove from Compare' : 'Compare'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px]"
                onClick={handleBookmarkClick}
                disabled={!areaId}
              >
                <Bookmark className="w-4 h-4 mr-2" aria-hidden="true" />
                Bookmark Area
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px]"
                onClick={handleLinkToProjectClick}
                disabled={!areaId}
              >
                <FolderPlus className="w-4 h-4 mr-2" aria-hidden="true" />
                Link to Project
              </Button>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <TabsList
            variant="underline"
            aria-label="Area detail sections"
            className="gap-6 border-b-0 border-t border-surface-200 mt-4"
          >
            {tabs.map(tab => (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                variant="underline"
                className="px-1 py-3 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </header>

      <div role="region" aria-label="Area Detail Content" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-4xl mx-auto space-y-6">
          {!isAuthenticated && guestPromptAction && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-lg border border-primary-tint bg-primary-tint p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="space-y-1">
                <p className="text-sm font-semibold text-surface-900">
                  Sign in to {guestPromptAction}
                </p>
                <p className="text-xs text-surface-600">
                  You will return directly to {displayAreaName} after signing in.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to="/sign-in"
                  state={{ from: location }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-xs font-semibold text-surface-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                >
                  <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Sign in</span>
                </Link>
                <Link
                  to="/sign-up"
                  state={{ from: location }}
                  className="inline-flex items-center justify-center min-h-[44px] px-3 py-2 rounded-lg border border-surface-300 bg-surface-50 hover:bg-surface-100 text-xs font-semibold text-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                >
                  Create account
                </Link>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-[44px]"
                  onClick={() => setGuestPromptAction(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {isLoadingSuburb ? (
            <div className="bg-surface-50 rounded-lg border border-surface-200 p-4 space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-80" />
            </div>
          ) : suburbError ? (
            <InlineAlert variant="error" title="Unable to load suburb valuation data">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs leading-relaxed">{suburbError}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-[44px] shrink-0"
                  onClick={handleRetrySuburb}
                >
                  <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            </InlineAlert>
          ) : matchedSuburb ? (
            <DataStatusBanner
              variant="info"
              title={`Live Suburb Valuation Roll — ${matchedSuburb.suburb}`}
              description={`Hydrated from ${suburbSource || 'City of Cape Town Valuation Roll (GV2025)'}. ${matchedSuburb.propertyCount.toLocaleString('en-ZA')} rated properties on record.`}
            />
          ) : (
            areaId && (
              <DataStatusBanner
                variant="error"
                title="Area not found"
                status={`No verified suburb record matches "${displayAreaName}" in the City of Cape Town valuation roll.`}
              />
            )
          )}

          <TabsContent value="overview" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
               <div className="flex flex-wrap items-center justify-between gap-2">
                 <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
                   <Info className="w-5 h-5 text-surface-400" />
                   Area Overview
                 </h2>
                 {matchedSuburb && (
                   <Link
                     to={`/app/suburbs?search=${encodeURIComponent(matchedSuburb.suburb)}`}
                     className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 hover:text-primary-700"
                   >
                     View in Suburb Comparison
                     <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                   </Link>
                 )}
               </div>
               <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                 <div>
                   <span className="text-sm font-medium text-surface-500">Area Name</span>
                   <span className="mt-1 text-sm text-surface-900 capitalize block">{displayAreaName}</span>
                 </div>
                 <div>
                   <span className="text-sm font-medium text-surface-500">Rated Properties (GV2025)</span>
                   <span className="mt-1 text-sm text-surface-900 block font-medium">
                     {matchedSuburb ? matchedSuburb.propertyCount.toLocaleString('en-ZA') : 'Not available from source'}
                   </span>
                 </div>
                 <div>
                   <span className="text-sm font-medium text-surface-500">Median Municipal Valuation</span>
                   <span className="mt-1 text-sm text-surface-900 block font-semibold">
                     {matchedSuburb ? formatZar(matchedSuburb.medianValueZar, AREA_ZAR_OPTIONS) : 'Not available from source'}
                   </span>
                 </div>
                 <div>
                   <span className="text-sm font-medium text-surface-500">Median Rate per m²</span>
                   <span className="mt-1 text-sm text-surface-900 block font-medium">
                     {matchedSuburb && matchedSuburb.zarPerSqm != null
                       ? `${formatZar(matchedSuburb.zarPerSqm, AREA_ZAR_OPTIONS)} / m²`
                       : 'Not available from source'}
                   </span>
                 </div>
                 <div>
                   <span className="text-sm font-medium text-surface-500">Valuation Roll Change</span>
                   <span className="mt-1 text-sm text-surface-900 block font-medium">
                     {matchedSuburb && matchedSuburb.valueChangePct != null
                       ? `${matchedSuburb.valueChangePct >= 0 ? '+' : ''}${matchedSuburb.valueChangePct.toFixed(1)}%`
                       : 'Not available from source'}
                   </span>
                 </div>
               </div>
          </TabsContent>

          <TabsContent value="planning" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
              <AreaSpatialSummaryPanel
                areaName={displayAreaName}
                tabContext="planning"
                bboxValidation={bboxValidation}
                state={areaSummaryState}
                isGuest={!isAuthenticated}
                signInState={{ from: location }}
                onGenerate={() => {
                  void handleGenerateAreaSummary();
                }}
              />
          </TabsContent>
          <TabsContent value="market" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
               {matchedSuburb ? (
                 <div className="space-y-6">
                   <div className="flex flex-wrap items-center justify-between gap-2">
                     <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
                       <Activity className="w-5 h-5 text-primary-600" />
                       Valuation Roll Market Signals
                     </h2>
                     <span className="text-xs font-mono px-2 py-0.5 rounded bg-surface-100 text-surface-700 border border-surface-200">
                       {matchedSuburb.provenanceBadge}
                     </span>
                   </div>
                   <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                     <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-4">
                       <span className="text-xs font-medium text-surface-600 block">Median Value</span>
                       <span className="text-lg font-bold text-surface-900 mt-1 block">
                         {formatZar(matchedSuburb.medianValueZar, AREA_ZAR_OPTIONS)}
                       </span>
                     </div>
                     <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-4">
                       <span className="text-xs font-medium text-surface-600 block">ZAR per m²</span>
                       <span className="text-lg font-bold text-surface-900 mt-1 block">
                         {matchedSuburb.zarPerSqm != null ? `${formatZar(matchedSuburb.zarPerSqm, AREA_ZAR_OPTIONS)}/m²` : 'Not available'}
                       </span>
                     </div>
                     <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-4">
                       <span className="text-xs font-medium text-surface-600 block">Roll Count</span>
                       <span className="text-lg font-bold text-surface-900 mt-1 block">
                         {matchedSuburb.propertyCount.toLocaleString('en-ZA')}
                       </span>
                     </div>
                   </div>
                 </div>
               ) : (
                 <div className="flex flex-col items-center py-12 text-center">
                   <Activity className="w-12 h-12 text-surface-300 mb-4" />
                   <h2 className="text-lg font-semibold text-surface-900">Market Signals</h2>
                   <p className="text-surface-500 max-w-md">
                     <strong>No market source connected yet.</strong> Metrics for listing activity, transfer trends, and val summaries will be configured once verified integrations exist.
                   </p>
                 </div>
               )}
          </TabsContent>

          <TabsContent value="env" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
                <HeadingSection level={2}>
                  <EnvironmentalSummaryCard featureId={areaId} />
                </HeadingSection>
          </TabsContent>

          <TabsContent value="infrastructure" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
              <AreaSpatialSummaryPanel
                areaName={displayAreaName}
                tabContext="infrastructure"
                bboxValidation={bboxValidation}
                state={areaSummaryState}
                isGuest={!isAuthenticated}
                signInState={{ from: location }}
                onGenerate={() => {
                  void handleGenerateAreaSummary();
                }}
              />
          </TabsContent>
          <TabsContent value="projects" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
                      <FolderKanban className="w-5 h-5 text-primary-600" aria-hidden="true" />
                      Projects &amp; Activity
                    </h2>
                    <p className="text-xs text-surface-500 mt-0.5">
                      Workspace projects linked to {displayAreaName}.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-[44px]"
                    onClick={handleLinkToProjectClick}
                    disabled={!areaId}
                  >
                    <FolderPlus className="w-4 h-4 mr-2" aria-hidden="true" />
                    Link to Project
                  </Button>
                </div>

                {!isAuthenticated ? (
                  <div className="flex flex-col items-center py-8 text-center">
                    <LogIn className="w-10 h-10 text-primary-500 mb-3" aria-hidden="true" />
                    <h3 className="text-base font-semibold text-surface-900">Sign in to link workspace projects</h3>
                    <p className="text-sm text-surface-600 max-w-md mt-1">
                      Save {displayAreaName} to bookmarks, attach due-diligence notes, and track linked workspace projects after signing in.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3 mt-4">
                      <Link
                        to="/sign-in"
                        state={{ from: location }}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-xs font-semibold text-surface-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                      >
                        <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Sign in</span>
                      </Link>
                      <Link
                        to="/sign-up"
                        state={{ from: location }}
                        className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg border border-surface-300 bg-surface-50 hover:bg-surface-100 text-xs font-semibold text-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                      >
                        Create account
                      </Link>
                    </div>
                  </div>
                ) : isLoadingBookmarks || isLoadingProjects ? (
                  <div className="space-y-3" aria-label="Loading linked projects">
                    <Skeleton className="h-20 w-full rounded-lg" />
                    <Skeleton className="h-20 w-full rounded-lg" />
                  </div>
                ) : bookmarksError || projectsError ? (
                  <DataStatusBanner
                    variant="error"
                    title="Unable to load linked projects"
                    description={bookmarksError || projectsError || 'Please try again.'}
                  />
                ) : linkedAreaProjects.length > 0 ? (
                  <ul className="space-y-3" aria-label="Linked projects">
                    {linkedAreaProjects.map(({ bookmark, project }) => {
                      const projectId = bookmark.projectId as string;
                      const projectTitle = project?.title || 'Linked Project';
                      return (
                        <li
                          key={bookmark.id}
                          className="rounded-lg border border-surface-200 bg-surface-100/50 p-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                to={`/app/projects/${projectId}`}
                                className="inline-flex items-center gap-1.5 min-h-[44px] -my-2 font-semibold text-sm text-primary-700 hover:text-primary-800 hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                              >
                                <span>{projectTitle}</span>
                                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              </Link>
                              {project?.status && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded bg-surface-200 text-surface-700">
                                  {project.status}
                                </span>
                              )}
                            </div>
                            {project?.description && (
                              <p className="text-xs text-surface-600 line-clamp-2">
                                {project.description}
                              </p>
                            )}
                            {bookmark.notes && (
                              <div className="rounded-md bg-surface-50 border border-surface-200 px-3 py-2 text-xs text-surface-700">
                                <span className="font-semibold text-surface-600">Notes: </span>
                                {bookmark.notes}
                              </div>
                            )}
                          </div>
                          <Link
                            to={`/app/projects/${projectId}`}
                            aria-label={`Open project: ${projectTitle}`}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-surface-200 bg-surface-50 text-xs font-medium text-surface-700 hover:bg-surface-100 hover:text-primary-700 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
                          >
                            <span>Open project</span>
                            <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="flex flex-col items-center py-8 text-center">
                    <FolderPlus className="w-12 h-12 text-surface-300 mb-3" aria-hidden="true" />
                    <h3 className="text-base font-semibold text-surface-900">No linked projects yet</h3>
                    <p className="text-sm text-surface-500 max-w-md mt-1">
                      Link this area to an existing or new workspace project to track due diligence notes and related activity.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4 min-h-[44px]"
                      onClick={() => setLinkDialogOpen(true)}
                      disabled={!areaId}
                    >
                      <FolderPlus className="w-4 h-4 mr-2" aria-hidden="true" />
                      Link to Project
                    </Button>
                  </div>
                )}
          </TabsContent>

          <TabsContent value="provenance" className="mt-0 space-y-6">
              <ProvenanceCard 
                source={
                  matchedSuburb
                    ? {
                        id: "coct-valuations-suburbs-gv2025",
                        sourceId: "coct-valuations-suburbs-gv2025",
                        name: suburbSource || "City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)",
                        websiteUrl: "https://odp-cctegis.opendata.arcgis.com/",
                        category: 'market',
                        coverage: 'City of Cape Town',
                        isPublic: true,
                        purposeDesc: 'Aggregated municipal valuation roll metrics by suburb.',
                        licenseNote: "CCT Open Data License",
                        qualityBadge: "verified"
                      }
                    : {
                        id: "missing",
                        sourceId: "missing",
                        name: "No verified sources connected yet.",
                        websiteUrl: "#",
                        category: 'registry',
                        coverage: 'None',
                        isPublic: false,
                        purposeDesc: 'N/A',
                        licenseNote: "N/A",
                        qualityBadge: "unknown"
                      }
                }
              />
          </TabsContent>

        </div>
      </div>

      {isAuthenticated && bookmarkDialogOpen && (
        <AddBookmarkDialog 
          isOpen={bookmarkDialogOpen} 
          onClose={() => setBookmarkDialogOpen(false)} 
          currentFeatureId={areaId}
        />
      )}

      {isAuthenticated && linkDialogOpen && (
        <LinkToProjectDialog
          isOpen={linkDialogOpen}
          onClose={() => setLinkDialogOpen(false)}
          entityId={areaId || ''}
          entityLabel={displayAreaName}
          entityType="area"
          entitySuburb={matchedSuburb?.suburb || formattedArea || undefined}
          defaultProjectTitle={displayAreaName ? `${displayAreaName} Area Study` : ''}
          onLinked={() => {
            void fetchProjects();
            void fetchBookmarks();
          }}
        />
      )}
    </Tabs>
  );
};
