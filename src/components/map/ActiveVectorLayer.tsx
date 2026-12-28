/**
 * ============================================================
 * FILE: src/components/map/ActiveVectorLayer.tsx
 * PURPOSE:
 *   Renders an active vector data source as a MapLibre GL source and layer
 *   pair within the map canvas. Provides schema-validated thematic rendering
 *   for cadastre, zoning, and land-use tiers with overlap-safe opacities
 *   and light/dark outline contrast.
 *
 * RESPONSIBILITIES:
 *   - Resolve the active layer configuration from the vector layer registry
 *   - Render a MapLibre Source + Layer with thematic match expressions
 *     (ThematicStyles) and per-layer opacity caps for overlap readability
 *   - Validate incoming GeoJSON feature schema before rendering
 *   - Surface loading spinners and error banners with retry, using
 *     surface/primary/state tokens for light/dark fidelity
 *
 * ARCHITECTURE ROLE:
 *   Client-side layer renderer that bridges the vector layer registry and
 *   ThematicStyles to the MapLibre GL map instance inside the main map
 *   container. Occupies the VECTOR_FILL / VECTOR_POINT levels in the
 *   MapCanvas hierarchy.
 *
 * KEY ELEMENTS:
 *   - ActiveVectorLayer component
 *   - THEMATIC_LAYER_IDS / LAND_USE_TIER_IDS sets
 *   - buildZoningFillExpression / ZONING_OPACITY caps
 *   - useVectorLayer hook (active layer resolution + WFS)
 *   - useVectorSchemaValidation hook (GeoJSON schema guard)
 *
 * DEPENDENCIES:
 *   - react-map-gl / maplibre-gl (Source, Layer, useMap)
 *   - ./ThematicStyles (thematic palette, match builders, opacity caps)
 *   - Vector layer registry and hooks (useVectorLayer, useVectorSchemaValidation)
 *   - lucide-react (Loader2, AlertCircle, ShieldAlert, RefreshCw)
 *
 * DATA FLOW:
 *   Input:
 *     Active layer id / vector layer config; GeoJSON feature collection;
 *     opacity slider value (0..1); optional themeConfig and onRetry.
 *   Output:
 *     MapLibre Source + Layer elements (fill + line or circle clusters)
 *     mounted under the map; loading/error status overlays.
 *
 * CHANGE NOTES:
 *   - 2026-09: Thematic zoning fills now centralized via ThematicStyles;
 *     single_residential / general_business / mixed_land_use etc. use
 *     solid palette colors with capped opacities so overlapping fills
 *     remain readable.
 *   - 2026-09-07: Strictly enforced Real-Data / No-Mock Gate: removed synthetic DEMO
 *     cadastre fallback so only verified public registers render. Delegated status
 *     overlays (loading, zoom-gating) to MapCanvasStatusOverlay to prevent overlapping pills.
 *     Fixed useVectorTiles branch evaluation and source-layer mapping ('properties' for cadastre).
 *   - 2026-09-08: Passed layerId to validate so schema rules scope appropriately to layer type.
 *   - 2026-09-14: Added thematic color mapping for CoCT Urban Development Zones (cct-udz-boundary)
 *     matching authoritative corridor demarcations in mapLayerRegistry.
 *   - 2026-09-20 (Task 2): Removed intrusive floating center schema error banner;
 *     schema diagnostics are now dispatched via window events and stored in
 *     window.vectorActiveLayersDiagnostics so the map canvas remains clear.
 *   - 2026-10-31 (PERF-005): the whole-collection schema pass moved from the commit
 *     path to requestIdleCallback (2000 ms timeout, setTimeout(200) fallback). Its
 *     result feeds diagnostics only, so rendering is unchanged; this removes one
 *     O(features) pass from the map's first-commit main-thread budget.
 *   - 2026-10-31 (PERF-007): Default tile-capable layers (erf_boundaries, cadastre,
 *     properties, wcg-provincial-cadastre, cct-udz-boundary, udz) to vector tile
 *     streaming with automated GeoJSON fallback. Collapses TBT by streaming PBF
 *     binaries via WebWorkers and eliminating main-thread GeoJSON parsing.
 *   - 2026-11-04 (PBI-051): Cadastral base layer (erf_boundaries / *cadastre*) now
 *     renders from a public PMTiles archive via the globally-registered pmtiles://
 *     protocol when GET /api/tiles/pmtiles/cadastre returns a valid descriptor
 *     (kill switch PMTILES_CADASTRE_ENABLED). Falls back to /api/tiles otherwise.
 *     Above the descriptor maxzoom the source swaps to the legacy /api/tiles path
 *     so parcels remain visible at parcel scale. The archive vintage
 *     (sourceRetrievedAt) is surfaced as a layer caption when PMTiles is active.
 *     Does not touch protocol registration, GeoJSON path, or non-cadastral layers.
 *   - 2026-11-05 (PBI-051 review): the PMTiles Source now carries the descriptor
 *     attribution into MapLibre and the zoom swap follows the descriptor maxzoom
 *     instead of a duplicated literal.
 *   - 2026-11-29 (symbology loop): graduated-symbol radius and colour stops now use the real class boundaries. Pushing a constant 0 as every radius break made size never vary, and pushing the loop index made colour key to class ordinal rather than value. Graduated colours uses the first scheme colour as the step base output (the fallback there shifted every colour up one class and lied to the legend), accepts breaks from classificationService as well as manualBreaks, and treats a hand-entered manual list as explicit separators rather than class upper bounds. The layer's discovered attribute schema and numeric sample values are published to the symbology store so the editor can offer real fields.
 *   - 2026-12-26: Assigned deterministic layer-scoped ingestion IDs to untagged features in `processedData` (without mutating raw payloads) and incremented the monotonic live-layer version counter via `setActiveVectorLayerData`/`deleteActiveVectorLayerData` on mount, update, and unmount. Note: layer-scoped ingestion IDs do not deduplicate identical untagged geometries across two different layers.
 *
 * AI AGENT NOTES:
 *   - To add a new renderable layer, extend the registry and/or
 *     ZONING_PALETTE — do not duplicate match arrays here.
 *   - Opacities are capped via ZONING_OPACITY; keep shades to valid tokens.
 * ============================================================
 */
import React, { useState, useMemo, useEffect } from 'react';
import { Source, Layer, useMap, type LayerProps } from 'react-map-gl/maplibre';
import { useVectorLayer, getVectorLayerById } from '../../hooks/useVectorLayer';
import { useCadastralPmtilesSource } from '../../hooks/useCadastralPmtilesSource';
import { useTenantOverlaySource } from '../../hooks/useTenantOverlaySource';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useVectorSchemaValidation } from '../../hooks/useVectorSchemaValidation';
import { buildZoningFillExpression, buildZoningOutlineExpression, ZONING_OPACITY } from './ThematicStyles';
import { useMapTheme, type VectorThemeConfig } from '@/contexts/MapThemeContext';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import { getSchemeColours } from '@/services/colourSchemeService';
import { resolveApiUrl } from '../../utils/apiConfig';
import { useAuth } from '../../contexts/AuthContext';
import { useLayerSymbologyStore, type LayerFieldInfo } from '@/store/layerSymbologyStore';
import {
  assignLayerIngestionIds,
  setActiveVectorLayerData,
  deleteActiveVectorLayerData,
} from '@/utils/featureId';
import type { LayerSymbologyConfig } from './SymbologyPanel';

const THEMATIC_LAYER_IDS = new Set(['zoning_dms', 'zoning_overlay', 'land_use_overlay', 'zonation_overlay', 'sdf']);
const LAND_USE_TIER_IDS = new Set(['single_residential', 'general_business', 'mixed_land_use', 'private_business_property', 'public_open_space', 'municipal_utility_reserves', 'heritage_protection', 'infrastructure_overlay']);

/**
 * Tile-capable layer identifiers supported by backend /api/tiles endpoints.
 * These stream pre-indexed PBF tiles via WebWorkers instead of downloading
 * multi-megabyte GeoJSON collections on the main thread.
 */
/**
 * The single, testable rights gate for configurable symbology.
 *
 * A user-configured renderer re-classifies the publisher's data, which
 * restricted or unverified terms do not permit — so only a layer with a
 * recorded `rights: 'approved'` determination may be re-styled. The absent
 * default (`unverified`) fails closed. Both the editor (SymbologyPanel) and
 * this renderer gate call the same registry function; this helper makes the
 * renderer's half directly testable (per the design's rights-gate and
 * test-strategy sections, owner-approved 2026-11-30).
 */
export function symbologyAllowedForLayer(layerId: string): boolean {
  return layerDataRights(layerId) === 'approved';
}

export interface CadastreTileStrategyInput {
  isCadastreLayer: boolean;
  isGuestSession: boolean;
  effectiveUseVectorTiles: boolean;
  pmtilesAvailable: boolean;
}

export interface CadastreTileStrategy {
  usePmtilesSource: boolean;
  useLegacyTileSource: boolean;
  useTenantOverlay: boolean;
}

/**
 * Pure source-selection strategy for cadastral layers:
 * - When the public PMTiles descriptor is enabled, BOTH guest and authenticated
 *   sessions render public cadastral boundaries from PMTiles across all zoom
 *   levels (13–22) via native MapLibre overzooming above pmtilesSpec.maxzoom.
 * - Authenticated sessions layer their pre-built tenant overlay artifact
 *   separately so public boundaries never trigger live Firestore queries.
 * - Legacy /api/tiles/properties fallback is used ONLY when PMTiles is disabled
 *   or unavailable (and never for guest sessions, avoiding 401 loops).
 */
export function resolveCadastreTileStrategy(
  input: CadastreTileStrategyInput,
): CadastreTileStrategy {
  if (!input.isCadastreLayer) {
    return {
      usePmtilesSource: false,
      useLegacyTileSource: input.effectiveUseVectorTiles,
      useTenantOverlay: false,
    };
  }

  if (input.pmtilesAvailable) {
    return {
      usePmtilesSource: true,
      useLegacyTileSource: false,
      useTenantOverlay: !input.isGuestSession,
    };
  }

  return {
    usePmtilesSource: false,
    useLegacyTileSource: input.effectiveUseVectorTiles && !input.isGuestSession,
    useTenantOverlay: false,
  };
}

export const TILE_CAPABLE_LAYERS = new Set([
  'erf_boundaries',
  'cadastre',
  'properties',
  'wcg-provincial-cadastre',
  'provincial_cadastre',
  'wcg_cadastre',
  'cct-udz-boundary',
  'udz',
]);

// ------------------------------------------------------------
// Symbology expression builders (MapLibre Style Spec)
// ------------------------------------------------------------

/** Build a MapLibre match expression for unique_values renderer on the value field. */
export function buildUniqueValuesFillExpression(config: LayerSymbologyConfig['uniqueValueConfig'], fallbackColor: string): any {
  const categories = config?.categories ?? [];
  const expr: any = ['match', ['get', config.field]];
  for (const cat of categories) {
    expr.push(cat.value, cat.colour || fallbackColor);
  }
  expr.push(fallbackColor);
  return expr;
}

/**
 * Class boundaries for a MapLibre step expression.
 *
 * Two sources, two shapes:
 *   - `breaks` comes from classificationService, which returns one upper
 *     bound per class (length = classCount). The final entry is the maximum
 *     and is not a boundary between classes, so it is dropped.
 *   - `manualBreaks` is typed by a human as the explicit separators, so
 *     every entry is a boundary and none is dropped. Using the wrong shape
 *     here silently leaves the top class unpainted.
 */
function stepStops(breaks: number[] | undefined, manualBreaks: number[] | undefined): number[] {
  if (breaks?.length) return breaks.slice(0, -1);
  if (manualBreaks?.length) return manualBreaks;
  return [];
}

/** Colours for one class, cycling through the scheme rather than exceeding it. */
function colourAt(schemeColours: string[], classIndex: number, fallback: string): string {
  return schemeColours[classIndex] ?? schemeColours[schemeColours.length - 1] ?? fallback;
}

/**
 * Build a MapLibre step expression for graduated_colours renderer on the value field.
 *
 * The base output must be schemeColours[0], not the fallback: step's base
 * output covers every value below the first boundary, which is class 1.
 * Painting the fallback there made the legend's first swatch a lie and
 * shifted every colour up one class.
 */
export function buildGraduatedColoursFillExpression(config: LayerSymbologyConfig['graduatedColoursConfig'], schemeColours: string[], fallbackColor: string): any {
  const stops = stepStops(config?.breaks, config?.manualBreaks);
  if (stops.length === 0 || schemeColours.length === 0) {
    return fallbackColor;
  }
  const expr: any = ['step', ['get', config.field], schemeColours[0]];
  // Walk classes 2..n; class 1 is the base output above.
  for (let i = 1; i <= stops.length; i++) {
    expr.push(stops[i - 1], colourAt(schemeColours, i, fallbackColor));
  }
  return expr;
}

/**
 * Build a MapLibre step expression for graduated_symbols renderer:
 * circle radius grows by value class, colour follows the same classes.
 *
 * Radius steps must be the real class boundaries, and colour stops must be
 * those boundaries too. Pushing a constant 0 made radius never vary, and
 * pushing the loop index made colour key to class ordinal rather than to
 * value — both were unreachable against real attributes.
 */
export function buildGraduatedSymbolsCirclePaint(config: LayerSymbologyConfig['graduatedSymbolsConfig'], schemeColours: string[]): any {
  const baseSize = config?.baseSize ?? 4;
  const maxSize = config?.maxSize ?? 24;
  const stops = stepStops(config?.breaks, undefined);
  const classCount = stops.length + 1;
  const baseColour = colourAt(schemeColours, 0, '#0e98d9');

  // Without boundaries there is nothing to graduate by: fall back to a flat
  // symbol rather than emitting a step that silently never changes.
  if (stops.length === 0) {
    return {
      'circle-color': baseColour,
      'circle-radius': baseSize,
      'circle-stroke-width': 1,
      'circle-stroke-color': '#ffffff',
      'circle-opacity': 0.85,
    };
  }

  // Even size ramp across the classes, capped at maxSize.
  const sizeStep = classCount > 1 ? (maxSize - baseSize) / (classCount - 1) : 0;
  const radiusForClass = (classIndex: number) => Math.min(baseSize + sizeStep * classIndex, maxSize);

  const radiusExpr: any = ['step', ['get', config.field], radiusForClass(0)];
  const colourExpr: any = ['step', ['get', config.field], baseColour];
  for (let i = 1; i <= stops.length; i++) {
    radiusExpr.push(stops[i - 1], radiusForClass(i));
    colourExpr.push(stops[i - 1], colourAt(schemeColours, i, '#0e98d9'));
  }

  return {
    'circle-color': colourExpr,
    'circle-radius': radiusExpr,
    'circle-stroke-width': 1,
    'circle-stroke-color': '#ffffff',
    'circle-opacity': 0.85,
  };
}

/** Build a MapLibre interpolate expression for proportional_symbols renderer. */
export function buildProportionalSymbolsCirclePaint(config: LayerSymbologyConfig['proportionalSymbolsConfig']): any {
  const minSize = config?.minSize ?? 4;
  const maxSize = config?.maxSize ?? 32;
  const minValue = config?.minValue ?? 0;
  const maxValue = config?.maxValue ?? 1000;
  const colour = config?.colour ?? '#0e98d9';

  return {
    'circle-color': colour,
    'circle-radius': [
      'interpolate',
      ['linear'],
      ['get', config.field],
      minValue, minSize,
      maxValue, maxSize,
    ],
    'circle-stroke-width': 1,
    'circle-stroke-color': '#ffffff',
    'circle-opacity': 0.85,
  };
}

/**
 * Derive an attribute schema and numeric sample values from loaded features.
 *
 * Field types are inferred from the first non-null value seen per key, which
 * is enough for the editor's field picker and classification preview. Values
 * are capped at MAX_SAMPLE_VALUES because calculateBreaks is O(n log n) and
 * the preview only needs a representative sample, not the whole collection.
 */
const MAX_SAMPLE_VALUES = 500;

function describeAttributes(features: Array<{ properties?: Record<string, unknown> | null }>): {
  fields: LayerFieldInfo[];
  values: number[];
} {
  const types = new Map<string, string>();
  const numericValues: number[] = [];
  const scanned = Math.min(features.length, 50);
  for (let i = 0; i < scanned; i++) {
    const props = features[i]?.properties;
    if (!props) continue;
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined) continue;
      if (!types.has(key)) types.set(key, inferFieldType(value));
      if (numericValues.length < MAX_SAMPLE_VALUES && typeof value === 'number' && Number.isFinite(value)) {
        numericValues.push(value);
      }
    }
  }
  const fields: LayerFieldInfo[] = [];
  for (const [name, type] of types) fields.push({ name, type });
  return { fields, values: numericValues };
}

function inferFieldType(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'double';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') {
    // ArcGIS date columns arrive as epoch milliseconds; surface them as dates
    // rather than huge integers that would wreck a size ramp.
    if (/^\d{13}$/.test(value.trim()) && Number(value) > 946684800000) return 'date';
    return 'string';
  }
  return 'string';
}

const DEFAULT_LIGHT_LABEL_COLORS = new Set(['#1e293b', '#0f172a', '#000000', '#000']);
const DEFAULT_LIGHT_HALO_COLORS = new Set(['#ffffff', '#fff', '#f8fafc']);

export function buildSymbologyLabelLayer(
  layerId: string,
  config: LayerSymbologyConfig['labelConfig'],
  sourceId: string,
  themeColors?: Pick<VectorThemeConfig, 'labelColor' | 'haloColor' | 'highContrast'>
): LayerProps | null {
  if (!config?.enabled) return null;
  const isDarkOrHighContrast = Boolean(themeColors?.highContrast);
  const rawTextColor = config.textColor?.trim();
  const rawHaloColor = config.haloColor?.trim();
  const resolvedTextColor =
    !rawTextColor || (isDarkOrHighContrast && DEFAULT_LIGHT_LABEL_COLORS.has(rawTextColor.toLowerCase()))
      ? (themeColors?.labelColor ?? rawTextColor ?? '#1e293b')
      : rawTextColor;
  const resolvedHaloColor =
    !rawHaloColor || (isDarkOrHighContrast && DEFAULT_LIGHT_HALO_COLORS.has(rawHaloColor.toLowerCase()))
      ? (themeColors?.haloColor ?? rawHaloColor ?? '#ffffff')
      : rawHaloColor;

  return {
    id: `layer-${layerId}-symbology-label`,
    type: 'symbol',
    source: sourceId,
    minzoom: config.minZoom,
    maxzoom: config.maxZoom,
    layout: {
      'text-field': ['get', config.field],
      'text-font': [config.fontFamily || 'Noto Sans Regular'],
      'text-size': config.fontSize,
      'text-anchor': config.placement === 'point' ? 'center' : config.placement === 'line' ? 'center' : 'center',
      'text-allow-overlap': config.allowOverlap,
    } as any,
    paint: {
      'text-color': resolvedTextColor,
      'text-halo-color': resolvedHaloColor,
      'text-halo-width': config.haloWidth,
    } as any,
  };
}

export const ActiveVectorLayer: React.FC<{
  layerId: string;
  opacity?: number;
  useVectorTiles?: boolean;
  themeConfig?: Partial<Pick<VectorThemeConfig, 'cadastreColor' | 'cadastreWidth' | 'cadastreOpacity' | 'highContrast' | 'labelColor' | 'haloColor'>>;
  symbologyConfig?: LayerSymbologyConfig;
  onRetry?: () => void;
}> = ({ layerId, opacity = 1, useVectorTiles, themeConfig, symbologyConfig, onRetry }) => {
  const { vectorThemeConfig, isDarkSurface } = useMapTheme();
  const effectiveThemeConfig = useMemo<VectorThemeConfig>(
    () => (themeConfig ? { ...vectorThemeConfig, ...themeConfig } : vectorThemeConfig),
    [themeConfig, vectorThemeConfig]
  );
  const config = useMemo(() => getVectorLayerById(layerId), [layerId]);
  const publishFields = useLayerSymbologyStore((state) => state.publishFields);

  // Rights gate: a user-configured renderer re-classifies the publisher's data,
  // which restricted terms do not permit. The layer still renders its published
  // palette; only the re-styling is withheld, and the reason is logged once per
  // layer so the map team can chase written permission rather than wonder why a
  // config silently had no effect.
  const symbologyAllowed = useMemo(() => {
    if (symbologyAllowedForLayer(layerId)) return true;
    if (symbologyConfig) {
      const rights = layerDataRights(layerId);
      console.warn(
        `[ActiveVectorLayer] layer "${layerId}" is ${rights === 'restricted' ? 'rights-restricted' : 'of unverified rights'}; ` +
        'a configured renderer would re-classify the publisher\'s data, so the published palette is used instead. ' +
        'Record rights in mapLayerRegistry to enable configurable symbology.'
      );
    }
    return false;
  }, [layerId, symbologyConfig]);
  const effectiveSymbology = symbologyAllowed ? symbologyConfig : undefined;

  const { user, isAuthReady } = useAuth();
  const isGuestSession = !isAuthReady || !user;
  const isCadastreLayer = layerId === 'erf_boundaries' || layerId.includes('cadastre');

  // Determine whether this layer has server-side vector tile support
  const isTileCapable = useMemo(() => {
    return TILE_CAPABLE_LAYERS.has(layerId) || layerId.includes('cadastre');
  }, [layerId]);

  const [vectorTileFailed, setVectorTileFailed] = useState(false);

  // If useVectorTiles prop is explicitly provided, respect it unless streaming failed.
  // Guest sessions never hit auth-gated /api/tiles endpoints for non-cadastre layers.
  const effectiveUseVectorTiles = useMemo(() => {
    if (vectorTileFailed) return false;
    if (!isCadastreLayer && isGuestSession) return false;
    if (typeof useVectorTiles === 'boolean') return useVectorTiles;
    return isTileCapable;
  }, [vectorTileFailed, isCadastreLayer, isGuestSession, useVectorTiles, isTileCapable]);

  // PBI-051 + overzooming: cadastral base layer renders from the public PMTiles
  // archive via the globally-registered pmtiles:// protocol across all zoom
  // levels (13–22) for BOTH guest and authenticated sessions using native
  // MapLibre overzooming above pmtilesMaxZoom. Dynamic tenant property overlays
  // load separately from pre-built Azure Blob artifacts.
  const { spec: pmtilesSpec, descriptor } = useCadastralPmtilesSource();
  const pmtilesAvailable = Boolean(
    pmtilesSpec?.kind === 'pmtiles' && isCadastreLayer,
  );
  const pmtilesMaxZoom = pmtilesSpec?.kind === 'pmtiles' ? pmtilesSpec.maxzoom : 15;

  const mapRef = useMap();

  const { usePmtilesSource, useLegacyTileSource, useTenantOverlay } = useMemo(
    () =>
      resolveCadastreTileStrategy({
        isCadastreLayer,
        isGuestSession,
        effectiveUseVectorTiles,
        pmtilesAvailable,
      }),
    [isCadastreLayer, isGuestSession, effectiveUseVectorTiles, pmtilesAvailable],
  );

  const { spec: tenantOverlaySpec } = useTenantOverlaySource({
    enabled: useTenantOverlay,
    user: user ?? null,
  });

  useEffect(() => {
    const mapInstance = mapRef.current?.getMap?.();
    if (!mapInstance) return;
    const expectedSourceId = `src-${layerId}`;
    const handleMapError = (evt: { sourceId?: string; error?: { status?: number } }) => {
      const status = evt?.error?.status;
      if (evt?.sourceId === expectedSourceId && (status === 401 || status === 403)) {
        setVectorTileFailed(true);
      }
    };
    mapInstance.on('error', handleMapError as never);
    return () => {
      mapInstance.off('error', handleMapError as never);
    };
  }, [mapRef, layerId]);

  const archiveAgeText = useMemo(() => {
    const retrievedAt = (descriptor as { sourceRetrievedAt?: string } | null)?.sourceRetrievedAt;
    return retrievedAt ? `Cadastral data as of ${retrievedAt.slice(0, 10)}` : null;
  }, [descriptor]);

  const { data, loading, error } = useVectorLayer(config, !effectiveUseVectorTiles);
  const { validationResult, validate } = useVectorSchemaValidation();

  // Listen for automated or external fallback events
  useEffect(() => {
    const handleTileFallback = (event: Event) => {
      const customEvent = event as CustomEvent<{ layerId?: string }>;
      if (customEvent.detail?.layerId === layerId) {
        console.warn(`[ActiveVectorLayer] Falling back to GeoJSON for layer ${layerId}`);
        setVectorTileFailed(true);
      }
    };
    window.addEventListener('capewise-vector-tile-fallback', handleTileFallback);
    return () => window.removeEventListener('capewise-vector-tile-fallback', handleTileFallback);
  }, [layerId]);

  useEffect(() => {
    if (effectiveUseVectorTiles || !data?.features?.length) return;
    // Defer the whole-collection schema pass off the commit: its result only feeds
    // diagnostics (window.vectorActiveLayersDiagnostics + console.warn), never rendering.
    const run = () => validate(data.features, layerId);
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(run, 200);
    return () => clearTimeout(timer);
  }, [data, validate, effectiveUseVectorTiles, layerId]);

  // Publish this layer's discovered attribute schema and numeric sample values so the
  // SymbologyPanel can offer real fields and classificationService can compute real
  // classes. Also idle-budgeted: it is an O(features) pass whose only consumer is the
  // editor dialog, never the paint path.
  useEffect(() => {
    if (effectiveUseVectorTiles || !data?.features?.length) return;
    const run = () => {
      const { fields, values } = describeAttributes(data.features);
      publishFields(layerId, fields, values);
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(run, 200);
    return () => clearTimeout(timer);
  }, [data, effectiveUseVectorTiles, layerId, publishFields]);

  const validFeatures = useMemo(() => {
    if (!data?.features) return [];
    return data.features.filter((f: any) => {
      // Must have valid geometry
      if (!f.geometry || !f.geometry.coordinates) return false;

      // Remove ArcGIS placeholder/extent footprint square
      if (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') {
         const coords = f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates[0];
         if (coords?.[0] && coords[0].length === 5) {
            const ring = coords[0];
            const [p1, p2, p3, p4] = ring;
            // Check if it's an axis-aligned rectangle (often used as an extent placeholder)
            const isRect = 
               (p1[0] === p2[0] && p2[1] === p3[1] && p3[0] === p4[0] && p4[1] === p1[1]) ||
               (p1[1] === p2[1] && p2[0] === p3[0] && p3[1] === p4[1] && p4[0] === p1[0]);
            
            if (isRect) {
               const width = Math.abs(p1[0] - p3[0]);
               const height = Math.abs(p1[1] - p3[1]);
               // If it's larger than a typical building or parcel, it's a placeholder
               if (width > 0.01 && height > 0.01) {
                   return false;
               }
            }
         }
      }

      // Keep geometry-valid features even when attributes are sparse: cadastre outlines
      // must render from geometry alone. Placeholder rectangles already removed above.
      // Previously dropped features with only OBJECTID/Shape_* attrs, hiding valid parcels.
      return true;
    });
  }, [data]);

  const thematicFill = useMemo(() => {
    if (layerId === 'cct-udz-boundary' || layerId === 'udz') {
      return [
        'match',
        ['get', 'id'],
        'udz-cct-inner-city', '#7c3aed',
        'udz-cct-woodstock-saltriver', '#9333ea',
        'udz-cct-voortrekker-bellville', '#a855f7',
        config?.color || '#8b5cf6'
      ] as any;
    }
    if (THEMATIC_LAYER_IDS.has(layerId)) return buildZoningFillExpression(config?.color || '#3b82f6') as any;
    if (LAND_USE_TIER_IDS.has(layerId)) return config?.color || '#3b82f6';
    return null;
  }, [layerId, config?.color]);
  const isCadastre = layerId === 'erf_boundaries' || layerId.includes('cadastre');
  const isThematic = THEMATIC_LAYER_IDS.has(layerId) || layerId === 'cct-udz-boundary' || layerId === 'udz';
  const effectiveFillOpacity = useMemo(() => {
    if (isCadastre) return ZONING_OPACITY.cadastreFill * opacity;
    if (isThematic) return Math.min(ZONING_OPACITY.fill, ZONING_OPACITY.fillMaxWithSlider) * opacity;
    const base = (config as any)?.fillOpacity ?? 0.35;
    return Math.min(base, ZONING_OPACITY.fillMaxWithSlider) * opacity;
  }, [isCadastre, isThematic, config, opacity]);
  const thematicOutline = useMemo(() => {
    if (layerId === 'cct-udz-boundary' || layerId === 'udz') {
      return '#7c3aed';
    }
    return buildZoningOutlineExpression(Boolean(effectiveThemeConfig.highContrast || isDarkSurface));
  }, [layerId, effectiveThemeConfig.highContrast, isDarkSurface]);

  const symbologyLabelLayer = useMemo(
    () =>
      effectiveSymbology?.labelConfig
        ? buildSymbologyLabelLayer(
            layerId,
            effectiveSymbology.labelConfig,
            `src-${layerId}`,
            effectiveThemeConfig
          )
        : null,
    [effectiveSymbology?.labelConfig, layerId, effectiveThemeConfig]
  );

  // Symbology-driven paint overrides (when a symbology config is active for this layer)
  const effectiveSymbologyFillPaint = useMemo(() => {
    if (!effectiveSymbology) return null;
    const fallback = config.color || '#3b82f6';
    switch (effectiveSymbology.rendererType) {
      case 'unique_values':
        return { 'fill-color': buildUniqueValuesFillExpression(effectiveSymbology.uniqueValueConfig, fallback) };
      case 'graduated_colours': {
        const gc = effectiveSymbology.graduatedColoursConfig;
        const colours = gc ? getSchemeColours(gc.colourScheme, gc.classCount) : [fallback];
        return { 'fill-color': buildGraduatedColoursFillExpression(gc, colours, fallback) };
      }
      case 'single_symbol':
        return { 'fill-color': effectiveSymbology.uniqueValueConfig?.colourScheme || fallback };
      default:
        return null;
    }
  }, [effectiveSymbology, config.color]);

  const effectiveSymbologyCirclePaint = useMemo(() => {
    if (!effectiveSymbology) return null;
    switch (effectiveSymbology.rendererType) {
      case 'graduated_symbols': {
        const gs = effectiveSymbology.graduatedSymbolsConfig;
        const colours = gs ? getSchemeColours(gs.colourScheme, gs.classCount) : ['#0e98d9'];
        return buildGraduatedSymbolsCirclePaint(gs, colours);
      }
      case 'proportional_symbols':
        return buildProportionalSymbolsCirclePaint(effectiveSymbology.proportionalSymbolsConfig);
      case 'single_symbol':
        return {
          'circle-color': effectiveSymbology.uniqueValueConfig?.colourScheme || '#0e98d9',
          'circle-radius': 6,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#ffffff',
          'circle-opacity': 0.85,
        };
      default:
        return null;
    }
  }, [effectiveSymbology]);

  // Assign deterministic layer-scoped IDs to untagged features (cloning the wrapper
  // without mutating raw payloads). Layer-scoped IDs do not deduplicate identical
  // untagged geometries across two different layers.
  const processedData = useMemo(() => ({
    ...data,
    features: assignLayerIngestionIds(layerId, validFeatures),
  }), [data, layerId, validFeatures]);

  useEffect(() => {
    setActiveVectorLayerData(layerId, processedData as GeoJSON.FeatureCollection);
    return () => {
      deleteActiveVectorLayerData(layerId);
    };
  }, [processedData, layerId]);

  useEffect(() => {
    const w = window as any;
    if (!w.vectorActiveLayersDiagnostics) {
      w.vectorActiveLayersDiagnostics = {};
    }
    if (validationResult) {
      w.vectorActiveLayersDiagnostics[layerId] = validationResult;
      window.dispatchEvent(new CustomEvent('vector-layer-schema-diagnostics', {
        detail: { layerId, validationResult }
      }));
      if (!validationResult.isValid) {
        console.warn(`[ActiveVectorLayer] Schema missing fields for layer ${layerId}:`, validationResult.missingFields);
      }
    }
    return () => {
      if (w.vectorActiveLayersDiagnostics) {
        delete w.vectorActiveLayersDiagnostics[layerId];
      }
    };
  }, [validationResult, layerId]);

  const isPolygon = validFeatures[0]?.geometry?.type?.includes('Polygon');

  if (!config) return null;

  if (error) {
    return (
      <div
        role="alert"
        className="pointer-events-auto absolute top-14 left-1/2 z-[var(--z-tool-strip,30)] flex max-w-sm -translate-x-1/2 items-center gap-2 rounded-xl border border-state-error/20 bg-elevated px-3.5 py-2 shadow-xl"
      >
        <AlertCircle className="h-5 w-5 shrink-0 text-state-error" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg-secondary">
          Failed to load {config.name}: {error}
        </span>
        {onRetry && (
          <button
            onClick={onRetry}
            className="min-h-6 inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-default bg-elevated px-2 py-1 text-[11px] font-semibold text-fg-secondary hover:bg-muted"
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        )}
      </div>
    );
  }

  if (usePmtilesSource && pmtilesSpec && pmtilesSpec.kind === 'pmtiles') {
    return (
      <>
        <Source
          id={`src-${layerId}`}
          type="vector"
          url={pmtilesSpec.url}
          attribution={pmtilesSpec.attribution}
          minzoom={pmtilesSpec.minzoom}
          maxzoom={pmtilesMaxZoom}
        >
          <Layer
            id={`layer-${layerId}-fill`}
            type="fill"
            source-layer="properties"
            paint={{
              'fill-color': effectiveSymbologyFillPaint?.['fill-color'] ?? (isCadastre ? 'transparent' : (config.color || 'transparent')),
              'fill-opacity': effectiveFillOpacity,
              'fill-opacity-transition': { duration: 300 },
              'fill-outline-color': isCadastre ? effectiveThemeConfig.cadastreColor : (config.outlineColor || config.color),
            }}
          />
          {(config.outlineWidth || effectiveThemeConfig) && (
            <Layer
              id={`layer-${layerId}-line`}
              type="line"
              source-layer="properties"
              paint={{
                'line-color': isCadastre ? effectiveThemeConfig.cadastreColor : (config.outlineColor || config.color),
                'line-width': isCadastre ? effectiveThemeConfig.cadastreWidth : (config.outlineWidth || 1),
                'line-opacity': isCadastre ? effectiveThemeConfig.cadastreOpacity * opacity : opacity,
                'line-opacity-transition': { duration: 300 },
              } as any}
            />
          )}
        </Source>
        {useTenantOverlay && tenantOverlaySpec && (
          <Source
            id={`src-${layerId}-tenant-overlay`}
            type="geojson"
            data={tenantOverlaySpec.artifactUrl}
          >
            <Layer
              id={`layer-${layerId}-tenant-overlay-fill`}
              type="fill"
              filter={['==', ['geometry-type'], 'Polygon']}
              paint={{
                'fill-color': '#0e98d9',
                'fill-opacity': Math.min(0.22, opacity * 0.25),
                'fill-outline-color': '#0e98d9',
              }}
            />
            <Layer
              id={`layer-${layerId}-tenant-overlay-line`}
              type="line"
              filter={['==', ['geometry-type'], 'Polygon']}
              paint={{
                'line-color': '#0e98d9',
                'line-width': 2,
                'line-opacity': opacity,
              }}
            />
            <Layer
              id={`layer-${layerId}-tenant-overlay-point`}
              type="circle"
              filter={['==', ['geometry-type'], 'Point']}
              paint={{
                'circle-color': '#0e98d9',
                'circle-radius': 5,
                'circle-stroke-width': 1.5,
                'circle-stroke-color': '#f8fafc',
                'circle-opacity': opacity,
              }}
            />
          </Source>
        )}
        {archiveAgeText && (
          <div
            className="absolute bottom-2 left-2 z-[var(--z-tool-strip,30)] text-xs font-medium bg-elevated px-2 py-1.5 rounded border border-border-default shadow-sm"
          >
            {archiveAgeText}
          </div>
        )}
      </>
    );
  }

  if (useLegacyTileSource) {
    const sourceLayer = (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? 'properties' : layerId;
    return (
      <Source
        id={`src-${layerId}`}
        type="vector"
        tiles={[resolveApiUrl(`/api/tiles/${sourceLayer}/{z}/{x}/{y}.pbf`)]}
        minzoom={config.minzoom}
        maxzoom={config.maxzoom}
      >
        <Layer
          id={`layer-${layerId}-fill`}
          type="fill"
          source-layer={sourceLayer}
          paint={{
            'fill-color': effectiveSymbologyFillPaint?.['fill-color'] ?? (isThematic
              ? (thematicFill as any)
              : (isCadastre ? 'transparent' : (config.color || 'transparent'))),
            'fill-opacity': effectiveFillOpacity,
            'fill-opacity-transition': { duration: 300 },
            'fill-outline-color': isThematic ? thematicOutline : (isCadastre ? effectiveThemeConfig.cadastreColor : (config.outlineColor || config.color)),
          }}
        />
        {(config.outlineWidth || effectiveThemeConfig) && (
          <Layer
            id={`layer-${layerId}-line`}
            type="line"
            source-layer={sourceLayer}
            paint={{
              'line-color': isCadastre ? effectiveThemeConfig.cadastreColor : (config.outlineColor || config.color),
              'line-width': isCadastre ? effectiveThemeConfig.cadastreWidth : (config.outlineWidth || 1),
              'line-opacity': isCadastre ? effectiveThemeConfig.cadastreOpacity * opacity : opacity,
              'line-opacity-transition': { duration: 300 },
            } as any}
          />
        )}
      </Source>
    );
  }

  if (!validFeatures || validFeatures.length === 0) {
    return null;
  }

  return (
    <>
      {isPolygon ? (
        <Source id={`src-${layerId}`} type="geojson" data={processedData}>
          <Layer
            id={`layer-${layerId}-fill`}
            type="fill"
            minzoom={config.minzoom}
            maxzoom={config.maxzoom}
            paint={{
              'fill-color': effectiveSymbologyFillPaint?.['fill-color'] ?? (isThematic
                ? (thematicFill as any)
                : (isCadastre ? 'transparent' : (config.color || 'transparent'))),
              'fill-opacity': effectiveFillOpacity,
              'fill-opacity-transition': { duration: 300 },
              'fill-outline-color': isThematic
                ? thematicOutline
                : (isCadastre ? effectiveThemeConfig.cadastreColor : (config.outlineColor || config.color)),
            }}
          />
          {(config.outlineWidth || effectiveThemeConfig) && (
             <Layer
                id={`layer-${layerId}-line`}
                type="line"
                minzoom={config.minzoom}
                maxzoom={config.maxzoom}
                paint={{
                   'line-color': isCadastre ? effectiveThemeConfig.cadastreColor : (config.outlineColor || config.color),
                   'line-width': isCadastre ? effectiveThemeConfig.cadastreWidth : (config.outlineWidth || 1),
                   'line-opacity': isCadastre ? effectiveThemeConfig.cadastreOpacity * opacity : opacity,
                   'line-opacity-transition': { duration: 300 }
                } as any}
             />
          )}
          {symbologyLabelLayer && <Layer {...symbologyLabelLayer} />}
        </Source>
      ) : (
        <Source 
          id={`src-${layerId}`} 
          type="geojson" 
          data={processedData}
          cluster={true}
          clusterMaxZoom={14}
          clusterRadius={50}
        >
          <Layer 
            id={`layer-${layerId}-lines`} 
            type="line" 
            minzoom={config.minzoom}
            maxzoom={config.maxzoom}
            filter={['==', ['get', 'isOverrideLine'], true]}
            paint={{
              'line-color': '#f59e0b', // amber-500
              'line-width': 2,
              'line-dasharray': [2, 2]
            }} 
          />
          <Layer
            id={`layer-${layerId}-clusters`}
            type="circle"
            source={`src-${layerId}`}
            filter={['has', 'point_count']}
            paint={{
              ...(effectiveSymbologyCirclePaint ?? {
                'circle-color': [
                  'step',
                  ['get', 'point_count'],
                  config.color || '#3b82f6',
                  100, 
                  '#4F46E5', 
                  750,
                  '#312E81'
                ],
                'circle-radius': [
                  'step',
                  ['get', 'point_count'],
                  20,
                  100,
                  30,
                  750,
                  40
                ],
                'circle-stroke-width': effectiveThemeConfig.highContrast ? 4 : 3,
                'circle-stroke-color': '#ffffff',
                'circle-opacity': 0.9,
                'circle-stroke-opacity': 1,
                'circle-opacity-transition': { duration: 300 }
              })
            } as any}
          />
          <Layer
            id={`layer-${layerId}-cluster-count`}
            type="symbol"
            source={`src-${layerId}`}
            filter={['has', 'point_count']}
            layout={{
              'text-field': '{point_count_abbreviated}',
              'text-font': ['Noto Sans Bold'],
              'text-size': 12
            }}
            paint={{
              'text-color': '#ffffff'
            }}
          />
          <Layer
            id={`layer-${layerId}-unclustered-point`}
            type="circle"
            source={`src-${layerId}`}
            filter={['!', ['has', 'point_count']]}
            paint={{
              ...(effectiveSymbologyCirclePaint ?? {
                'circle-color': effectiveThemeConfig.cadastreColor || '#6366f1',
                'circle-radius': 8,
                'circle-stroke-width': 2,
                'circle-stroke-color': '#fff',
                'circle-opacity': 1
              })
            } as any}
          />
          <Layer 
            id={`layer-${layerId}`} 
            type="circle" 
            minzoom={config.minzoom}
            maxzoom={config.maxzoom}
            filter={['all', ['!', ['has', 'point_count']], ['!=', ['get', 'isOverrideLine'], true]]}
            paint={{
              ...(effectiveSymbologyCirclePaint ?? {
                'circle-color': [
                  'case',
                  ['==', ['get', 'isGhostPoint'], true], '#9ca3af',
                  ['==', ['get', 'isVerified'], true], '#10b981',
                  config.color || '#3b82f6'
                ],
                'circle-radius': [
                  'case',
                  ['==', ['get', 'isGhostPoint'], true], 3,
                  ['==', ['get', 'isVerified'], true], 6,
                  5
                ],
                'circle-stroke-width': 1,
                'circle-stroke-color': '#ffffff',
                'circle-opacity': [
                  'case',
                  ['==', ['get', 'isGhostPoint'], true], opacity * 0.5,
                  opacity
                ],
                'circle-opacity-transition': { duration: 300 }
              })
            } as any} 
          />
          {symbologyLabelLayer && <Layer {...symbologyLabelLayer} />}
        </Source>
      )}
    </>
  );
};
