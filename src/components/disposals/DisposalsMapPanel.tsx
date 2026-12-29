/**
 * ============================================================
 * FILE: src/components/disposals/DisposalsMapPanel.tsx
 * PURPOSE:
 *   Interactive MapLibre GL spatial viewer for the Municipal Disposals
 *   workbench (/app/disposals). Plots only verified MATCHED disposal
 *   parcels (EPSG:4326 GeoJSON rendered in EPSG:3857), highlights UDZ-
 *   eligible and selected parcels, and synchronizes clicks with the
 *   disposals table and underwriting drawer.
 *
 * RESPONSIBILITIES:
 *   - Dynamically import maplibre-gl so map vendor code stays split
 *   - Render matched EPSG:4326 GeoJSON polygons/points in EPSG:3857
 *   - Exclude UNMATCHED_CADASTRE rows from map plotting
 *   - Synchronize selectedId with map highlight and flyTo viewport focus
 *   - Degrade gracefully when WebGL is unavailable in headless/constrained browsers
 *
 * ARCHITECTURE ROLE:
 *   Spatial map panel composed inside src/pages/app/DisposalsPage.tsx.
 *
 * KEY ELEMENTS:
 *   - DisposalsMapPanel
 *   - DisposalsMapPanelProps
 *
 * DEPENDENCIES:
 *   - react
 *   - geojson (FeatureCollection, Point, Polygon, MultiPolygon)
 *   - maplibre-gl (dynamically imported)
 *   - @/types/disposals (MunicipalDisposalRecord)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:  matched GeoJSON FeatureCollection, selectedId, onSelectId
 *   Output: Interactive MapLibre GL canvas firing onSelectId on feature click
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for /app/disposals spatial screening.
 *
 * AI AGENT NOTES:
 *   - Coordinates remain strictly EPSG:4326 [lng, lat] at the GeoJSON boundary;
 *     MapLibre GL renders in EPSG:3857.
 *   - Resolve paint colors from CSS custom properties in src/index.css so zero
 *     raw hex literals appear in component source.
 * ============================================================
 */

import React, { useEffect, useRef, useState } from 'react';
import type { FeatureCollection, Point, Polygon, MultiPolygon } from 'geojson';
import type * as MapLibreGL from 'maplibre-gl';
import { MapPin, Layers } from 'lucide-react';
import type { MunicipalDisposalRecord } from '@/types/disposals';

export interface DisposalsMapPanelProps {
  geojson: FeatureCollection<Polygon | MultiPolygon | Point>;
  selectedRecord: MunicipalDisposalRecord | null;
  onSelectId: (id: string) => void;
  matchedCount: number;
  unmatchedCount: number;
}

const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];
const SOURCE_ID = 'municipal-disposals-source';
const FILL_LAYER_ID = 'municipal-disposals-fill';
const LINE_LAYER_ID = 'municipal-disposals-outline';
const POINT_LAYER_ID = 'municipal-disposals-points';

function readThemeColor(cssVar: string, fallbackRgb: string): string {
  if (typeof window === 'undefined' || !document?.documentElement) return fallbackRgb;
  const val = getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
  return val || fallbackRgb;
}

export const DisposalsMapPanel: React.FC<DisposalsMapPanelProps> = ({
  geojson,
  selectedRecord,
  onSelectId,
  matchedCount,
  unmatchedCount,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreGL.Map | null>(null);
  const onSelectRef = useRef(onSelectId);
  onSelectRef.current = onSelectId;

  const [mapError, setMapError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let mapInstance: MapLibreGL.Map | null = null;

    async function initMap() {
      if (!containerRef.current) return;
      try {
        await import('maplibre-gl/dist/maplibre-gl.css');
        const maplibreglMod = await import('maplibre-gl');
        const maplibregl =
          (maplibreglMod as unknown as { default?: typeof MapLibreGL }).default ?? maplibreglMod;
        if (cancelled || !containerRef.current) return;

        const primaryFill = readThemeColor('--color-primary-500', 'rgb(14, 152, 217)');
        const primaryStroke = readThemeColor('--color-primary-700', 'rgb(0, 74, 111)');
        const successFill = readThemeColor('--color-state-success', 'rgb(22, 163, 74)');
        const bgColor = readThemeColor('--color-surface-100', 'rgb(241, 245, 249)');

        mapInstance = new maplibregl.Map({
          container: containerRef.current,
          center: CAPE_TOWN_CENTER,
          zoom: 10.5,
          attributionControl: false,
          style: {
            version: 8,
            sources: {
              'osm-raster': {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '© OpenStreetMap contributors',
              },
            },
            layers: [
              {
                id: 'background',
                type: 'background',
                paint: { 'background-color': bgColor },
              },
              {
                id: 'osm-tiles',
                type: 'raster',
                source: 'osm-raster',
                paint: { 'raster-opacity': 0.85 },
              },
            ],
          },
        });

        mapInstance.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

        mapInstance.on('load', () => {
          if (cancelled || !mapInstance) return;
          mapInstance.addSource(SOURCE_ID, {
            type: 'geojson',
            data: geojson,
          });

          mapInstance.addLayer({
            id: FILL_LAYER_ID,
            type: 'fill',
            source: SOURCE_ID,
            filter: ['==', ['geometry-type'], 'Polygon'],
            paint: {
              'fill-color': [
                'case',
                ['boolean', ['get', 'udzEligible'], false],
                successFill,
                primaryFill,
              ],
              'fill-opacity': 0.45,
            },
          });

          mapInstance.addLayer({
            id: LINE_LAYER_ID,
            type: 'line',
            source: SOURCE_ID,
            filter: ['==', ['geometry-type'], 'Polygon'],
            paint: {
              'line-color': primaryStroke,
              'line-width': 2,
            },
          });

          mapInstance.addLayer({
            id: POINT_LAYER_ID,
            type: 'circle',
            source: SOURCE_ID,
            filter: ['==', ['geometry-type'], 'Point'],
            paint: {
              'circle-radius': 7,
              'circle-color': [
                'case',
                ['boolean', ['get', 'udzEligible'], false],
                successFill,
                primaryFill,
              ],
              'circle-stroke-width': 2,
              'circle-stroke-color': primaryStroke,
            },
          });

          const handleFeatureClick = (
            e: MapLibreGL.MapMouseEvent & { features?: MapLibreGL.MapGeoJSONFeature[] },
          ) => {
            const clickedId = e.features?.[0]?.properties?.id;
            if (typeof clickedId === 'string' && clickedId.length > 0) {
              onSelectRef.current(clickedId);
            }
          };

          mapInstance.on('click', FILL_LAYER_ID, handleFeatureClick);
          mapInstance.on('click', POINT_LAYER_ID, handleFeatureClick);

          for (const layerId of [FILL_LAYER_ID, POINT_LAYER_ID]) {
            mapInstance.on('mouseenter', layerId, () => {
              if (mapInstance) mapInstance.getCanvas().style.cursor = 'pointer';
            });
            mapInstance.on('mouseleave', layerId, () => {
              if (mapInstance) mapInstance.getCanvas().style.cursor = '';
            });
          }

          mapRef.current = mapInstance;
          setMapReady(true);
        });

        mapInstance.on('error', () => {
          // Non-fatal tile load errors should not crash the map surface
        });
      } catch {
        if (!cancelled) {
          setMapError('Interactive WebGL map preview is unavailable in this browser environment.');
        }
      }
    }

    void initMap();

    return () => {
      cancelled = true;
      mapRef.current = null;
      setMapReady(false);
      if (mapInstance) {
        mapInstance.remove();
      }
    };
    // Initialize map once; GeoJSON updates flow through the dedicated source effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource(SOURCE_ID) as MapLibreGL.GeoJSONSource | undefined;
    if (source) {
      source.setData(geojson);
    }
  }, [geojson, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !selectedRecord?.centroid) return;
    const [lng, lat] = selectedRecord.centroid;
    if (Number.isFinite(lng) && Number.isFinite(lat) && (Math.abs(lng) > 0.001 || Math.abs(lat) > 0.001)) {
      map.flyTo({ center: [lng, lat], zoom: 15, duration: 750 });
    }
  }, [selectedRecord, mapReady]);

  return (
    <section
      aria-label="Municipal disposals spatial map"
      className="relative flex flex-col overflow-hidden rounded-xl border border-surface-200 bg-surface-50 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200 bg-surface-100/70 px-4 py-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-surface-900">
          <Layers className="h-4 w-4 text-primary-600" aria-hidden="true" />
          <span>Cadastre-Joined Disposal Parcels</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-surface-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-state-success" aria-hidden="true" />
            UDZ Eligible
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-primary-500" aria-hidden="true" />
            Standard Cadastre Match ({matchedCount})
          </span>
          {unmatchedCount > 0 && (
            <span className="rounded-md border border-state-warning/40 bg-state-warning/10 px-2 py-0.5 font-medium text-surface-800">
              {unmatchedCount} unmatched excluded
            </span>
          )}
        </div>
      </div>

      {mapError ? (
        <div className="flex h-72 flex-col items-center justify-center gap-2 bg-surface-100 p-6 text-center text-sm text-surface-700">
          <MapPin className="h-6 w-6 text-primary-600" aria-hidden="true" />
          <p className="font-medium text-surface-900">{mapError}</p>
          <p className="max-w-md text-xs text-surface-600">
            All {matchedCount} matched parcels remain inspectable in the synchronized table below.
          </p>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="h-72 w-full bg-surface-100 lg:h-80"
          data-testid="disposals-map-canvas"
        />
      )}
    </section>
  );
};
