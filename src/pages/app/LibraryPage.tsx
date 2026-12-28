/**
 * ============================================================
 * FILE: src/pages/app/LibraryPage.tsx
 * PURPOSE:
 *   Unified Library view over the five thin Studio collections
 *   (drawings, notes/annotations, bookmarks, saved maps, watchlists).
 *   Provides tabbed filtered browsing with live counts while keeping
 *   the five existing routes mounted as deep-links (hide-not-delete).
 *
 * RESPONSIBILITIES:
 *   - Reuse the five Studio hooks for live tenant-scoped counts
 *   - Render tabbed previews with search filtering per collection
 *   - Cross-link to each deep route (/app/drawings etc.) and map
 *   - Preserve add-only contract: never delete files or routes
 *
 * ARCHITECTURE ROLE:
 *   Route-level page at /app/library in the /app section; thin UI
 *   composition over data hooks, sibling to the five Studio pages.
 *
 * KEY ELEMENTS:
 *   - LibraryPage component (named export)
 *   - LIB_TABS tab config (drawings/notes/bookmarks/saved-maps/watchlists)
 *   - Tab previews with deep-link footers
 *
 * DEPENDENCIES:
 *   - @/hooks/useDrawings, useAnnotations, useBookmarks, useSavedMaps, useWatchlists
 *   - @/components/ui Button
 *   - lucide-react icons; react-router Link, useNavigate, useSearchParams
 *
 * DATA FLOW:
 *   Input:
 *     Firestore collections via the five hooks; ?tab= query param; search text
 *   Output:
 *     Tabbed preview UI; navigation to deep routes and map workspace
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced static preview div cards across all five tabs with
 *     interactive Link cards wired to each collection's map/parcel navigation
 *     contract, added a six-item preview overflow notice linking to the full
 *     collection route, and added optional hook overrides for isolated unit tests.
 *   - 2026-12-27: Replaced five non-underlined empty-state Manage links with
 *     shared InlineLink primitive (resting underline + focus-visible ring).
 *   - New file for TRACK R4; five thin routes untouched and kept as deep-links
 *   - Preview lists capped at six items per tab; full lists live on deep routes
 *   - All interactive controls meet 44px touch target + focus-visible ring
 *
 * AI AGENT NOTES:
 *   - Keep hook usage read-only here; CRUD stays on deep routes to avoid duplication
 *   - Use surface-* and primary-* tokens only, shades 50-950; no raw hex, no indigo
 *   - ?tab= param allows future deep-links to render filtered library views
 * ============================================================
 */
import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  Library,
  Pencil,
  MessageSquare,
  Bookmark,
  MapPin,
  Bell,
  Search,
  ArrowRight,
  Map as MapIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InlineLink } from '@/components/ui/InlineLink';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { CollectionStateView } from '@/components/ui/CollectionStateView';
import { Skeleton } from '@/components/ui/Skeleton';
import { useDrawings } from '@/hooks/useDrawings';
import { useAnnotations } from '@/hooks/useAnnotations';
import { useBookmarks } from '@/hooks/useBookmarks';
import { useSavedMaps } from '@/hooks/useSavedMaps';
import { useWatchlists } from '@/hooks/useWatchlists';
import { resolveBookmarkNavigation } from '@/lib/projectVerification';
import { buildWatchlistMapUrl } from '@/pages/app/WatchlistsPage';
import { cn } from '@/lib/utils';
import { useRouteMeta } from '@/hooks/useRouteMeta';

type LibraryTabId = 'drawings' | 'notes' | 'bookmarks' | 'saved-maps' | 'watchlists';

const PREVIEW_LIMIT = 6;

const PREVIEW_CARD_CLASS =
  'block min-h-[44px] rounded-xl border border-surface-200 bg-surface-50 p-4 shadow-sm transition-colors hover:border-surface-300 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

export interface LibraryPageProps {
  drawingsHook?: typeof useDrawings;
  annotationsHook?: typeof useAnnotations;
  bookmarksHook?: typeof useBookmarks;
  savedMapsHook?: typeof useSavedMaps;
  watchlistsHook?: typeof useWatchlists;
}

const PreviewOverflowNotice: React.FC<{
  totalCount: number;
  collectionLabel: string;
  route: string;
}> = ({ totalCount, collectionLabel, route }) => {
  if (totalCount <= PREVIEW_LIMIT) return null;
  return (
    <p className="mt-3 text-xs text-surface-600">
      Showing {PREVIEW_LIMIT} of {totalCount} matching {collectionLabel.toLowerCase()}.{' '}
      <InlineLink to={route} className="font-semibold">
        View all in {collectionLabel}
      </InlineLink>
    </p>
  );
};

const LIB_TABS: Array<{ id: LibraryTabId; label: string; route: string; hint: string }> = [
  { id: 'drawings', label: 'Drawings', route: '/app/drawings', hint: 'Custom shapes and boundaries' },
  { id: 'notes', label: 'Notes', route: '/app/annotations', hint: 'Planning notes and observations' },
  { id: 'bookmarks', label: 'Bookmarks', route: '/app/bookmarks', hint: 'Saved views and properties' },
  { id: 'saved-maps', label: 'Saved Maps', route: '/app/saved-maps', hint: 'Layer configurations' },
  { id: 'watchlists', label: 'Watchlists', route: '/app/watchlists', hint: 'Alerts and criteria' },
];

const TAB_ICONS: Record<LibraryTabId, React.ReactNode> = {
  drawings: <Pencil className="h-4 w-4" aria-hidden />,
  notes: <MessageSquare className="h-4 w-4" aria-hidden />,
  bookmarks: <Bookmark className="h-4 w-4" aria-hidden />,
  'saved-maps': <MapPin className="h-4 w-4" aria-hidden />,
  watchlists: <Bell className="h-4 w-4" aria-hidden />,
};

export const LibraryPage: React.FC<LibraryPageProps> = ({
  drawingsHook,
  annotationsHook,
  bookmarksHook,
  savedMapsHook,
  watchlistsHook,
} = {}) => {
  useRouteMeta({ title: 'Library — CapeWise GIS' });
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as LibraryTabId) || 'drawings';
  const [activeTab, setActiveTab] = useState<LibraryTabId>(
    LIB_TABS.some((t) => t.id === initialTab) ? initialTab : 'drawings',
  );
  const [searchQuery, setSearchQuery] = useState('');

  const resolvedUseDrawings = drawingsHook ?? useDrawings;
  const resolvedUseAnnotations = annotationsHook ?? useAnnotations;
  const resolvedUseBookmarks = bookmarksHook ?? useBookmarks;
  const resolvedUseSavedMaps = savedMapsHook ?? useSavedMaps;
  const resolvedUseWatchlists = watchlistsHook ?? useWatchlists;

  const { drawings, isLoading: drawingsLoading, error: drawingsError, fetchDrawings } = resolvedUseDrawings();
  const { annotations, isLoading: notesLoading, error: notesError, fetchAnnotations } = resolvedUseAnnotations();
  const { bookmarks, isLoading: bookmarksLoading, error: bookmarksError, fetchBookmarks } = resolvedUseBookmarks();
  const { savedMaps, isLoading: mapsLoading, error: mapsError, fetchSavedMaps } = resolvedUseSavedMaps();
  const { watchlists, matchLogs, isLoading: watchLoading, error: watchError, retry: retryWatchlists } = resolvedUseWatchlists();

  const counts: Record<LibraryTabId, number> = useMemo(
    () => ({
      drawings: drawings.length,
      notes: annotations.length,
      bookmarks: bookmarks.length,
      'saved-maps': savedMaps.length,
      watchlists: watchlists.length,
    }),
    [drawings.length, annotations.length, bookmarks.length, savedMaps.length, watchlists.length],
  );

  const tabLoadingMap: Record<LibraryTabId, boolean> = {
    drawings: drawingsLoading,
    notes: notesLoading,
    bookmarks: bookmarksLoading,
    'saved-maps': mapsLoading,
    watchlists: watchLoading,
  };

  const tabErrorMap: Record<LibraryTabId, string | null> = {
    drawings: drawingsError,
    notes: notesError,
    bookmarks: bookmarksError,
    'saved-maps': mapsError,
    watchlists: watchError,
  };

  const totalSaved = Object.values(counts).reduce((s, n) => s + n, 0);
  const activeTabLoading = tabLoadingMap[activeTab];
  const q = searchQuery.trim().toLowerCase();

  const selectTab = (id: LibraryTabId) => {
    setActiveTab(id);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', id);
      return next;
    });
  };

  const filteredDrawings = drawings.filter(
    (d) => !q || d.title.toLowerCase().includes(q) || d.geometryType.toLowerCase().includes(q),
  );
  const filteredNotes = annotations.filter(
    (a) => !q || a.title.toLowerCase().includes(q) || a.body.toLowerCase().includes(q),
  );
  const filteredBookmarks = bookmarks.filter(
    (b) => !q || b.label.toLowerCase().includes(q) || (b.notes || '').toLowerCase().includes(q),
  );
  const filteredMaps = savedMaps.filter(
    (m) => !q || m.title.toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q),
  );
  const filteredWatchlists = watchlists.filter((w) => !q || w.name.toLowerCase().includes(q));
  const unreadAlerts = matchLogs.filter((l) => !l.read).length;

  const activeConfig = LIB_TABS.find((t) => t.id === activeTab) ?? LIB_TABS[0];

  return (
    <div className="flex-1 overflow-y-auto bg-surface-50 p-6 font-sans">
      <div className="mx-auto max-w-7xl space-y-6 pb-12">
        <div className="flex flex-col gap-4 border-b border-surface-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="bg-primary-50 text-primary-700 text-xs font-mono font-semibold uppercase tracking-wider py-1 px-2.5 rounded-sm">
                Studio Collection
              </span>
              <span className="text-surface-500 text-xs font-mono">
                {activeTabLoading ? 'Syncing tab…' : `${totalSaved} saved items`}
              </span>
            </div>
            <h1 className="mt-1 flex items-center gap-2 text-3xl font-extrabold tracking-tight text-surface-900 font-display">
              <Library className="h-7 w-7 text-primary-600" aria-hidden />
              Library — All Saved
            </h1>
            <p className="mt-0.5 text-sm text-surface-500">
              Unified view across drawings, notes, bookmarks, saved maps, and watchlists. Full management stays on each deep-linked page.
            </p>
          </div>
          <Button
            onClick={() => navigate('/app/map')}
            className="min-h-[44px] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <MapIcon className="h-4 w-4" aria-hidden /> Open Map Workspace
          </Button>
        </div>

        <div className="relative max-w-xl">
          <label htmlFor="library-search-input" className="sr-only">Search across library</label>
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-400" aria-hidden />
          <input
            id="library-search-input"
            name="librarySearch"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search titles, notes, places…"
            aria-label="Search across library"
            className="w-full min-h-[44px] rounded-xl border border-border-control bg-surface-50 py-2.5 pl-10 pr-4 text-sm text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
          />
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(value) => selectTab(value as LibraryTabId)}
          className="space-y-4"
        >
          <TabsList
            variant="segmented"
            aria-label="Library collections"
            className="gap-1.5 border-b border-surface-200 bg-transparent border-0 border-b rounded-none p-0 pb-2"
          >
            {LIB_TABS.map((tab) => (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                variant="segmented"
                id={`library-tab-${tab.id}`}
                className="flex-none gap-2 rounded-lg px-4 py-2 text-sm font-semibold bg-surface-50 text-surface-600 border border-surface-200 hover:text-surface-900 hover:border-surface-300 data-[state=active]:bg-primary-600 data-[state=active]:text-surface-50 data-[state=active]:border-primary-600 data-[state=active]:shadow-sm"
              >
                {TAB_ICONS[tab.id]}
                {tab.label}
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 font-mono text-[11px] font-bold',
                    activeTab === tab.id
                      ? 'bg-surface-50/20 text-surface-50'
                      : tabErrorMap[tab.id]
                        ? 'bg-state-error/15 text-state-error'
                        : 'bg-surface-100 text-surface-600',
                  )}
                >
                  {tabErrorMap[tab.id] ? '!' : tabLoadingMap[tab.id] ? '…' : counts[tab.id]}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent
            value={activeTab}
            className="mt-0 space-y-4"
          >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-surface-500">{activeConfig.hint}</p>
            <Link
              to={activeConfig.route}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-surface-200 bg-surface-50 px-4 py-2 text-xs font-bold uppercase tracking-wider text-surface-700 hover:text-surface-900 hover:border-surface-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Open full list <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>

          {activeTab === 'drawings' && (
            <CollectionStateView
              isLoading={drawingsLoading}
              error={drawingsError}
              isEmpty={filteredDrawings.length === 0}
              onRetry={fetchDrawings}
              errorTitle="Failed to load drawings"
              loadingFallback={
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading drawings">
                  {[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
                </div>
              }
              emptyFallback={
                <p className="rounded-xl border border-dashed border-surface-300 bg-surface-50 p-8 text-center text-sm text-surface-500 dark:text-surface-700">
                  No drawings match. <InlineLink to="/app/drawings" className="font-semibold">Manage drawings</InlineLink>
                </p>
              }
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredDrawings.slice(0, PREVIEW_LIMIT).map((d) => (
                  <Link
                    key={d.id}
                    to="/app/map"
                    state={{ focusDrawing: d }}
                    className={PREVIEW_CARD_CLASS}
                  >
                    <p className="truncate text-sm font-semibold text-surface-900">{d.title}</p>
                    <p className="mt-1 font-mono text-[11px] uppercase tracking-wider text-surface-500">{d.geometryType}</p>
                  </Link>
                ))}
              </div>
              <PreviewOverflowNotice
                totalCount={filteredDrawings.length}
                collectionLabel={activeConfig.label}
                route={activeConfig.route}
              />
            </CollectionStateView>
          )}

          {activeTab === 'notes' && (
            <CollectionStateView
              isLoading={notesLoading}
              error={notesError}
              isEmpty={filteredNotes.length === 0}
              onRetry={fetchAnnotations}
              errorTitle="Failed to load notes"
              loadingFallback={
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading notes">
                  {[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
                </div>
              }
              emptyFallback={
                <p className="rounded-xl border border-dashed border-surface-300 bg-surface-50 p-8 text-center text-sm text-surface-500 dark:text-surface-700">
                  No notes match. <InlineLink to="/app/annotations" className="font-semibold">Manage notes</InlineLink>
                </p>
              }
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredNotes.slice(0, PREVIEW_LIMIT).map((a) => (
                  <Link
                    key={a.id}
                    to="/app/map"
                    state={{ focusAnnotation: a }}
                    className={PREVIEW_CARD_CLASS}
                  >
                    <p className="truncate text-sm font-semibold text-surface-900">{a.title}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-surface-500">{a.body}</p>
                  </Link>
                ))}
              </div>
              <PreviewOverflowNotice
                totalCount={filteredNotes.length}
                collectionLabel={activeConfig.label}
                route={activeConfig.route}
              />
            </CollectionStateView>
          )}

          {activeTab === 'bookmarks' && (
            <CollectionStateView
              isLoading={bookmarksLoading}
              error={bookmarksError}
              isEmpty={filteredBookmarks.length === 0}
              onRetry={fetchBookmarks}
              errorTitle="Failed to load bookmarks"
              loadingFallback={
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading bookmarks">
                  {[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
                </div>
              }
              emptyFallback={
                <p className="rounded-xl border border-dashed border-surface-300 bg-surface-50 p-8 text-center text-sm text-surface-500 dark:text-surface-700">
                  No bookmarks match. <InlineLink to="/app/bookmarks" className="font-semibold">Manage bookmarks</InlineLink>
                </p>
              }
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredBookmarks.slice(0, PREVIEW_LIMIT).map((b) => {
                  const target = resolveBookmarkNavigation(b);
                  return (
                    <Link
                      key={b.id}
                      to={target.to}
                      state={target.state}
                      className={PREVIEW_CARD_CLASS}
                    >
                      <p className="truncate text-sm font-semibold text-surface-900">{b.label}</p>
                      <p className="mt-1 line-clamp-2 text-xs text-surface-500">{b.notes || 'No notes.'}</p>
                    </Link>
                  );
                })}
              </div>
              <PreviewOverflowNotice
                totalCount={filteredBookmarks.length}
                collectionLabel={activeConfig.label}
                route={activeConfig.route}
              />
            </CollectionStateView>
          )}

          {activeTab === 'saved-maps' && (
            <CollectionStateView
              isLoading={mapsLoading}
              error={mapsError}
              isEmpty={filteredMaps.length === 0}
              onRetry={fetchSavedMaps}
              errorTitle="Failed to load saved maps"
              loadingFallback={
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading saved maps">
                  {[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
                </div>
              }
              emptyFallback={
                <p className="rounded-xl border border-dashed border-surface-300 bg-surface-50 p-8 text-center text-sm text-surface-500 dark:text-surface-700">
                  No saved maps match. <InlineLink to="/app/saved-maps" className="font-semibold">Manage saved maps</InlineLink>
                </p>
              }
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredMaps.slice(0, PREVIEW_LIMIT).map((m) => (
                  <Link
                    key={m.id}
                    to="/app/map"
                    state={{ savedMapId: m.id }}
                    className={PREVIEW_CARD_CLASS}
                  >
                    <p className="truncate text-sm font-semibold text-surface-900">{m.title}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-surface-500">{m.description || 'No description.'}</p>
                  </Link>
                ))}
              </div>
              <PreviewOverflowNotice
                totalCount={filteredMaps.length}
                collectionLabel={activeConfig.label}
                route={activeConfig.route}
              />
            </CollectionStateView>
          )}

          {activeTab === 'watchlists' && (
            <CollectionStateView
              isLoading={watchLoading}
              error={watchError}
              isEmpty={filteredWatchlists.length === 0}
              onRetry={retryWatchlists}
              errorTitle="Failed to load watchlists"
              loadingFallback={
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label="Loading watchlists">
                  {[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
                </div>
              }
              emptyFallback={
                <p className="rounded-xl border border-dashed border-surface-300 bg-surface-50 p-8 text-center text-sm text-surface-500 dark:text-surface-700">
                  No watchlists match. <InlineLink to="/app/watchlists" className="font-semibold">Manage watchlists</InlineLink>
                </p>
              }
            >
              <div className="space-y-3">
                {unreadAlerts > 0 && (
                  <p className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs font-semibold text-state-warning">
                    {unreadAlerts} unread match alert{unreadAlerts === 1 ? '' : 's'} — see <Link to="/app/watchlists" className="underline">Watchlists</Link>.
                  </p>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredWatchlists.slice(0, PREVIEW_LIMIT).map((w) => (
                    <Link
                      key={w.id}
                      to={buildWatchlistMapUrl(w.filters)}
                      className={PREVIEW_CARD_CLASS}
                    >
                      <p className="truncate text-sm font-semibold text-surface-900">{w.name}</p>
                      <p className="mt-1 text-xs text-surface-500">
                        {[w.filters.allotmentArea, w.filters.zoning].filter(Boolean).join(' · ') || 'No filters'}
                      </p>
                    </Link>
                  ))}
                </div>
                <PreviewOverflowNotice
                  totalCount={filteredWatchlists.length}
                  collectionLabel={activeConfig.label}
                  route={activeConfig.route}
                />
              </div>
            </CollectionStateView>
          )}
          </TabsContent>
        </Tabs>

        <div className="flex flex-wrap gap-2 border-t border-surface-200 pt-4">
          {LIB_TABS.map((tab) => (
            <Link
              key={tab.id}
              to={tab.route}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-surface-50 border border-surface-200 px-3 py-2 text-xs font-semibold text-surface-600 hover:text-surface-900 hover:border-surface-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {TAB_ICONS[tab.id]} {tab.label} deep-link
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
};
