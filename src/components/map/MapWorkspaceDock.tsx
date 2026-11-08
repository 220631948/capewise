/**
 * ============================================================
 * FILE: src/components/map/MapWorkspaceDock.tsx
 * PURPOSE:
 *   Tabbed right dock for the /app/map workspace. The single right-hand
 *   chrome surface on desktop (>=1024px) and a full-height bottom sheet
 *   below 1024px. Holds the 56px object rail (Parcel, Layers, Analysis,
 *   AI, Suitability) plus object/section content. Reads layout intent only
 *   from the intent-only map workspace store and never owns geometry,
 *   API payloads, or the map instance itself (the map ref is passed in by
 *   MapPage purely to derive viewport context for the AI panels).
 * RESPONSIBILITIES:
 *   - Render the object rail and switch `dockObject` via store actions
 *   - Clamp dock width to 320–480px via store (`DOCK_MIN/MAX_WIDTH`)
 *   - Desktop: fixed right panel, width = dockWidth (map reserves width)
 *   - Mobile (<1024px): full-height bottom sheet via Sheet
 *   - Parcel object swaps the rail for parcel section tabs (Overview,
 *     Planning, Valuation, Environment, Deals) with short labels
 *   - Wires existing AI/studio components into their dock objects so no
 *     functionality is lost when the floating MapRightRail overlay is retired
 * ARCHITECTURE ROLE:
 *   Replaces the floating MapRightRail overlay and the fixed
 *   SpatialSuitabilityStudioDrawer overlay; removes dependence on
 *   capewise:hud:exclusive-expand. Owned by W4 (map surface).
 * KEY ELEMENTS:
 *   - MapWorkspaceDock (default export)
 *   - OBJECTS: the 5 dock object rail entries
 * DEPENDENCIES:
 *   - react, zustand store, lucide-react, @/components/ui (Tabs, Sheet,
 *     Separator), tailwind tokens (primary-*, surface-*, state-*, focus-ring)
 * DATA FLOW:
 *   Input:  store (dockOpen, dockObject, dockWidth), mapRef prop
 *   Output: store actions (openDock, setDockWidth, setParcelSection, closeDock)
 * CHANGE NOTES:
 *   - 2026-11-08: Created per Phase 0 contract (§9a dock architecture).
 *   - Uses z-[var(--z-dock)] instead of raw z-40/z-50 (see
 *     scripts/qa/check-map-z-index.mjs).
 * AI AGENT NOTES:
 *   - Never import maplibre-gl, React DOM internals, or fetch here.
 *   - The mapRef is read-only (viewport context only); the dock never calls
 *     map.resize() or mutates camera state — that stays in MapPage/W4.
 * ============================================================
 */
import React, { lazy, Suspense, useCallback, useEffect, useState, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import {
  useMapWorkspaceStore,
  type DockObject,
  type ParcelSection,
} from '@/store/map';
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { Sheet, SheetContent } from '@/components/ui';
import { Separator } from '@/components/ui';
import { MapPin, Layers, BarChart3, Bot, Scan, ChevronRight } from 'lucide-react';

const BREAKPOINT = 1024;
const RAIL_WIDTH = 56;

type DockObjectMeta = Record<DockObject, { label: string; Icon: React.ElementType }>;

const OBJECTS: DockObjectMeta = {
  parcel: { label: 'Parcel', Icon: MapPin },
  layers: { label: 'Layers', Icon: Layers },
  analysis: { label: 'Analysis', Icon: BarChart3 },
  ai: { label: 'AI', Icon: Bot },
  suitability: { label: 'Suitability', Icon: Scan },
};

const PARCEL_SECTIONS: Array<{ value: ParcelSection; label: string }> = [
  { value: 'overview', label: 'Overview' },
  { value: 'planning', label: 'Planning' },
  { value: 'valuation', label: 'Valuation' },
  { value: 'environment', label: 'Environment' },
  { value: 'deals', label: 'Deals' },
];

const UnifiedIntelligenceRail = lazy(() =>
  import('@/components/agent/UnifiedIntelligenceRail').then((m) => ({ default: m.UnifiedIntelligenceRail }))
);
const MarketChatPanel = lazy(() =>
  import('@/components/ai/MarketChatPanel').then((m) => ({ default: m.MarketChatPanel }))
);
const SpatialSuitabilityStudioDrawer = lazy(() =>
  import('@/components/map/SpatialSuitabilityStudioDrawer').then((m) => ({ default: m.SpatialSuitabilityStudioDrawer }))
);

type MapWorkspaceDockProps = {
  /** MapLibre map instance ref, used read-only for viewport context in AI panels. */
  mapRef?: RefObject<any> | null;
};

export const MapWorkspaceDock: React.FC<MapWorkspaceDockProps> = ({ mapRef }) => {
  const dockOpen = useMapWorkspaceStore((s) => s.dockOpen);
  const dockObject = useMapWorkspaceStore((s) => s.dockObject);
  const dockWidth = useMapWorkspaceStore((s) => s.dockWidth);
  const setDockWidth = useMapWorkspaceStore((s) => s.setDockWidth);
  const openDock = useMapWorkspaceStore((s) => s.openDock);
  const closeDock = useMapWorkspaceStore((s) => s.closeDock);
  const setParcelSection = useMapWorkspaceStore((s) => s.setParcelSection);
  const parcelSection = useMapWorkspaceStore((s) => s.parcelSection);

  const [isDesktop, setIsDesktop] = useState(
    typeof window !== 'undefined' ? window.innerWidth >= BREAKPOINT : true,
  );

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= BREAKPOINT);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Clamp persisted width to the contract band on mount.
  useEffect(() => {
    setDockWidth(dockWidth);
  }, [setDockWidth, dockWidth]);

  const openObject = useCallback(
    (next: DockObject) => {
      openDock(next);
    },
    [openDock],
  );

  if (!dockOpen) {
    if (isDesktop) {
      return (
        <button
          type="button"
          data-overlay-id="map-workspace-dock-handle"
          aria-label="Open workspace dock"
          onClick={() => openDock('parcel')}
          className={cn(
            'fixed right-0 top-1/2 -translate-y-1/2 z-[var(--z-rail)]',
            'w-12 h-24 rounded-t-lg rounded-bl-lg border-l border-b border-surface-200/80 dark:border-surface-800',
            'bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md flex items-center justify-center',
            'transition-all hover:bg-surface-200 dark:hover:bg-surface-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          )}
        >
          <ChevronRight className="w-4 h-4 text-surface-400" />
        </button>
      );
    }
    return null;
  }

  const contentWidth = Math.max(dockWidth - RAIL_WIDTH, 0);

  if (isDesktop) {
    return (
      <div
        data-overlay-id="map-workspace-dock"
        data-dock-object={dockObject}
        data-dock-width={String(dockWidth)}
        className={cn(
          'fixed top-0 bottom-0 right-0 z-[var(--z-dock)] flex flex-col',
          `w-[${dockWidth}px]`,
        )}
      >
        {/* Object rail — always 56px, icon + tooltip labels */}
        <div
          className={cn(
            'flex flex-col shrink-0 border-r border-surface-200/80 dark:border-surface-800',
            'bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md',
          )}
          style={{ width: `${RAIL_WIDTH}px` }}
        >
          <Tabs
            value={dockObject}
            onValueChange={openObject}
            className="flex-1 flex-col p-1 gap-0.5"
          >
            <TabsList className="flex flex-col gap-0.5 p-0.5">
              {Object.entries(OBJECTS).map(([key, { Icon }]) => (
                <TabsTrigger
                  key={key}
                  value={key as DockObject}
                  aria-label={OBJECTS[key as DockObject].label}
                  className={cn(
                    'flex flex-col items-center justify-center gap-1 min-h-[44px] px-1 text-xs font-medium rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  )}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        <Separator className="mx-1.5" />

        {/* Object / section content area */}
        <div className="flex-1 flex flex-col overflow-hidden" style={{ width: `${contentWidth}px` }}>
          {dockObject === 'parcel' ? (
            <ParcelSectionTabs setParcelSection={setParcelSection} value={parcelSection} />
          ) : (
            <DockObjectContent object={dockObject} mapRef={mapRef} closeDock={closeDock} />
          )}
        </div>
      </div>
    );
  }

  // Mobile (<1024px): full-height bottom sheet.
  return (
    <Sheet>
      <SheetContent
        data-overlay-id="map-workspace-dock"
        data-dock-object={dockObject}
        className={cn(
          'h-full border-t border-surface-200/80 dark:border-surface-800',
          'bg-surface-50 dark:bg-surface-900',
        )}
      >
        <div className="flex flex-col h-full">
          <div
            className={cn(
              'flex flex-col shrink-0 border-b border-surface-200/80 dark:border-surface-800',
              'bg-surface-50 dark:bg-surface-900 p-1 gap-0.5',
            )}
          >
            <Tabs
              value={dockObject}
              onValueChange={openObject}
              className="flex-1 flex-col p-0"
            >
              <TabsList className="flex flex-col gap-0.5 p-0.5">
                {Object.entries(OBJECTS).map(([key, { Icon, label }]) => (
                  <TabsTrigger
                    key={key}
                    value={key as DockObject}
                    className={cn(
                      'flex items-center justify-start gap-2 min-h-[44px] px-3 py-1.5 text-sm font-medium rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>

          <Separator className="mx-3 my-1" />

          <div className="flex-1 flex flex-col overflow-hidden p-3">
            {dockObject === 'parcel' ? (
              <ParcelSectionTabs setParcelSection={setParcelSection} value={parcelSection} />
            ) : (
              <DockObjectContent object={dockObject} mapRef={mapRef} closeDock={closeDock} />
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};

type ParcelSectionTabsProps = {
  setParcelSection: (section: ParcelSection) => void;
  value: ParcelSection;
};

const ParcelSectionTabs: React.FC<ParcelSectionTabsProps> = ({
  setParcelSection,
  value,
}) => (
  <Tabs value={value} onValueChange={setParcelSection} className="flex-1 flex-col p-0">
    <TabsList className="flex gap-0.5 p-0.5 border-b border-surface-200/80 dark:border-surface-800 bg-surface-50/50 dark:bg-surface-800/50">
      {PARCEL_SECTIONS.map((section) => (
        <TabsTrigger
          key={section.value}
          value={section.value}
          className={cn(
            'px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          )}
        >
          {section.label}
        </TabsTrigger>
      ))}
    </TabsList>
    <div className="flex-1 overflow-y-auto p-3 space-y-3">
      {PARCEL_SECTIONS.map((section) => (
        <div
          key={section.value}
          className={cn(
            'h-20 rounded-lg border flex items-center justify-center text-[10px] text-surface-500 dark:text-surface-500 uppercase tracking-wider',
            value === section.value
              ? 'border-surface-200/60 dark:border-surface-700/60 bg-surface-100/40 dark:bg-surface-700/40'
              : 'border-surface-200/40 dark:border-surface-700/40 bg-surface-100/50 dark:bg-surface-700/30',
          )}
        >
          {section.label} section
        </div>
      ))}
    </div>
  </Tabs>
);

type DockObjectContentProps = {
  object: DockObject;
  mapRef?: RefObject<any> | null;
  closeDock: () => void;
};

const DockObjectContent: React.FC<DockObjectContentProps> = ({ object, mapRef, closeDock }) => {
  const { label } = OBJECTS[object];

  // Read-only viewport context derived from the map ref (no map mutation here).
  const map = mapRef?.current?.getMap?.();
  const center = map?.getCenter?.() as { lng: number; lat: number } | null;
  const viewportCenter: [number, number] | undefined = center ? [center.lng, center.lat] : undefined;
  const viewportStats = {
    center: center ? [center.lng, center.lat] : [undefined, undefined],
    zoom: map?.getZoom?.(),
    visibleBounds: (map?.getBounds?.()?.toArray() as number[][]) ?? undefined,
    activeLayers: [] as string[],
    message: 'Aggregated stats for current visible bounds based on active map layers.',
  };
  const getVisibleFeatures = () => {
    if (!map) return [];
    const features = map.queryRenderedFeatures?.() ?? [];
    return features.map((f) => f.properties || {}).filter((p) => Object.keys(p || {}).length > 2);
  };

  return (
    <div className="flex-1 flex flex-col p-3 space-y-3 overflow-y-auto">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold text-surface-600 dark:text-surface-400 uppercase tracking-wider">
          {label}
        </h2>
        <button
          type="button"
          aria-label={`Close ${label} panel`}
          onClick={closeDock}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <span className="w-4 h-4">×</span>
        </button>
      </div>
      <Suspense fallback={null}>
        {object === 'analysis' && (
          <UnifiedIntelligenceRail
            isOpen
            onClose={closeDock}
            viewportCenter={viewportCenter}
            initialQuery={undefined}
          />
        )}
        {object === 'ai' && (
          <MarketChatPanel
            onClose={closeDock}
            viewportStats={viewportStats}
            getVisibleFeatures={getVisibleFeatures}
          />
        )}
        {object === 'suitability' && (
          <SpatialSuitabilityStudioDrawer
            isOpen
            onClose={closeDock}
            selectedParcel={null}
            coordinates={viewportCenter}
            tenantId={'capewise-demo-tenant'}
          />
        )}
      </Suspense>
      {(['parcel', 'layers', 'suitability'] as DockObject[]).includes(object) &&
        object !== 'suitability' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center rounded-lg border border-dashed border-surface-300/50 dark:border-surface-700/50 bg-surface-100/30 dark:bg-surface-700/30">
            <p className="text-xs text-surface-500 dark:text-surface-500">{label} content panel</p>
            <p className="text-[10px] text-surface-400 dark:text-surface-500 mt-1">
              Wire existing component here ({object})
            </p>
          </div>
        )}
      {object === 'suitability' && (
        <div className="text-[10px] text-surface-500 dark:text-surface-500 mt-2">
          Studio opens with no parcel selected; use the Parcel object to choose an erf first.
        </div>
      )}
    </div>
  );
};
