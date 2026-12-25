/**
 * ============================================================
 * FILE: src/pages/app/AreaDetailPage.tsx
 * PURPOSE:
 *   Detailed multi-tab analysis view for a planning area/precinct in Cape
 *   Town. Aggregates overview, planning & policy, market signals,
 *   environmental, infrastructure, project, and provenance information for
 *   one area identifier from the URL.
 *
 * RESPONSIBILITIES:
 *   - Render area-specific tabbed analysis content
 *   - Support adding/removing the area to the compare tray
 *   - Open bookmark dialog for the area
 *   - Show data status banner and provenance card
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
 *   - 2026-12-24: Hydrated live suburb roll statistics from GET /api/suburbs and
 *     wired the header "Link to Project" button to LinkToProjectDialog.
 *   - 2026-12-21: Added useAppTitleOverride to refine document.title with the
 *     formatted area name derived from the areaId route parameter.
 *   - Area identifier is used directly as display title (hyphens to spaces)
 *   - TRACK R10: explicit DEMO shell banner with justification; compare/bookmark/map CTAs remain live (copy-only)
 *
 * AI AGENT NOTES:
 *   - Data shown is largely placeholder/static until live area sources are connected
 * ============================================================
 */
import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router';
import { Map as MapIcon, ChevronRight, Activity, BookOpen, Layers, Info, FolderPlus, Bookmark, ArrowUpRight, FolderKanban, MapPin } from 'lucide-react';
import { Button, ProvenanceCard, Skeleton, InlineAlert } from '@/components/ui';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { AddBookmarkDialog } from '@/components/map/AddBookmarkDialog';
import { LinkToProjectDialog } from '@/components/workspace/LinkToProjectDialog';
import { useCompareState } from '@/contexts/CompareContext';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import { useAppTitleOverride } from '@/hooks/useAppRouteTitle';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useBookmarks, type Bookmark as WorkspaceBookmark } from '@/hooks/useBookmarks';
import { useProjects, type SavedProject } from '@/hooks/useProjects';
import type { SuburbListItem } from '@/types/suburb';
import {
  normalizeAreaSlug,
  matchSuburbForAreaId,
  toAreaSlug,
  buildAreaDetailPath,
  buildAreaMapPath,
} from '@/utils/areaSlug';

export {
  normalizeAreaSlug,
  matchSuburbForAreaId,
  toAreaSlug,
  buildAreaDetailPath,
  buildAreaMapPath,
};

export interface LinkedAreaProjectEntry {
  bookmark: WorkspaceBookmark;
  projectId: string;
  project: SavedProject | null;
}

export function getLinkedAreaProjects(
  areaId: string | undefined,
  bookmarks: WorkspaceBookmark[],
  projects: SavedProject[],
): LinkedAreaProjectEntry[] {
  if (!areaId || !Array.isArray(bookmarks) || bookmarks.length === 0) return [];
  const normalizedAreaId = normalizeAreaSlug(areaId).toLowerCase();
  const projectById = new Map(projects.map((p) => [p.id, p]));

  return bookmarks
    .filter((b) => {
      if (b.type !== 'area' || !b.projectId) return false;
      const refId = typeof b.featureRef?.id === 'string' ? b.featureRef.id : '';
      if (!refId) return false;
      return (
        refId === areaId ||
        normalizeAreaSlug(refId).toLowerCase() === normalizedAreaId
      );
    })
    .map((bookmark) => ({
      bookmark,
      projectId: bookmark.projectId as string,
      project: projectById.get(bookmark.projectId as string) ?? null,
    }));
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
  const [isLoadingSuburb, setIsLoadingSuburb] = useState(Boolean(areaId));
  const [activeTab, setActiveTab] = useState('overview');
  const [bookmarkDialogOpen, setBookmarkDialogOpen] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const { addToCompare, isComparing, removeFromCompare } = useCompareState();
  const {
    bookmarks,
    isLoading: isLoadingBookmarks,
    error: bookmarksError,
  } = useBookmarks();
  const {
    projects,
    isLoading: isLoadingProjects,
    error: projectsError,
    fetchProjects,
  } = useProjects();

  const linkedAreaProjects = useMemo(
    () => getLinkedAreaProjects(areaId, bookmarks, projects),
    [areaId, bookmarks, projects],
  );

  const displayAreaName = matchedSuburb?.suburb || formattedArea || areaId || 'Area';
  const areaMapPath = buildAreaMapPath(matchedSuburb?.suburb || displayAreaName);

  useRouteMeta({
    title: displayAreaName ? `${displayAreaName} — Area Analysis — CapeWise GIS` : 'Area Analysis — CapeWise GIS',
  });
  useAppTitleOverride(displayAreaName);

  useEffect(() => {
    let cancelled = false;
    if (!areaId || !normalizedArea) {
      setMatchedSuburb(null);
      setSuburbSource(null);
      setIsLoadingSuburb(false);
      return;
    }

    const fetchSuburb = async () => {
      setIsLoadingSuburb(true);
      setMatchedSuburb(null);
      setSuburbSource(null);
      try {
        const params = new URLSearchParams({
          search: normalizedArea,
          pageSize: '20',
        });
        const response = await fetch(`/api/suburbs?${params.toString()}`);
        if (!response.ok) {
          if (!cancelled) setMatchedSuburb(null);
          return;
        }
        const data = await response.json();
        if (cancelled) return;
        const match = matchSuburbForAreaId(areaId, Array.isArray(data?.suburbs) ? data.suburbs : []);
        setMatchedSuburb(match);
        setSuburbSource(typeof data?.source === 'string' ? data.source : null);
      } catch {
        if (!cancelled) {
          setMatchedSuburb(null);
          setSuburbSource(null);
        }
      } finally {
        if (!cancelled) setIsLoadingSuburb(false);
      }
    };

    void fetchSuburb();
    return () => {
      cancelled = true;
    };
  }, [areaId, normalizedArea]);

  const handleCompareClick = () => {
    if (!areaId) return;
    if (isComparing(areaId)) {
      removeFromCompare(areaId);
    } else {
      addToCompare({
        id: areaId,
        type: 'area',
        title: areaId.replace('-', ' '),
        projectId: null,
      });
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
                <Link to="/app/areas" className="hover:text-surface-900 transition-colors">Areas</Link>
                <ChevronRight className="w-4 h-4 mx-1" />
                <span>Area Analysis</span>
              </div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2 capitalize">
                <MapIcon className="w-6 h-6 text-primary-600" />
                {displayAreaName}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="outline" size="sm" className="min-h-[44px]">
                <Link to={areaMapPath}>
                  <MapPin className="w-4 h-4 mr-2" aria-hidden="true" />
                  View on Map
                </Link>
              </Button>
              <Button 
                variant={isComparing(areaId!) ? "secondary" : "outline"} 
                size="sm" 
                className="min-h-[44px]"
                onClick={handleCompareClick}
                disabled={!areaId}
              >
                <Layers className="w-4 h-4 mr-2" />
                {isComparing(areaId!) ? 'Remove from Compare' : 'Compare'}
              </Button>
              <Button variant="outline" size="sm" className="min-h-[44px]" onClick={() => setBookmarkDialogOpen(true)} disabled={!areaId}>
                <Bookmark className="w-4 h-4 mr-2" />
                Bookmark Area
              </Button>
              <Button variant="outline" size="sm" className="min-h-[44px]" onClick={() => setLinkDialogOpen(true)} disabled={!areaId}>
                <FolderPlus className="w-4 h-4 mr-2" />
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
                className="px-0 py-3"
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
          ) : (
            <>
              {areaId && areaId !== 'cbd-precinct' && (
                <DataStatusBanner
                  variant="error"
                  title="Area not found"
                  status={`No verified precinct or suburb data exists for "${areaId}". The area detail shell is a demo placeholder until verified area sources are connected.`}
                />
              )}

              {/* TRACK R10 copy-only: area shell is DEMO placeholder; compare/bookmark/map actions stay live. */}
              <DataStatusBanner
                variant="warning"
                title="DEMO — area detail shell"
                status="Placeholder analysis: overview, planning, market, infrastructure, and projects tabs show static shells until verified area datasets land. Compare, bookmark, and map actions on this page are live."
              />
            </>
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
                 <div>
                   <span className="text-sm font-medium text-surface-500">Population & Density</span>
                   <span className="mt-1 text-sm text-surface-900 block">Not available from source</span>
                 </div>
               </div>
          </TabsContent>

          <TabsContent value="planning" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm flex flex-col items-center py-12 text-center">
              <BookOpen className="w-12 h-12 text-surface-300 mb-4" />
              <h3 className="text-lg font-semibold text-surface-900">Planning & Policy</h3>
              <p className="text-surface-500 max-w-md">
                Zoning patterns, policy overlays, and development frameworks will appear here once verified sources interact with this area.
              </p>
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

          <TabsContent value="infrastructure" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
                <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
                  <Layers className="w-5 h-5 text-surface-400" />
                  Infrastructure & Services
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                   <div>
                     <span className="text-sm font-medium text-surface-500">Transport Links</span>
                     <span className="mt-1 text-sm text-surface-900 block">Not available from source</span>
                   </div>
                   <div>
                     <span className="text-sm font-medium text-surface-500">Schools & Clinics</span>
                     <span className="mt-1 text-sm text-surface-900 block">Not available from source</span>
                   </div>
                   <div>
                     <span className="text-sm font-medium text-surface-500">Utilities</span>
                     <span className="mt-1 text-sm text-surface-900 block">Not available from source</span>
                   </div>
                   <div>
                     <span className="text-sm font-medium text-surface-500">Public Facilities</span>
                     <span className="mt-1 text-sm text-surface-900 block">Not available from source</span>
                   </div>
                 </div>
          </TabsContent>

          <TabsContent value="projects" className="mt-0 bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
                      <FolderKanban className="w-5 h-5 text-primary-600" aria-hidden="true" />
                      Projects &amp; Activity
                    </h2>
                    <p className="text-xs text-surface-600 mt-0.5">
                      Workspace projects linked to {displayAreaName}.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[44px]"
                    onClick={() => setLinkDialogOpen(true)}
                    disabled={!areaId}
                  >
                    <FolderPlus className="w-4 h-4 mr-2" aria-hidden="true" />
                    Link to Project
                  </Button>
                </div>

                {(bookmarksError || projectsError) && (
                  <InlineAlert variant="error" className="rounded-lg">
                    {bookmarksError || projectsError}
                  </InlineAlert>
                )}

                {isLoadingBookmarks || isLoadingProjects ? (
                  <div className="space-y-3" aria-busy="true" aria-label="Loading linked projects">
                    <Skeleton className="h-20 w-full rounded-lg" />
                    <Skeleton className="h-20 w-full rounded-lg" />
                  </div>
                ) : linkedAreaProjects.length === 0 ? (
                  <div className="flex flex-col items-center py-10 text-center border border-dashed border-surface-200 rounded-lg px-4">
                    <FolderPlus className="w-10 h-10 text-surface-300 mb-3" aria-hidden="true" />
                    <h3 className="text-base font-semibold text-surface-900">No linked projects yet</h3>
                    <p className="text-surface-600 text-sm max-w-md mt-1">
                      Link {displayAreaName} to an existing due-diligence project or create a new project to track area notes and evidence.
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      className="mt-4 min-h-[44px]"
                      onClick={() => setLinkDialogOpen(true)}
                      disabled={!areaId}
                    >
                      <FolderPlus className="w-4 h-4 mr-2" aria-hidden="true" />
                      Link to Project
                    </Button>
                  </div>
                ) : (
                  <ul className="space-y-3" aria-label="Linked workspace projects">
                    {linkedAreaProjects.map(({ bookmark, projectId, project }) => (
                      <li
                        key={bookmark.id}
                        className="rounded-lg border border-surface-200 bg-surface-50 p-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3"
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={`/app/projects/${projectId}`}
                              className="text-sm font-semibold text-primary-700 hover:text-primary-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-sm"
                            >
                              {project?.title || bookmark.label || 'Linked Project'}
                            </Link>
                            {project?.status && (
                              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-surface-100 text-surface-700 border border-surface-200">
                                {project.status}
                              </span>
                            )}
                          </div>
                          {project?.description && (
                            <p className="text-xs text-surface-600">{project.description}</p>
                          )}
                          {bookmark.notes && (
                            <p className="text-xs text-surface-700 bg-surface-100/80 border border-surface-200 rounded-md px-3 py-2">
                              <span className="font-semibold text-surface-600">Note: </span>
                              {bookmark.notes}
                            </p>
                          )}
                        </div>
                        <Button asChild size="sm" variant="outline" className="min-h-[44px] shrink-0">
                          <Link to={`/app/projects/${projectId}`}>
                            Open Project
                            <ArrowUpRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
                          </Link>
                        </Button>
                      </li>
                    ))}
                  </ul>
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
        }}
      />
    </Tabs>
  );
};
