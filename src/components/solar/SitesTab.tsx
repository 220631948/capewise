/**
 * ============================================================
 * FILE: src/components/solar/SitesTab.tsx
 * PURPOSE:
 *   Authenticated solar site creation and roof capture inspector.
 *   Provides Cape Town parcel lookup via useErfSearch, interactive MapLibre
 *   rooftop polygon/rectangle drawing via DrawControl, collapsed advanced
 *   coordinate entry, and a visual SVG roof footprint preview.
 *
 * RESPONSIBILITIES:
 *   - Load and display tenant-scoped solar sites and roof captures
 *   - Search Cape Town parcels by ERF number or street address (useErfSearch)
 *   - Extract and validate parcel boundary rings (Polygon and MultiPolygon)
 *   - Embed lazy-loaded MapLibre + DrawControl roof outline editor with WebGL fallback
 *   - Keep raw coordinate entry collapsed under Advanced: Paste Coordinates with no default
 *   - Render a visual SVG roof footprint preview in the saved-site inspector
 *
 * ARCHITECTURE ROLE:
 *   Sites tab of /app/solar. Consumes GET/POST /api/solar/sites via SolarSiteService.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useRef, useMemo, Suspense } from 'react';
import type MapboxDraw from '@mapbox/mapbox-gl-draw';
import type { MapRef } from 'react-map-gl/maplibre';
import {
  Sun,
  MapPinIcon,
  CheckCircle2,
  Compass,
  Maximize2,
  FileBadge,
  Plus,
  AlertCircle,
  RefreshCw,
  Loader2,
  Search,
  ChevronDown,
  ChevronUp,
  Pentagon,
  Square,
  Trash2,
  Map as MapIcon,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, Button } from '@/components/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import {
  isWithinCapeTownBounds,
  SOLAR_GEOMETRY_CONSTRAINTS,
  type GeometryProvenance,
  type Position2D,
  type SolarSite,
  type RoofCapture,
} from '@/types/solar';
import { useErfSearch, type ParcelRecord } from '@/hooks/useErfSearch';
import { resolveApiUrl } from '@/utils/apiConfig';
import { isWebGL2Available } from '@/utils/webgl';
import { auth } from '@/lib/firebase';

const CAPE_TOWN_DEFAULT_CENTER: Position2D = [18.4241, -33.9249];

type DrawMode = 'simple_select' | 'draw_polygon' | 'draw_rectangle';
type GeometrySource = 'parcel' | 'drawn' | 'pasted' | null;

function isNullIslandPoint(lon: number, lat: number): boolean {
  return Math.abs(lon) < 1e-6 && Math.abs(lat) < 1e-6;
}

function closeAndValidateRing(rawCoords: unknown): { ring: Position2D[]; center: Position2D } | null {
  if (!Array.isArray(rawCoords) || rawCoords.length < 3) return null;

  const points: Position2D[] = [];
  for (const pt of rawCoords) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || isNullIslandPoint(lon, lat)) {
      return null;
    }
    const coord: Position2D = [lon, lat];
    if (!isWithinCapeTownBounds(coord)) {
      return null;
    }
    points.push(coord);
  }

  const first = points[0];
  const last = points[points.length - 1];
  const isClosed = Math.abs(first[0] - last[0]) <= 1e-7 && Math.abs(first[1] - last[1]) <= 1e-7;
  const closedRing: Position2D[] = isClosed ? points : [...points, [first[0], first[1]]];

  if (closedRing.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) {
    return null;
  }

  const distinct = closedRing.slice(0, -1);
  const avgLon = distinct.reduce((sum, pt) => sum + pt[0], 0) / distinct.length;
  const avgLat = distinct.reduce((sum, pt) => sum + pt[1], 0) / distinct.length;

  return {
    ring: closedRing,
    center: [Number(avgLon.toFixed(6)), Number(avgLat.toFixed(6))],
  };
}

function computePlanarRingArea(ring: Position2D[]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) * 0.5;
}

/**
 * Extracts the best valid WGS84 exterior ring within Cape Town bounds from a
 * ParcelRecord's Polygon or MultiPolygon geometry (selecting the largest ring
 * for MultiPolygons). Returns null when no valid polygon boundary is present.
 */
export function extractParcelRing(
  record: ParcelRecord | null | undefined
): { ring: Position2D[]; center: Position2D } | null {
  if (!record) return null;

  const featureGeom =
    record.parcelFeature &&
    typeof record.parcelFeature === 'object' &&
    'geometry' in (record.parcelFeature as Record<string, unknown>)
      ? (record.parcelFeature as { geometry?: GeoJSON.Geometry | null }).geometry
      : null;

  const geometry = record.geometry ?? featureGeom;
  if (!geometry || typeof geometry !== 'object') return null;

  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
    return closeAndValidateRing(geometry.coordinates[0]);
  }

  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    let best: { ring: Position2D[]; center: Position2D; area: number } | null = null;
    for (const poly of geometry.coordinates) {
      if (!Array.isArray(poly) || !poly[0]) continue;
      const candidate = closeAndValidateRing(poly[0]);
      if (!candidate) continue;
      const area = computePlanarRingArea(candidate.ring);
      if (!best || area > best.area) {
        best = { ...candidate, area };
      }
    }
    return best ? { ring: best.ring, center: best.center } : null;
  }

  return null;
}

function formatRingToVerticesText(ring: Position2D[]): string {
  const distinct = ring.length > 1 ? ring.slice(0, -1) : ring;
  return distinct.map(([lon, lat]) => `${lon.toFixed(6)}, ${lat.toFixed(6)}`).join('\n');
}

function parsePolygonVertices(raw: string): { ring?: Position2D[]; center?: Position2D; error?: string } {
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 3) {
    return { error: 'Enter at least 3 vertices (one "longitude, latitude" pair per line).' };
  }

  const points: Position2D[] = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[,\s]+/).filter(Boolean);
    if (parts.length !== 2) {
      return { error: `Line ${i + 1} must contain a longitude and latitude pair (e.g. 18.4241, -33.9249).` };
    }
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      return { error: `Line ${i + 1} contains non-numeric coordinates.` };
    }
    const coord: Position2D = [lon, lat];
    if (!isWithinCapeTownBounds(coord)) {
      return {
        error: `Vertex ${i + 1} [${lon}, ${lat}] is outside Cape Town bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon).`,
      };
    }
    points.push(coord);
  }

  const first = points[0];
  const last = points[points.length - 1];
  const isClosed = Math.abs(first[0] - last[0]) <= 1e-7 && Math.abs(first[1] - last[1]) <= 1e-7;
  const closedRing: Position2D[] = isClosed ? points : [...points, [first[0], first[1]]];

  if (closedRing.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) {
    return { error: 'Roof polygon must have at least 3 distinct vertices plus ring closure.' };
  }

  const distinct = closedRing.slice(0, -1);
  const avgLon = distinct.reduce((sum, pt) => sum + pt[0], 0) / distinct.length;
  const avgLat = distinct.reduce((sum, pt) => sum + pt[1], 0) / distinct.length;

  return {
    ring: closedRing,
    center: [Number(avgLon.toFixed(6)), Number(avgLat.toFixed(6))],
  };
}

function formatProvenanceLabel(provenance: GeometryProvenance): string {
  switch (provenance) {
    case 'USER_AUTHORED':
      return 'User-drawn';
    case 'CADASTRE_DERIVED':
      return 'Parcel outline';
    case 'DEMO_FIXTURE_SPATIAL':
      return 'Sample outline';
    default:
      return 'Captured outline';
  }
}

interface RoofMapEditorProps {
  center: Position2D;
  zoom: number;
  parcelRing: Position2D[] | null;
  drawMode: DrawMode;
  clearSignal: number;
  onDrawModeChange: (mode: DrawMode) => void;
  onPolygonDrawn: (ring: Position2D[], center: Position2D) => void;
  onPolygonCleared: () => void;
  onDrawError: (message: string | null) => void;
}

const LazyRoofMapEditor = React.lazy(async () => {
  const [{ default: Map, Source, Layer, NavigationControl }, { DrawControl }] = await Promise.all([
    import('react-map-gl/maplibre'),
    import('@/components/map/DrawControl'),
  ]);
  await import('maplibre-gl/dist/maplibre-gl.css');

  const RoofMapEditorInner: React.FC<RoofMapEditorProps> = ({
    center,
    zoom,
    parcelRing,
    drawMode,
    clearSignal,
    onDrawModeChange,
    onPolygonDrawn,
    onPolygonCleared,
    onDrawError,
  }) => {
    const mapRef = useRef<MapRef | null>(null);
    const drawRef = useRef<MapboxDraw | null>(null);

    useEffect(() => {
      if (!mapRef.current) return;
      mapRef.current.flyTo({
        center: [center[0], center[1]],
        zoom,
        duration: 450,
      });
    }, [center, zoom]);

    useEffect(() => {
      if (!drawRef.current) return;
      try {
        drawRef.current.changeMode(drawMode as never);
      } catch {
        // Ignore mode transitions while draw control is initializing
      }
    }, [drawMode]);

    useEffect(() => {
      if (clearSignal > 0 && drawRef.current) {
        drawRef.current.deleteAll();
      }
    }, [clearSignal]);

    const parcelGeoJson = useMemo(() => {
      if (!parcelRing) return null;
      return {
        type: 'FeatureCollection' as const,
        features: [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: 'Polygon' as const,
              coordinates: [parcelRing],
            },
          },
        ],
      };
    }, [parcelRing]);

    const handleFeatureGeometry = useCallback(
      (evt: { features?: Array<{ id?: string; geometry?: GeoJSON.Geometry }> }) => {
        const feature = evt?.features?.[0];
        if (!feature || !feature.geometry || feature.geometry.type !== 'Polygon') return;

        // Keep only the most recently drawn roof outline in the draw layer
        if (drawRef.current && feature.id) {
          const all = drawRef.current.getAll();
          for (const existing of all.features) {
            if (existing.id && existing.id !== feature.id) {
              drawRef.current.delete(String(existing.id));
            }
          }
        }

        const validated = closeAndValidateRing(feature.geometry.coordinates[0]);
        if (!validated) {
          onDrawError('Drawn roof outline must have at least 3 points inside Cape Town.');
          return;
        }
        onDrawError(null);
        onPolygonDrawn(validated.ring, validated.center);
        onDrawModeChange('simple_select');
      },
      [onDrawError, onPolygonDrawn, onDrawModeChange]
    );

    const handleDelete = useCallback(() => {
      onDrawError(null);
      onPolygonCleared();
    }, [onDrawError, onPolygonCleared]);

    return (
      <div className="relative w-full h-64 rounded-lg overflow-hidden border border-surface-300 bg-surface-200">
        <Map
          ref={mapRef}
          initialViewState={{
            longitude: center[0],
            latitude: center[1],
            zoom,
          }}
          style={{ width: '100%', height: '100%' }}
          mapStyle="https://basemaps.cartocdn.com/gl/positron-gl-style.json"
        >
          <NavigationControl position="bottom-right" showCompass={false} showZoom={true} />
          {parcelGeoJson && (
            <Source id="solar-parcel-boundary" type="geojson" data={parcelGeoJson}>
              <Layer
                id="solar-parcel-boundary-fill"
                type="fill"
                paint={{
                  'fill-color': '#0e98d9',
                  'fill-opacity': 0.14,
                }}
              />
              <Layer
                id="solar-parcel-boundary-line"
                type="line"
                paint={{
                  'line-color': '#0e98d9',
                  'line-width': 2,
                  'line-dasharray': [2, 2],
                }}
              />
            </Source>
          )}
          <DrawControl
            onReady={(draw) => {
              drawRef.current = draw;
              if (drawMode !== 'simple_select') {
                try {
                  draw.changeMode(drawMode as never);
                } catch {
                  // Ignore if mode is not yet active
                }
              }
            }}
            onCreate={handleFeatureGeometry}
            onUpdate={handleFeatureGeometry}
            onDelete={handleDelete}
            controls={{ polygon: false, trash: false }}
          />
        </Map>
      </div>
    );
  };

  return { default: RoofMapEditorInner };
});

interface RoofFootprintPreviewProps {
  ring: Position2D[];
  areaM2: number;
  label: string;
}

const RoofFootprintPreview: React.FC<RoofFootprintPreviewProps> = ({ ring, areaM2, label }) => {
  const geometry = useMemo(() => {
    const distinct = ring.length > 1 ? ring.slice(0, -1) : ring;
    if (distinct.length < 3) return null;

    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (const [lon, lat] of distinct) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }

    const width = 280;
    const height = 160;
    const padding = 24;
    const spanLon = Math.max(maxLon - minLon, 1e-6);
    const spanLat = Math.max(maxLat - minLat, 1e-6);
    const scale = Math.min((width - padding * 2) / spanLon, (height - padding * 2) / spanLat);
    const drawnWidth = spanLon * scale;
    const drawnHeight = spanLat * scale;
    const offsetX = (width - drawnWidth) / 2;
    const offsetY = (height - drawnHeight) / 2;

    const projected = distinct.map(([lon, lat]) => ({
      x: Number((offsetX + (lon - minLon) * scale).toFixed(2)),
      y: Number((offsetY + (maxLat - lat) * scale).toFixed(2)),
    }));

    const pointsAttr = projected.map((pt) => `${pt.x},${pt.y}`).join(' ');
    return { width, height, projected, pointsAttr, vertexCount: distinct.length };
  }, [ring]);

  if (!geometry) {
    return (
      <div className="p-4 rounded-lg bg-surface-50 border border-surface-200 text-xs text-surface-500 text-center">
        Roof outline preview unavailable.
      </div>
    );
  }

  return (
    <div
      data-testid="roof-footprint-preview"
      className="rounded-lg bg-surface-50 border border-surface-200 p-4 space-y-2"
    >
      <div className="flex items-center justify-between text-xs text-surface-600">
        <span className="font-semibold text-surface-800">Roof Footprint Preview</span>
        <span className="text-surface-500">
          {geometry.vertexCount} corners · {areaM2.toLocaleString()} m²
        </span>
      </div>
      <div className="relative flex items-center justify-center rounded-md bg-surface-100 border border-surface-200 p-2">
        <span
          aria-hidden="true"
          className="absolute top-2 right-2.5 text-[10px] font-semibold text-surface-500 px-1.5 py-0.5 rounded bg-surface-200/80"
        >
          N ↑
        </span>
        <svg
          role="img"
          aria-label={`Roof footprint preview for ${label} with ${geometry.vertexCount} corners and ${areaM2} square meters area`}
          viewBox={`0 0 ${geometry.width} ${geometry.height}`}
          className="w-full max-w-sm h-36"
        >
          <polygon
            points={geometry.pointsAttr}
            className="fill-primary-500/20 stroke-primary-600"
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
          {geometry.projected.map((pt, idx) => (
            <circle
              key={idx}
              cx={pt.x}
              cy={pt.y}
              r={3.5}
              className="fill-primary-600 stroke-surface-50"
              strokeWidth={1.5}
            />
          ))}
        </svg>
      </div>
    </div>
  );
};

interface RoofCaptureDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (site: SolarSite) => void;
}

export const RoofCaptureDialog: React.FC<RoofCaptureDialogProps> = ({ open, onClose, onCreated }) => {
  const [siteName, setSiteName] = useState('');
  const [address, setAddress] = useState('');
  const [erfNumber, setErfNumber] = useState('');
  const [planeName, setPlaneName] = useState('Main North Roof Plane');
  const [pitchDegrees, setPitchDegrees] = useState('20');
  const [azimuthDegrees, setAzimuthDegrees] = useState('0');
  const [verticesText, setVerticesText] = useState('');
  const [advancedCoordsOpen, setAdvancedCoordsOpen] = useState(false);

  const [parcelQuery, setParcelQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [loadingParcelDetails, setLoadingParcelDetails] = useState(false);
  const [selectedParcelLabel, setSelectedParcelLabel] = useState<string | null>(null);
  const [parcelGeometryNotice, setParcelGeometryNotice] = useState<string | null>(null);

  const [parcelRing, setParcelRing] = useState<Position2D[] | null>(null);
  const [activeRing, setActiveRing] = useState<Position2D[] | null>(null);
  const [activeCenter, setActiveCenter] = useState<Position2D | null>(null);
  const [geometrySource, setGeometrySource] = useState<GeometrySource>(null);

  const [mapCenter, setMapCenter] = useState<Position2D>(CAPE_TOWN_DEFAULT_CENTER);
  const [mapZoom, setMapZoom] = useState(12);
  const [drawMode, setDrawMode] = useState<DrawMode>('simple_select');
  const [clearSignal, setClearSignal] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [webglAvailable] = useState(() => isWebGL2Available());

  const {
    results: parcelResults,
    isSearching: isSearchingParcels,
    searchSuggestions,
    clearResults: clearParcelResults,
    fetchErfDetails,
  } = useErfSearch();

  const searchTimerRef = useRef<number | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current);
    }
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }

    const trimmed = parcelQuery.trim();
    if (trimmed.length < 2) {
      clearParcelResults();
      return;
    }

    searchTimerRef.current = window.setTimeout(() => {
      const controller = new AbortController();
      searchAbortRef.current = controller;
      void searchSuggestions(
        trimmed,
        { lat: mapCenter[1], lng: mapCenter[0] },
        { signal: controller.signal }
      );
    }, 320);

    return () => {
      if (searchTimerRef.current !== null) {
        window.clearTimeout(searchTimerRef.current);
      }
      if (searchAbortRef.current) {
        searchAbortRef.current.abort();
      }
    };
  }, [parcelQuery, mapCenter, searchSuggestions, clearParcelResults]);

  const handleSelectParcel = async (suggestion: ParcelRecord) => {
    setShowSuggestions(false);
    setFormError(null);
    setParcelGeometryNotice(null);
    setLoadingParcelDetails(true);

    try {
      const detailed = (await fetchErfDetails(suggestion.id).catch(() => null)) ?? suggestion;
      const resolvedErf = detailed.erfNumber || suggestion.erfNumber || '';
      const resolvedAddress =
        detailed.address ||
        suggestion.address ||
        (resolvedErf && (detailed.suburb || suggestion.suburb)
          ? `ERF ${resolvedErf}, ${detailed.suburb || suggestion.suburb}`
          : '');

      if (resolvedErf) {
        setErfNumber(resolvedErf.startsWith('ERF ') ? resolvedErf : `ERF ${resolvedErf}`);
      }
      if (resolvedAddress) {
        setAddress(resolvedAddress);
      }

      const displayLabel = [
        resolvedErf ? `ERF ${resolvedErf.replace(/^ERF\s+/i, '')}` : null,
        detailed.suburb || suggestion.suburb || detailed.allotmentArea || suggestion.allotmentArea,
      ]
        .filter(Boolean)
        .join(' · ');
      setSelectedParcelLabel(displayLabel || resolvedAddress || 'Selected Cape Town parcel');
      setParcelQuery(resolvedAddress || displayLabel || parcelQuery);

      const extracted = extractParcelRing(detailed) ?? extractParcelRing(suggestion);
      if (extracted) {
        setParcelRing(extracted.ring);
        setActiveRing(extracted.ring);
        setActiveCenter(extracted.center);
        setGeometrySource('parcel');
        setVerticesText(formatRingToVerticesText(extracted.ring));
        setMapCenter(extracted.center);
        setMapZoom(18);
      } else {
        setParcelRing(null);
        setActiveRing(null);
        setActiveCenter(null);
        setGeometrySource(null);
        setVerticesText('');

        const candidateCenter = detailed.center ?? suggestion.center;
        if (
          candidateCenter &&
          Number.isFinite(candidateCenter.lng) &&
          Number.isFinite(candidateCenter.lat) &&
          !isNullIslandPoint(candidateCenter.lng, candidateCenter.lat) &&
          isWithinCapeTownBounds([candidateCenter.lng, candidateCenter.lat])
        ) {
          setMapCenter([candidateCenter.lng, candidateCenter.lat]);
          setMapZoom(18);
        }
        setParcelGeometryNotice(
          'Parcel boundary was not included for this result. Trace the roof outline on the map or paste coordinates under Advanced: Paste Coordinates.'
        );
      }
    } finally {
      setLoadingParcelDetails(false);
    }
  };

  const handlePolygonDrawn = useCallback((ring: Position2D[], center: Position2D) => {
    setActiveRing(ring);
    setActiveCenter(center);
    setGeometrySource('drawn');
    setVerticesText(formatRingToVerticesText(ring));
    setParcelGeometryNotice(null);
    setFormError(null);
  }, []);

  const handlePolygonCleared = useCallback(() => {
    if (parcelRing) {
      const validated = closeAndValidateRing(parcelRing);
      if (validated) {
        setActiveRing(validated.ring);
        setActiveCenter(validated.center);
        setGeometrySource('parcel');
        setVerticesText(formatRingToVerticesText(validated.ring));
        return;
      }
    }
    setActiveRing(null);
    setActiveCenter(null);
    setGeometrySource(null);
    setVerticesText('');
  }, [parcelRing]);

  const handleClearOutlineClick = () => {
    setClearSignal((n) => n + 1);
    setDrawMode('simple_select');
    setActiveRing(null);
    setActiveCenter(null);
    setGeometrySource(null);
    setVerticesText('');
    setFormError(null);
  };

  const handleVerticesTextChange = (value: string) => {
    setVerticesText(value);
    setFormError(null);
    if (!value.trim()) {
      setActiveRing(null);
      setActiveCenter(null);
      setGeometrySource(null);
      return;
    }
    setGeometrySource('pasted');
  };

  const resetForm = () => {
    setSiteName('');
    setAddress('');
    setErfNumber('');
    setPlaneName('Main North Roof Plane');
    setPitchDegrees('20');
    setAzimuthDegrees('0');
    setVerticesText('');
    setAdvancedCoordsOpen(false);
    setParcelQuery('');
    setShowSuggestions(false);
    setSelectedParcelLabel(null);
    setParcelGeometryNotice(null);
    setParcelRing(null);
    setActiveRing(null);
    setActiveCenter(null);
    setGeometrySource(null);
    setMapCenter(CAPE_TOWN_DEFAULT_CENTER);
    setMapZoom(12);
    setDrawMode('simple_select');
    clearParcelResults();
  };

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = siteName.trim();
    if (!trimmedName) {
      setFormError('Site name is required.');
      return;
    }

    let resolvedRing: Position2D[] | null = null;
    let resolvedCenter: Position2D | null = null;

    if (geometrySource === 'pasted') {
      const parsed = parsePolygonVertices(verticesText);
      if (parsed.error || !parsed.ring || !parsed.center) {
        setFormError(parsed.error || 'Enter valid Cape Town roof coordinates.');
        return;
      }
      resolvedRing = parsed.ring;
      resolvedCenter = parsed.center;
    } else if (activeRing && activeCenter) {
      resolvedRing = activeRing;
      resolvedCenter = activeCenter;
    } else if (verticesText.trim()) {
      const parsed = parsePolygonVertices(verticesText);
      if (parsed.error || !parsed.ring || !parsed.center) {
        setFormError(parsed.error || 'Enter valid Cape Town roof coordinates.');
        return;
      }
      resolvedRing = parsed.ring;
      resolvedCenter = parsed.center;
    } else {
      setFormError(
        'No roof outline captured yet. Search for a Cape Town parcel, draw a roof outline on the map, or paste coordinates under Advanced: Paste Coordinates.'
      );
      return;
    }

    const pitch = Number(pitchDegrees);
    const azimuth = Number(azimuthDegrees);
    if (!Number.isFinite(pitch) || pitch < 0 || pitch > 90) {
      setFormError('Pitch must be between 0° and 90°.');
      return;
    }
    if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth > 360) {
      setFormError('Azimuth must be between 0° and 360°.');
      return;
    }

    setSubmitting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const response = await fetch(resolveApiUrl('/api/solar/sites'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: trimmedName,
          address: address.trim() || undefined,
          erfNumber: erfNumber.trim() || undefined,
          primaryCrs: 'EPSG:32734',
          centerCoordinate: resolvedCenter,
          roofCaptures: [
            {
              name: planeName.trim() || 'Primary Rooftop',
              coordinates: [resolvedRing],
              pitchDegrees: pitch,
              azimuthDegrees: azimuth,
              crs: 'EPSG:32734',
              provenance: 'USER_AUTHORED',
            },
          ],
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.site) {
        throw new Error(payload?.error || `Failed to save solar site (HTTP ${response.status}).`);
      }

      onCreated(payload.site as SolarSite);
      resetForm();
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Unable to save roof polygon.');
    } finally {
      setSubmitting(false);
    }
  };

  const outlineStatusText =
    geometrySource === 'drawn' && activeRing
      ? `Roof outline drawn (${activeRing.length - 1} corners)`
      : geometrySource === 'parcel' && activeRing
      ? `Parcel boundary loaded (${activeRing.length - 1} corners) — trace a roof outline to refine`
      : geometrySource === 'pasted' && verticesText.trim()
      ? 'Custom coordinates entered'
      : 'No roof outline selected yet';

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen && !submitting) onClose(); }}>
      <DialogContent
        size="2xl"
        hideCloseButton
        className="bg-surface-100 text-surface-900 rounded-xl p-6 shadow-elevation-3 flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg">Capture Roof Site</DialogTitle>
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            Close
          </Button>
        </div>

        <DialogDescription className="text-xs text-surface-600">
          Search for a Cape Town property by ERF number or street address, then draw or adjust
          the roof outline on the map to calculate its roof area.
        </DialogDescription>

        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div role="alert" className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          {/* Parcel Lookup (ERF or Street Address) */}
          <div className="space-y-1.5 relative">
            <label htmlFor="solar-parcel-search" className="text-xs font-semibold text-surface-700">
              Find Cape Town Parcel (ERF or Street Address)
            </label>
            <div className="relative">
              <Search className="h-4 w-4 text-surface-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                id="solar-parcel-search"
                type="text"
                value={parcelQuery}
                onChange={(e) => {
                  setParcelQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                onFocus={() => setShowSuggestions(true)}
                placeholder="Search by ERF number or street address (e.g. ERF 8921 or 142 Bree Street)"
                autoComplete="off"
                className="w-full pl-9 pr-9 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              {(isSearchingParcels || loadingParcelDetails) && (
                <Loader2 className="h-4 w-4 text-primary-600 animate-spin absolute right-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              )}
            </div>

            {showSuggestions && parcelResults.length > 0 && (
              <ul
                role="listbox"
                aria-label="Cape Town parcel search results"
                className="z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border border-surface-300 bg-surface-50 shadow-elevation-2 divide-y divide-surface-200"
              >
                {parcelResults.slice(0, 8).map((item) => {
                  const title = item.erfNumber
                    ? `ERF ${item.erfNumber.replace(/^ERF\s+/i, '')}`
                    : item.address || item.allotmentArea;
                  const subtitle = [item.address, item.suburb || item.allotmentArea]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => void handleSelectParcel(item)}
                        className="w-full text-left px-3 py-2 hover:bg-surface-100 focus-visible:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-surface-900 truncate">{title}</span>
                        {subtitle && (
                          <span className="text-surface-600 truncate max-w-[60%]">{subtitle}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {selectedParcelLabel && (
              <p className="text-xs text-primary-700 flex items-center gap-1.5">
                <MapPinIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Selected parcel: {selectedParcelLabel}</span>
              </p>
            )}

            {parcelGeometryNotice && (
              <div role="status" className="p-2.5 rounded-lg bg-state-warning-bg border border-state-warning-border text-xs text-state-warning">
                {parcelGeometryNotice}
              </div>
            )}
          </div>

          {/* Interactive Roof Map & Draw Controls */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-surface-700">
                <MapIcon className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                <span>Roof Outline Map</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={drawMode === 'draw_polygon' ? 'default' : 'outline'}
                  disabled={!webglAvailable}
                  onClick={() => setDrawMode(drawMode === 'draw_polygon' ? 'simple_select' : 'draw_polygon')}
                  className="h-7 text-xs gap-1"
                >
                  <Pentagon className="h-3.5 w-3.5" aria-hidden="true" />
                  Draw Polygon
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={drawMode === 'draw_rectangle' ? 'default' : 'outline'}
                  disabled={!webglAvailable}
                  onClick={() => setDrawMode(drawMode === 'draw_rectangle' ? 'simple_select' : 'draw_rectangle')}
                  className="h-7 text-xs gap-1"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  Draw Rectangle
                </Button>
                {(activeRing || verticesText.trim()) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleClearOutlineClick}
                    className="h-7 text-xs gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear
                  </Button>
                )}
              </div>
            </div>

            {webglAvailable ? (
              <Suspense
                fallback={
                  <div className="w-full h-64 rounded-lg border border-surface-200 bg-surface-50 flex flex-col items-center justify-center gap-2 text-xs text-surface-500">
                    <Loader2 className="h-5 w-5 text-primary-600 animate-spin" aria-hidden="true" />
                    <span>Loading interactive Cape Town map…</span>
                  </div>
                }
              >
                <LazyRoofMapEditor
                  center={mapCenter}
                  zoom={mapZoom}
                  parcelRing={parcelRing}
                  drawMode={drawMode}
                  clearSignal={clearSignal}
                  onDrawModeChange={setDrawMode}
                  onPolygonDrawn={handlePolygonDrawn}
                  onPolygonCleared={handlePolygonCleared}
                  onDrawError={setFormError}
                />
              </Suspense>
            ) : (
              <div
                data-testid="map-webgl-fallback"
                className="p-4 rounded-lg border border-surface-200 bg-surface-50 text-xs text-surface-600 space-y-1"
              >
                <p className="font-semibold text-surface-800">
                  Interactive map preview is unavailable in this browser
                </p>
                <p>
                  WebGL is not available here. You can still search for a Cape Town parcel above or
                  paste roof coordinates under <span className="font-semibold">Advanced: Paste Coordinates</span>.
                </p>
              </div>
            )}

            <p className="text-[11px] text-surface-600">{outlineStatusText}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="solar-site-name" className="text-xs font-semibold text-surface-700">
                Site Name *
              </label>
              <input
                id="solar-site-name"
                type="text"
                required
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder="e.g. Kloof Street Commercial Roof"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="solar-site-erf" className="text-xs font-semibold text-surface-700">
                ERF Number
              </label>
              <input
                id="solar-site-erf"
                type="text"
                value={erfNumber}
                onChange={(e) => setErfNumber(e.target.value)}
                placeholder="e.g. ERF 8921"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="solar-site-address" className="text-xs font-semibold text-surface-700">
                Street Address
              </label>
              <input
                id="solar-site-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. 142 Bree Street, Cape Town"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="solar-plane-name" className="text-xs font-semibold text-surface-700">
                Roof Plane Label
              </label>
              <input
                id="solar-plane-name"
                type="text"
                value={planeName}
                onChange={(e) => setPlaneName(e.target.value)}
                placeholder="e.g. Main North Roof Plane"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="solar-plane-pitch" className="text-xs font-semibold text-surface-700">
                Pitch (°)
              </label>
              <input
                id="solar-plane-pitch"
                type="number"
                min={0}
                max={90}
                value={pitchDegrees}
                onChange={(e) => setPitchDegrees(e.target.value)}
                placeholder="20"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="solar-plane-azimuth" className="text-xs font-semibold text-surface-700">
                Azimuth (°, 0 = North)
              </label>
              <input
                id="solar-plane-azimuth"
                type="number"
                min={0}
                max={360}
                value={azimuthDegrees}
                onChange={(e) => setAzimuthDegrees(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          {/* Collapsed Advanced Coordinate Entry */}
          <div className="rounded-lg border border-surface-200 bg-surface-50">
            <button
              type="button"
              aria-expanded={advancedCoordsOpen}
              aria-controls="solar-advanced-coords-panel"
              onClick={() => setAdvancedCoordsOpen((prev) => !prev)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-semibold text-surface-700 hover:bg-surface-100 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <span>Advanced: Paste Coordinates</span>
              {advancedCoordsOpen ? (
                <ChevronUp className="h-4 w-4 text-surface-500" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-surface-500" aria-hidden="true" />
              )}
            </button>

            {advancedCoordsOpen && (
              <div id="solar-advanced-coords-panel" className="px-3 pb-3 space-y-1.5 border-t border-surface-200 pt-2.5">
                <label htmlFor="solar-polygon-vertices" className="text-xs font-medium text-surface-700 block">
                  Roof Corner Coordinates (one &quot;longitude, latitude&quot; pair per line)
                </label>
                <textarea
                  id="solar-polygon-vertices"
                  rows={4}
                  value={verticesText}
                  onChange={(e) => handleVerticesTextChange(e.target.value)}
                  placeholder={'18.4612, -33.9801\n18.4616, -33.9801\n18.4616, -33.9804\n18.4612, -33.9804'}
                  className="w-full px-3 py-2 bg-surface-100 border border-border-control rounded-lg text-xs font-mono text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitting} className="gap-1.5">
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                'Save Roof Site'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export const SitesTab: React.FC = () => {
  const [sites, setSites] = useState<SolarSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [activeRoofId, setActiveRoofId] = useState<string>('');
  const [captureDialogOpen, setCaptureDialogOpen] = useState(false);
  const [showRawCoordinates, setShowRawCoordinates] = useState(false);

  const loadSites = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = {};
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const response = await fetch(resolveApiUrl('/api/solar/sites'), {
        headers,
        signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || `Failed to load solar sites (HTTP ${response.status}).`);
      }

      const list = Array.isArray(payload?.sites) ? (payload.sites as SolarSite[]) : [];
      setSites(list);
      setSelectedSiteId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        return list[0]?.id ?? '';
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to load saved solar sites.');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSites(controller.signal);
    return () => controller.abort();
  }, [loadSites]);

  const selectedSite: SolarSite | undefined =
    sites.find((s) => s.id === selectedSiteId) ?? sites[0];

  const activeRoof: RoofCapture | undefined = selectedSite
    ? selectedSite.roofCaptures.find((r) => r.id === activeRoofId) ?? selectedSite.roofCaptures[0]
    : undefined;

  const handleSiteCreated = (newSite: SolarSite) => {
    setSites((prev) => [newSite, ...prev]);
    setSelectedSiteId(newSite.id);
    setActiveRoofId(newSite.roofCaptures[0]?.id ?? '');
    setShowRawCoordinates(false);
  };

  return (
    <div className="flex flex-col gap-6 h-full">
      {/* Site Header */}
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-surface-200">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-state-warning/10 text-state-warning">
              <Sun className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-surface-900">
              Solar Sites &amp; Rooftop Capture
            </h2>
            <Badge variant="outline" className="text-xs bg-primary-50 text-primary-700 border-primary-200">
              Workspace Sites
            </Badge>
          </div>
          <p className="text-sm text-surface-600">
            Find Cape Town properties, outline roof surfaces, and calculate accurate roof areas for solar planning.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sites.length > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-state-success/10 border border-state-success/20 text-xs font-semibold text-state-success">
              <CheckCircle2 className="h-4 w-4 text-state-success" aria-hidden="true" />
              <span>Cape Town Bounds Validated</span>
            </div>
          )}

          <Button type="button" size="sm" onClick={() => setCaptureDialogOpen(true)} className="gap-1.5">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Capture Roof Site
          </Button>
        </div>
      </header>

      {loading ? (
        <div className="p-10 flex flex-col items-center justify-center gap-2 bg-surface-50 rounded-xl border border-surface-200" role="status" aria-live="polite">
          <Loader2 className="h-6 w-6 text-primary-600 animate-spin" aria-hidden="true" />
          <span className="text-xs text-surface-500">Loading workspace solar sites…</span>
        </div>
      ) : error ? (
        <div className="p-10 flex flex-col items-center justify-center text-center gap-3 bg-surface-50 rounded-xl border border-surface-200" role="alert">
          <AlertCircle className="h-8 w-8 text-state-error" aria-hidden="true" />
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-semibold text-surface-900">Unable to load solar sites</p>
            <p className="text-xs text-surface-600">{error}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadSites()} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : !selectedSite ? (
        <div className="p-10 flex flex-col items-center justify-center text-center gap-3 bg-surface-50 rounded-xl border border-surface-200">
          <Sun className="h-8 w-8 text-state-warning" aria-hidden="true" />
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-semibold text-surface-900">No saved solar sites yet</p>
            <p className="text-xs text-surface-600">
              Capture your first Cape Town rooftop outline to calculate its roof area and save it to your workspace.
            </p>
          </div>
          <Button type="button" size="sm" onClick={() => setCaptureDialogOpen(true)} className="gap-1.5 mt-1">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Capture Roof Site
          </Button>
        </div>
      ) : (
        <>
          {/* Site selector when multiple tenant sites exist */}
          {sites.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-surface-600 uppercase tracking-wider">Saved Sites:</span>
              {sites.map((site) => (
                <Button
                  key={site.id}
                  type="button"
                  size="sm"
                  variant={site.id === selectedSite.id ? 'default' : 'outline'}
                  onClick={() => {
                    setSelectedSiteId(site.id);
                    setActiveRoofId(site.roofCaptures[0]?.id ?? '');
                    setShowRawCoordinates(false);
                  }}
                  className="text-xs"
                >
                  {site.name}
                </Button>
              ))}
            </div>
          )}

          {/* Site Metadata */}
          <section>
            <Card className="bg-surface-100 border-surface-200 shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-lg text-surface-900 font-bold">
                      {selectedSite.name}
                    </CardTitle>
                    <CardDescription className="text-xs text-surface-600 flex items-center gap-2 mt-1">
                      <span className="flex items-center gap-1">
                        <MapPinIcon className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                        {selectedSite.address || 'Address Unspecified'}
                      </span>
                      <span>•</span>
                      <span>{selectedSite.erfNumber || 'Cape Town Parcel'}</span>
                    </CardDescription>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-surface-500">Total Roof Area</div>
                    <div className="text-xl font-extrabold text-surface-900">
                      {selectedSite.totalRoofAreaM2.toLocaleString()} m²
                    </div>
                  </div>
                </div>
              </CardHeader>
            </Card>
          </section>

          {/* Roof Captures */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1 min-h-0">
            <aside className="lg:col-span-1 space-y-3 min-h-0 flex flex-col">
              <div className="flex items-center justify-between shrink-0">
                <h3 className="text-sm font-semibold text-surface-800 uppercase tracking-wider">
                  Roof Planes ({selectedSite.roofCaptures.length})
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1 border-surface-300"
                  onClick={() => setCaptureDialogOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                  Capture Roof Site
                </Button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 min-h-0">
                {selectedSite.roofCaptures.map((capture) => {
                  const isSelected = capture.id === activeRoof?.id;
                  const cornerCount = capture.coordinates[0] ? Math.max(0, capture.coordinates[0].length - 1) : 0;
                  return (
                    <button
                      key={capture.id}
                      type="button"
                      onClick={() => {
                        setActiveRoofId(capture.id);
                        setShowRawCoordinates(false);
                      }}
                      className={`w-full text-left p-3 rounded-lg border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                        isSelected
                          ? 'bg-surface-100 border-primary-500 shadow-sm ring-1 ring-primary-500'
                          : 'bg-surface-100 border-surface-200 hover:border-surface-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-surface-900">{capture.name || 'Rooftop Plane'}</span>
                        <Badge variant="outline" className="text-[10px] bg-surface-200 text-surface-700">
                          {cornerCount} corners
                        </Badge>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs text-surface-600">
                        <span>Area: {capture.estimatedAreaM2} m²</span>
                        <span>Pitch: {capture.pitchDegrees}°</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Capture Details */}
            <section className="lg:col-span-2 space-y-4 min-h-0 flex flex-col" aria-labelledby="capture-details-heading">
              {activeRoof ? (
                <Card className="bg-surface-100 border-surface-200 shadow-sm flex-1 min-h-0">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle id="capture-details-heading" className="text-base text-surface-900">
                          {activeRoof.name || 'Rooftop Plane'}
                        </CardTitle>
                        <CardDescription className="text-xs text-surface-500">
                          Capture ID: {activeRoof.id}
                        </CardDescription>
                      </div>
                      <Badge className="bg-primary-600 text-surface-50 text-xs">
                        {formatProvenanceLabel(activeRoof.provenance)}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-5 flex-1 min-h-0 overflow-y-auto">
                    {/* Metric Diagnostics Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <Maximize2 className="h-3 w-3" aria-hidden="true" />
                          Roof Area
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          {activeRoof.estimatedAreaM2} m²
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <Sun className="h-3 w-3" aria-hidden="true" />
                          Pitch Angle
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          {activeRoof.pitchDegrees}°
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <Compass className="h-3 w-3" aria-hidden="true" />
                          Azimuth
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          {activeRoof.azimuthDegrees}° ({activeRoof.azimuthDegrees === 0 ? 'North' : 'Angled'})
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <FileBadge className="h-3 w-3" aria-hidden="true" />
                          Outline Status
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          Closed &amp; Valid
                        </div>
                      </div>
                    </div>

                    {/* Visual Roof Footprint Preview */}
                    <RoofFootprintPreview
                      ring={activeRoof.coordinates[0] ?? []}
                      areaM2={activeRoof.estimatedAreaM2}
                      label={activeRoof.name || 'Rooftop Plane'}
                    />

                    {/* Optional Collapsed Raw Coordinates Toggle */}
                    <div className="rounded-lg border border-surface-200 bg-surface-50">
                      <button
                        type="button"
                        aria-expanded={showRawCoordinates}
                        aria-controls="solar-inspector-raw-coords"
                        onClick={() => setShowRawCoordinates((prev) => !prev)}
                        className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-surface-700 hover:bg-surface-100 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span>View Raw Coordinates</span>
                        {showRawCoordinates ? (
                          <ChevronUp className="h-4 w-4 text-surface-500" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-surface-500" aria-hidden="true" />
                        )}
                      </button>

                      {showRawCoordinates && (
                        <div
                          id="solar-inspector-raw-coords"
                          className="p-3 border-t border-surface-200 font-mono text-xs space-y-1 max-h-36 overflow-y-auto text-surface-700"
                        >
                          {activeRoof.coordinates[0]?.map((pt, idx) => (
                            <div key={idx} className="flex justify-between">
                              <span>Point {idx + 1}:</span>
                              <span>[{pt[0].toFixed(6)}, {pt[1].toFixed(6)}]</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <div className="p-8 flex flex-col items-center justify-center bg-surface-100 rounded-lg border border-surface-200 text-surface-500 text-sm flex-1">
                  No rooftop capture selected.
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {captureDialogOpen && (
        <RoofCaptureDialog
          open={captureDialogOpen}
          onClose={() => setCaptureDialogOpen(false)}
          onCreated={handleSiteCreated}
        />
      )}
    </div>
  );
};
