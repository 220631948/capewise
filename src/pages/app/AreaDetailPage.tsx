/**
 * ============================================================
 * FILE: src/pages/app/AreaDetailPage.tsx
 * PURPOSE:
 *   Detailed multi-tab analysis view for a planning area/precinct in Cape
 *   Town. Aggregates overview, market signals, environmental analysis,
 *   projects & activity, and provenance information for one area identifier
 *   from the URL.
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
 *   - 2026-12-27: Passed clean displayAreaName and slim hydrated GV2025 metrics
 *     plus provenance into CompareContext; preserved HTTP/network /api/suburbs
 *     errors with an accessible Retry banner; gated Area not found to HTTP 200
 *     misses; removed stale DEMO banner and unbacked Planning, Infrastructure,
 *     and Population placeholders.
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
import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router';
import { Map as MapIcon, MapPin, ChevronRight, Activity, Layers, Info, FolderPlus, FolderKanban, Bookmark, ArrowUpRight, RefreshCw } from 'lucide-react';
import { Button, ProvenanceCard, Skeleton } from '@/components/ui';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { AddBookmarkDialog } from '@/components/map/AddBookmarkDialog';
import { LinkToProjectDialog } from '@/components/workspace/LinkToProjectDialog';
import { useCompareState } from '@/contexts/CompareContext';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import { useAppTitleOverride } from '@/hooks/useAppRouteTitle';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useBookmarks, type Bookmark as SavedBookmark } from '@/hooks/useBookmarks';
import { useProjects, type SavedProject } from '@/hooks/useProjects';
import { normalizeAreaSlug, matchSuburbForAreaId } from '@/utils/areaSlug';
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

const GV2025_SOURCE_ID = 'coct-valuations-suburbs-gv2025';
const GV2025_DEFAULT_SOURCE_NAME =
  'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)';

class SuburbFetchError extends Error {
  status: number;
  detail: string | null;

  constructor(status: number, detail: string | null = null) {
    super(detail || `HTTP ${status}`);
    this.name = 'SuburbFetchError';
    this.status = status;
    this.detail = detail;
  }
}

function formatSuburbFetchError(err: unknown): string {
  if (err instanceof SuburbFetchError) {
    if (err.status === 429) {
      return `Too many requests to the suburb valuation roll (HTTP 429). ${err.detail || 'Please wait a moment and try again.'}`;
    }
    if (err.status === 504) {
      return `The City of Cape Town valuation roll timed out (HTTP 504). ${err.detail || 'Please retry in a moment.'}`;
    }
    if (err.status === 502) {
      return `The City of Cape Town valuation roll is temporarily unavailable (HTTP 502). ${err.detail || 'Please retry in a moment.'}`;
    }
    return `Unable to load suburb valuation data (HTTP ${err.status}). ${err.detail || 'Please try again.'}`;
  }
  if (err instanceof Error && err.message) {
    return `Unable to reach the suburb valuation service (${err.message}). Check your connection and try again.`;
  }
  return 'Unable to reach the suburb valuation service. Check your connection and try again.';
}

function formatZar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Not available from source';
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

export const AreaDetailPage = () => {
  const { areaId } = useParams();
  const normalizedArea = areaId ? normalizeAreaSlug(areaId) : '';
  const formattedArea = normalizedArea
    ? normalizedArea.replace(/\b\w/g, (c) => c.toUpperCase())
    : null;
  const [matchedSuburb, setMatchedSuburb] = useState<SuburbListItem | null>(null);
  const [suburbSource, setSuburbSource] = useState<string | null>(null);
  const [suburbRetrievedAt, setSuburbRetrievedAt] = useState<string | null>(null);
  const [suburbError, setSuburbError] = useState<string | null>(null);
  const [suburbLookupSucceeded, setSuburbLookupSucceeded] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [isLoadingSuburb, setIsLoadingSuburb] = useState(Boolean(areaId));
  const [activeTab, setActiveTab] = useState('overview');
  const [bookmarkDialogOpen, setBookmarkDialogOpen] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const { addToCompare, isComparing, removeFromCompare } = useCompareState();
  const {
    bookmarks,
    isLoading: isLoadingBookmarks,
    error: bookmarksError,
    fetchBookmarks,
  } = useBookmarks();
  const {
    projects,
    isLoading: isLoadingProjects,
    error: projectsError,
    fetchProjects,
  } = useProjects();

  const displayAreaName = matchedSuburb?.suburb || formattedArea || areaId || 'Area';
  const mapSuburbQuery = matchedSuburb?.suburb || formattedArea || normalizedArea;
  const mapHref = mapSuburbQuery
    ? `/app/map?allotmentArea=${encodeURIComponent(mapSuburbQuery)}`
    : '/app/map';

  const linkedAreaProjects = useMemo(
    () => getLinkedAreaProjects(areaId, bookmarks, projects),
    [areaId, bookmarks, projects],
  );

  useRouteMeta({
    title: displayAreaName ? `${displayAreaName} — Area Analysis — CapeWise GIS` : 'Area Analysis — CapeWise GIS',
  });
  useAppTitleOverride(displayAreaName);

  useEffect(() => {
    let cancelled = false;
    if (!areaId || !normalizedArea) {
      setMatchedSuburb(null);
      setSuburbSource(null);
      setSuburbRetrievedAt(null);
      setSuburbError(null);
      setSuburbLookupSucceeded(false);
      setIsLoadingSuburb(false);
      return;
    }

    const fetchSuburb = async () => {
      setIsLoadingSuburb(true);
      setMatchedSuburb(null);
      setSuburbSource(null);
      setSuburbRetrievedAt(null);
      setSuburbError(null);
      setSuburbLookupSucceeded(false);
      try {
        const querySuburbs = async (searchTerm: string) => {
          const params = new URLSearchParams({
            search: searchTerm,
            pageSize: '20',
          });
          const response = await fetch(`/api/suburbs?${params.toString()}`);
          if (!response.ok) {
            let detail: string | null = null;
            try {
              const body = await response.json();
              if (typeof body?.detail === 'string' && body.detail.trim()) {
                detail = body.detail.trim();
              } else if (typeof body?.error === 'string' && body.error.trim()) {
                detail = body.error.trim();
              }
            } catch {
              // Non-JSON error body; fall back to HTTP status description
            }
            throw new SuburbFetchError(response.status, detail);
          }
          return response.json();
        };

        const data = await querySuburbs(normalizedArea);
        if (cancelled) return;
        let match = matchSuburbForAreaId(areaId, Array.isArray(data?.suburbs) ? data.suburbs : []);
        let sourceLabel = typeof data?.source === 'string' ? data.source : null;

        // Fallback for hyphenated suburb names (e.g., "BO-KAAP") where replacing
        // hyphens with spaces misses substring matching on /api/suburbs.
        if (!match) {
          let decodedRaw = areaId;
          try {
            decodedRaw = decodeURIComponent(areaId);
          } catch {
            // Keep raw areaId if percent-decoding fails
          }
          if (decodedRaw.toLowerCase() !== normalizedArea.toLowerCase()) {
            const fallbackData = await querySuburbs(decodedRaw);
            if (cancelled) return;
            match = matchSuburbForAreaId(
              areaId,
              Array.isArray(fallbackData?.suburbs) ? fallbackData.suburbs : []
            );
            if (typeof fallbackData?.source === 'string') {
              sourceLabel = fallbackData.source;
            }
          }
        }

        setMatchedSuburb(match);
        setSuburbSource(sourceLabel);
        setSuburbRetrievedAt(match ? new Date().toISOString() : null);
        setSuburbError(null);
        setSuburbLookupSucceeded(true);
      } catch (err) {
        if (!cancelled) {
          setMatchedSuburb(null);
          setSuburbSource(null);
          setSuburbRetrievedAt(null);
          setSuburbLookupSucceeded(false);
          setSuburbError(formatSuburbFetchError(err));
        }
      } finally {
        if (!cancelled) setIsLoadingSuburb(false);
      }
    };

    void fetchSuburb();
    return () => {
      cancelled = true;
    };
  }, [areaId, normalizedArea, retryNonce]);

  const handleRetrySuburb = () => {
    setRetryNonce((prev) => prev + 1);
  };

  const handleCompareClick = () => {
    if (!areaId) return;
    if (isComparing(areaId)) {
      removeFromCompare(areaId);
    } else {
      const compareData = matchedSuburb
        ? {
            suburb: matchedSuburb.suburb,
            municipality: 'City of Cape Town',
            valuationZar: matchedSuburb.medianValueZar,
            zarPerSqm: matchedSuburb.zarPerSqm,
            propertyCount: matchedSuburb.propertyCount,
            valueChangePct: matchedSuburb.valueChangePct,
            provenance: {
              sourceId: GV2025_SOURCE_ID,
              sourceName: suburbSource || GV2025_DEFAULT_SOURCE_NAME,
              retrievalTimestamp: suburbRetrievedAt || new Date().toISOString(),
              verificationStatus: 'verified-source-record',
            },
          }
        : null;
      addToCompare({
        id: areaId,
        type: 'area',
        title: displayAreaName,
        projectId: null,
        ...(compareData ? { data: compareData } : {}),
      });
    }
  };

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'market', label: 'Market Signals' },
    { id: 'env', label: 'Environmental Analysis' },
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
                variant={isComparing(areaId!) ? "secondary" : "outline"}
                size="sm"
                className="min-h-[44px]"
                onClick={handleCompareClick}
                disabled={!areaId}
              >
                <Layers className="w-4 h-4 mr-2" aria-hidden="true" />
                {isComparing(areaId!) ? 'Remove from Compare' : 'Compare'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px]"
                onClick={() => setBookmarkDialogOpen(true)}
                disabled={!areaId}
              >
                <Bookmark className="w-4 h-4 mr-2" aria-hidden="true" />
                Bookmark Area
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px]"
                onClick={() => setLinkDialogOpen(true)}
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
          {isLoadingSuburb ? (
            <div className="bg-surface-50 rounded-lg border border-surface-200 p-4 space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-80" />
            </div>
          ) : matchedSuburb ? (
            <DataStatusBanner
              variant="info"
              title={`Live Suburb Valuation Roll — ${matchedSuburb.suburb}`}
              description={`Hydrated from ${suburbSource || 'City of Cape Town Valuation Roll (GV2025)'}. ${matchedSuburb.propertyCount.toLocaleString('en-ZA')} rated properties on record.`}
            />
          ) : suburbError ? (
            <InlineAlert
              variant="error"
              title="Unable to load suburb data"
              className="p-4 text-sm"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="leading-relaxed">{suburbError}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-[44px] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  onClick={handleRetrySuburb}
                >
                  <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            </InlineAlert>
          ) : suburbLookupSucceeded && areaId ? (
            <DataStatusBanner
              variant="error"
              title="Area not found"
              status={`No verified City of Cape Town valuation roll record matches "${areaId}". Check the suburb name or browse the Suburbs & Areas directory.`}
            />
          ) : null}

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
                     {matchedSuburb ? formatZar(matchedSuburb.medianValueZar) : 'Not available from source'}
                   </span>
                 </div>
                 <div>
                   <span className="text-sm font-medium text-surface-500">Median Rate per m²</span>
                   <span className="mt-1 text-sm text-surface-900 block font-medium">
                     {matchedSuburb && matchedSuburb.zarPerSqm != null
                       ? `${formatZar(matchedSuburb.zarPerSqm)} / m²`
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

          <TabsContent value="market" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
               {matchedSuburb ? (
                 <div className="space-y-6">
                   <div className="flex flex-wrap items-center justify-between gap-2">
                     <h3 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
                       <Activity className="w-5 h-5 text-primary-600" />
                       Valuation Roll Market Signals
                     </h3>
                     <span className="text-xs font-mono px-2 py-0.5 rounded bg-surface-100 text-surface-700 border border-surface-200">
                       {matchedSuburb.provenanceBadge}
                     </span>
                   </div>
                   <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                     <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-4">
                       <span className="text-xs font-medium text-surface-600 block">Median Value</span>
                       <span className="text-lg font-bold text-surface-900 mt-1 block">
                         {formatZar(matchedSuburb.medianValueZar)}
                       </span>
                     </div>
                     <div className="rounded-lg border border-surface-200 bg-surface-100/60 p-4">
                       <span className="text-xs font-medium text-surface-600 block">ZAR per m²</span>
                       <span className="text-lg font-bold text-surface-900 mt-1 block">
                         {matchedSuburb.zarPerSqm != null ? `${formatZar(matchedSuburb.zarPerSqm)}/m²` : 'Not available'}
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
                   <h3 className="text-lg font-semibold text-surface-900">Market Signals</h3>
                   <p className="text-surface-500 max-w-md">
                     <strong>No market source connected yet.</strong> Metrics for listing activity, transfer trends, and val summaries will be configured once verified integrations exist.
                   </p>
                 </div>
               )}
          </TabsContent>

          <TabsContent value="env" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
                <EnvironmentalSummaryCard featureId={areaId} />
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
                    onClick={() => setLinkDialogOpen(true)}
                    disabled={!areaId}
                  >
                    <FolderPlus className="w-4 h-4 mr-2" aria-hidden="true" />
                    Link to Project
                  </Button>
                </div>

                {isLoadingBookmarks || isLoadingProjects ? (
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

      <AddBookmarkDialog 
        isOpen={bookmarkDialogOpen} 
        onClose={() => setBookmarkDialogOpen(false)} 
        currentFeatureId={areaId}
      />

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
    </Tabs>
  );
};
