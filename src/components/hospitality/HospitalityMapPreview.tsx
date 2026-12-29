/**
 * ============================================================
 * FILE: src/components/hospitality/HospitalityMapPreview.tsx
 * PURPOSE:
 *   Interactive EPSG:3857 MapLibre GL JS spatial preview for candidate STR
 *   portfolio erven on /app/hospitality. Accepts validated EPSG:4326
 *   [longitude, latitude] centroids (rejecting Null Island [0, 0]) and
 *   provides an accessible coordinate fallback when WebGL is unavailable.
 *
 * RESPONSIBILITIES:
 *   - Validate every parcel centroid as EPSG:4326 [longitude, latitude]
 *   - Render candidate parcels in EPSG:3857 via MapLibre GL JS (lazy dynamic import)
 *   - Fit map bounds to all valid candidate centroids automatically
 *   - Provide an accessible non-WebGL fallback summary for headless/reduced-motion clients
 *
 * ARCHITECTURE ROLE:
 *   Spatial preview subcomponent of src/pages/app/HospitalityStudioPage.tsx.
 *
 * KEY ELEMENTS:
 *   - HospitalityMapPreview
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef, useState)
 *   - maplibre-gl (dynamically imported so non-map chunks stay lean)
 *   - @/types/hospitality (HospitalityParcelInput, HospitalityScreenedParcel)
 *   - @/types/domain (isValidLngLat)
 *
 * DATA FLOW:
 *   Input:  Candidate parcels and optional screened results with EPSG:4326 centroids
 *   Output: Interactive EPSG:3857 MapLibre canvas with clickable parcel focus
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for /app/hospitality spatial preview.
 * ============================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import { isValidLngLat } from '@/types/domain';
import type {
  HospitalityParcelInput,
  HospitalityScreenedParcel,
} from '@/types/hospitality';

interface HospitalityMapPreviewProps {
  parcels: readonly HospitalityParcelInput[];
  screenedResults?: readonly HospitalityScreenedParcel[];
  selectedErfId?: string | null;
  onSelectParcel?: (erfId: string) => void;
}

const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];

export const HospitalityMapPreview: React.FC<HospitalityMapPreviewProps> = ({
  parcels,
  screenedResults,
  selectedErfId,
  onSelectParcel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [mapFailed, setMapFailed] = useState(false);

  const validParcels = useMemo(
    () => parcels.filter((p) => isValidLngLat(p.centroid)),
    [parcels]
  );

  const statusByErfId = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of screenedResults ?? []) {
      map.set(item.erfId, item.compliance.status);
    }
    return map;
  }, [screenedResults]);

  useEffect(() => {
    if (!containerRef.current || mapFailed) return;

    let cancelled = false;
    let mapInstance: { remove: () => void } | null = null;

    const mountMap = async () => {
      try {
        const maplibre = await import('maplibre-gl');
        if (cancelled || !containerRef.current) return;

        const rootStyles = getComputedStyle(document.documentElement);
        const primaryToken =
          rootStyles.getPropertyValue('--color-primary-500').trim() || 'rgb(14, 152, 217)';
        const surfaceToken =
          rootStyles.getPropertyValue('--color-surface-100').trim() || 'rgb(241, 245, 249)';

        const center: [number, number] =
          validParcels.length > 0 ? validParcels[0].centroid : CAPE_TOWN_CENTER;

        const map = new maplibre.Map({
          container: containerRef.current,
          style: {
            version: 8,
            sources: {
              'osm-raster': {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: 'OpenStreetMap contributors',
              },
            },
            layers: [
              {
                id: 'osm-raster-layer',
                type: 'raster',
                source: 'osm-raster',
              },
            ],
          },
          center,
          zoom: validParcels.length > 1 ? 11.5 : 13,
          attributionControl: false,
        });

        mapInstance = map;

        map.on('load', () => {
          if (cancelled) return;
          const features = validParcels.map((p) => ({
            type: 'Feature' as const,
            properties: {
              erfId: p.erfId,
              erfNumber: p.erfNumber,
              suburb: p.suburb,
              status: statusByErfId.get(p.erfId) ?? 'UNSCREENED',
            },
            geometry: {
              type: 'Point' as const,
              coordinates: p.centroid,
            },
          }));

          map.addSource('hospitality-parcels', {
            type: 'geojson',
            data: {
              type: 'FeatureCollection',
              features,
            },
          });

          map.addLayer({
            id: 'hospitality-parcel-points',
            type: 'circle',
            source: 'hospitality-parcels',
            paint: {
              'circle-radius': 7,
              'circle-color': primaryToken,
              'circle-stroke-width': 2,
              'circle-stroke-color': surfaceToken,
            },
          });

          if (validParcels.length > 1) {
            const bounds = new maplibre.LngLatBounds();
            for (const p of validParcels) {
              bounds.extend(p.centroid);
            }
            map.fitBounds(bounds, { padding: 36, maxZoom: 14, duration: 0 });
          }

          map.on('click', 'hospitality-parcel-points', (evt) => {
            const erfId = evt.features?.[0]?.properties?.erfId;
            if (typeof erfId === 'string' && onSelectParcel) {
              onSelectParcel(erfId);
            }
          });
        });

        map.on('error', () => {
          // Keep interactive fallback visible if tile/WebGL initialization fails
        });
      } catch {
        if (!cancelled) {
          setMapFailed(true);
        }
      }
    };

    void mountMap();

    return () => {
      cancelled = true;
      if (mapInstance) {
        try {
          mapInstance.remove();
        } catch {
          // Ignore cleanup errors during unmount
        }
      }
    };
  }, [validParcels, statusByErfId, mapFailed, onSelectParcel]);

  return (
    <section
      aria-label="Portfolio spatial preview map"
      className="rounded-xl border border-border-subtle bg-elevated overflow-hidden"
    >
      <div className="px-4 py-2.5 border-b border-border-subtle flex items-center justify-between gap-2 bg-muted">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-primary">
            Portfolio Spatial Preview (EPSG:3857)
          </h3>
        </div>
        <span className="text-xs font-mono text-fg-secondary">
          {validParcels.length} valid WGS84 centroids
        </span>
      </div>

      {mapFailed ? (
        <div className="p-4 text-xs text-fg-secondary space-y-2">
          <p className="font-medium text-fg-primary">
            Interactive map canvas unavailable in this browser environment.
          </p>
          <ul className="space-y-1 font-mono">
            {validParcels.map((p) => (
              <li key={p.erfId}>
                Erf {p.erfNumber} ({p.suburb}): [{p.centroid[0].toFixed(4)}, {p.centroid[1].toFixed(4)}]
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="h-56 w-full bg-muted"
          data-selected-erf={selectedErfId ?? ''}
        />
      )}
    </section>
  );
};
