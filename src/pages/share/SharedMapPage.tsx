/**
 * ============================================================
 * FILE: src/pages/share/SharedMapPage.tsx
 * PURPOSE:
 *   Public read-only map snapshot viewer mounted at /share/map/:token
 *   outside TenantAuthGuard and RequireAuth.
 *
 * RESPONSIBILITIES:
 *   - Resolve signed snapshot token via GET /api/share/snapshots/:token
 *   - Render tenant white-label branding header and statutory disclaimer
 *   - Render interactive read-only MapLibre map centered on the saved
 *     EPSG:4326 viewport with the saved basemap and active layers
 *   - Allow recipients to pan, zoom, reset to the saved viewport, and
 *     toggle visibility of included snapshot layers without any workspace
 *     mutators, drawings, annotations, or internal navigation
 *   - Apply <meta name="robots" content="noindex, nofollow">
 *   - Fail closed on invalid (401) or expired/revoked (410) tokens with
 *     zero tenant branding or map configuration leaked
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public route mounted in src/App.tsx outside /app and PublicLayout.
 *
 * KEY ELEMENTS:
 *   - SharedMapPage (named export)
 *   - SharedMapPageProps (optional resolveSnapshotFn / renderMapCanvas for tests)
 *
 * DEPENDENCIES:
 *   - react-router (useParams)
 *   - react-map-gl/maplibre (Map, Source, Layer, NavigationControl, ScaleControl)
 *   - maplibre-gl/dist/maplibre-gl.css
 *   - @/components/map/ActiveVectorLayer
 *   - @/registry/mapLayerRegistry (getLayer)
 *   - @/components/share/SharedSnapshotChrome
 *   - @/services/share/snapshotShareClient (resolvePublicSnapshot)
 *   - @/hooks/useRouteMeta
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial read-only map snapshot page.
 * ============================================================
 */

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import Map, { Layer, NavigationControl, ScaleControl, Source } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Compass, Eye, EyeOff, Layers, MapPin, RotateCcw } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  SharedSnapshotChrome,
  SharedSnapshotStateView,
} from '@/components/share/SharedSnapshotChrome';
import { ActiveVectorLayer } from '@/components/map/ActiveVectorLayer';
import { getVectorLayerById } from '@/hooks/useVectorLayer';
import { getLayer } from '@/registry/mapLayerRegistry';
import { Button } from '@/components/ui';
import {
  resolvePublicSnapshot,
  type PublicSnapshotResolution,
} from '@/services/share/snapshotShareClient';
import type {
  MapSnapshotPayload,
  PublicSnapshotResponse,
} from '@/services/share/snapshotShareTypes';

export interface SharedMapPageProps {
  resolveSnapshotFn?: typeof resolvePublicSnapshot;
  /** Optional override for unit tests running in JSDOM without WebGL. */
  disableWebGlCanvas?: boolean;
}

const BASEMAP_TILES: Record<string, { url: string; attribution: string; label: string }> = {
  satellite: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, Maxar, Earthstar Geographics',
    label: 'Satellite',
  },
  hybrid: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, Maxar, Earthstar Geographics',
    label: 'Hybrid',
  },
  terrain: {
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '© OpenTopoMap (CC-BY-SA)',
    label: 'Terrain',
  },
  topo: {
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '© OpenTopoMap (CC-BY-SA)',
    label: 'Topographic',
  },
  dark: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, HERE, Garmin',
    label: 'Dark',
  },
  'esri-dark': {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, HERE, Garmin',
    label: 'Dark',
  },
  streets: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, HERE, Garmin',
    label: 'Streets',
  },
  roadmap: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, HERE, Garmin',
    label: 'Roadmap',
  },
  light: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, HERE, Garmin',
    label: 'Light',
  },
};

const SHARED_MAP_STYLE = {
  version: 8 as const,
  sources: {},
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  layers: [
    {
      id: 'shared-map-background',
      type: 'background' as const,
      paint: {
        'background-color': '#e2e8f0',
      },
    },
  ],
};

export function filterRenderableVectorLayerIds(layerIds: readonly string[]): string[] {
  return layerIds.filter((layerId) => Boolean(getVectorLayerById(layerId)));
}

export const SharedMapPage: React.FC<SharedMapPageProps> = ({
  resolveSnapshotFn = resolvePublicSnapshot,
  disableWebGlCanvas = false,
}) => {
  const { token = '' } = useParams<{ token: string }>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'expired' | 'invalid' | 'error'>(
    'loading'
  );
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<PublicSnapshotResponse | null>(null);
  const [visibleLayers, setVisibleLayers] = useState<string[]>([]);
  const [viewState, setViewState] = useState<{
    longitude: number;
    latitude: number;
    zoom: number;
    pitch: number;
    bearing: number;
  } | null>(null);
  const [isMapLoaded, setIsMapLoaded] = useState(false);

  useRouteMeta({
    title: snapshot
      ? `${snapshot.title} — ${snapshot.branding.agencyName}`
      : 'Shared Map Snapshot',
    robots: 'noindex, nofollow',
  });

  const loadSnapshot = useCallback(async () => {
    setStatus('loading');
    setErrorMessage(undefined);
    setSnapshot(null);

    const result: PublicSnapshotResolution = await resolveSnapshotFn(token, 'map');
    if (result.ok === true) {
      if (result.snapshot.kind !== 'map') {
        setStatus('invalid');
        return;
      }
      const mapPayload = result.snapshot.payload as MapSnapshotPayload;
      setSnapshot(result.snapshot);
      setVisibleLayers(mapPayload.activeLayers ?? []);
      setViewState({ ...mapPayload.viewport });
      setStatus('ready');
      return;
    }

    setErrorMessage(result.message);
    if (result.status === 410) {
      setStatus('expired');
    } else if (result.status === 401 || result.status === 404) {
      setStatus('invalid');
    } else {
      setStatus('error');
    }
  }, [token, resolveSnapshotFn]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const mapPayload = useMemo(
    () => (snapshot?.kind === 'map' ? (snapshot.payload as MapSnapshotPayload) : null),
    [snapshot]
  );

  const toggleLayerVisibility = (layerId: string) => {
    setVisibleLayers((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId]
    );
  };

  const handleResetViewport = () => {
    if (!mapPayload) return;
    setViewState({ ...mapPayload.viewport });
  };

  if (status !== 'ready' || !snapshot || !mapPayload || !viewState) {
    return (
      <SharedSnapshotStateView
        mode={status === 'ready' ? 'invalid' : status}
        message={errorMessage}
        onRetry={status === 'error' ? () => void loadSnapshot() : undefined}
      />
    );
  }

  const basemapConfig = BASEMAP_TILES[mapPayload.baseMap] ?? BASEMAP_TILES.hybrid;

  return (
    <SharedSnapshotChrome
      title={snapshot.title}
      heading={
        <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">
          {snapshot.title}
        </h1>
      }
      subtitle={mapPayload.description || 'Interactive read-only map snapshot'}
      createdAt={snapshot.createdAt}
      expiresAt={snapshot.expiresAt}
      branding={snapshot.branding}
      fullBleed
    >
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[300px_1fr] min-h-[540px]">
        <aside
          aria-label="Snapshot map controls"
          className="border-b lg:border-b-0 lg:border-r border-surface-200 bg-surface-100 p-4 space-y-5 overflow-y-auto"
        >
          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-surface-600 flex items-center gap-1.5">
              <Compass className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
              Saved Viewport
            </h2>
            <dl className="grid grid-cols-2 gap-2 text-xs rounded-lg border border-surface-200 bg-surface-50 p-3">
              <div>
                <dt className="text-surface-500">Longitude</dt>
                <dd className="font-mono font-medium text-surface-900">
                  {viewState.longitude.toFixed(5)}
                </dd>
              </div>
              <div>
                <dt className="text-surface-500">Latitude</dt>
                <dd className="font-mono font-medium text-surface-900">
                  {viewState.latitude.toFixed(5)}
                </dd>
              </div>
              <div>
                <dt className="text-surface-500">Zoom</dt>
                <dd className="font-mono font-medium text-surface-900">
                  {viewState.zoom.toFixed(2)}
                </dd>
              </div>
              <div>
                <dt className="text-surface-500">Basemap</dt>
                <dd className="font-medium text-surface-900">{basemapConfig.label}</dd>
              </div>
            </dl>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full min-h-[44px]"
              onClick={handleResetViewport}
            >
              <RotateCcw className="h-3.5 w-3.5 mr-2" aria-hidden="true" />
              Reset to saved view
            </Button>
          </div>

          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-surface-600 flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
              Shared Layers ({visibleLayers.length}/{mapPayload.activeLayers.length})
            </h2>
            {mapPayload.activeLayers.length === 0 ? (
              <p className="text-xs text-surface-500 rounded-lg border border-dashed border-surface-300 p-3">
                No overlay layers were active when this snapshot was saved.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {mapPayload.activeLayers.map((layerId) => {
                  const isVisible = visibleLayers.includes(layerId);
                  const meta = getLayer(layerId);
                  const displayName = meta?.name ?? layerId.replace(/[_-]+/g, ' ');
                  return (
                    <li key={layerId}>
                      <button
                        type="button"
                        onClick={() => toggleLayerVisibility(layerId)}
                        aria-pressed={isVisible}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          isVisible
                            ? 'border-primary-500/40 bg-primary-500/10 text-surface-900'
                            : 'border-surface-200 bg-surface-50 text-surface-500'
                        }`}
                      >
                        <span className="truncate">{displayName}</span>
                        {isVisible ? (
                          <Eye className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-4 w-4 text-surface-400 shrink-0" aria-hidden="true" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        <section
          aria-label="Interactive read-only map canvas"
          className="relative min-h-[480px] bg-surface-200"
        >
          {disableWebGlCanvas ? (
            <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center text-surface-600">
              <MapPin className="h-8 w-8 text-primary-600 mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-surface-900">{snapshot.title}</p>
              <p className="text-xs font-mono mt-1">
                {viewState.longitude.toFixed(5)}, {viewState.latitude.toFixed(5)} • Z{' '}
                {viewState.zoom.toFixed(2)} • {basemapConfig.label}
              </p>
            </div>
          ) : (
            <Map
              longitude={viewState.longitude}
              latitude={viewState.latitude}
              zoom={viewState.zoom}
              pitch={viewState.pitch}
              bearing={viewState.bearing}
              onMove={(evt) => setViewState(evt.viewState)}
              onLoad={() => setIsMapLoaded(true)}
              mapStyle={SHARED_MAP_STYLE}
              style={{ width: '100%', height: '100%', minHeight: '480px' }}
              attributionControl={{ compact: true }}
            >
              <NavigationControl position="bottom-right" showCompass showZoom />
              <ScaleControl position="bottom-left" maxWidth={180} unit="metric" />

              {isMapLoaded && (
                <>
                  <Source
                    id="shared-basemap"
                    type="raster"
                    tiles={[basemapConfig.url]}
                    tileSize={256}
                    maxzoom={19}
                    attribution={basemapConfig.attribution}
                  >
                    <Layer
                      id="shared-basemap-layer"
                      type="raster"
                      paint={{ 'raster-opacity': 1 }}
                    />
                  </Source>

                  {mapPayload.baseMap === 'hybrid' && (
                    <Source
                      id="shared-hybrid-labels"
                      type="raster"
                      tiles={[
                        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
                      ]}
                      tileSize={256}
                      maxzoom={19}
                      attribution="© Esri, Maxar, Earthstar Geographics"
                    >
                      <Layer
                        id="shared-hybrid-labels-layer"
                        type="raster"
                        paint={{ 'raster-opacity': 0.85 }}
                      />
                    </Source>
                  )}

                  {filterRenderableVectorLayerIds(visibleLayers).map((layerId) => (
                    <Suspense key={layerId} fallback={null}>
                      <ActiveVectorLayer layerId={layerId} opacity={1} />
                    </Suspense>
                  ))}
                </>
              )}
            </Map>
          )}
        </section>
      </div>
    </SharedSnapshotChrome>
  );
};
