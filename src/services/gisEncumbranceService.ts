/**
 * ============================================================
 * FILE: src/services/gisEncumbranceService.ts
 * PURPOSE:
 *   Live City of Cape Town GIS spatial encumbrance discovery service for
 *   MPRA Section 49(1)(d) ADVERSE_ENCUMBRANCE grounds. Queries official
 *   CoCT open-data overlays (HPOZ, wetlands, floodlines, municipal servitudes)
 *   via /api/proxy using parcel EPSG:4326 [longitude, latitude] coordinates.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [longitude, latitude] contract and reject [0, 0]
 *   - Query CoCT Open Data overlays via /api/proxy and openDataCatalogService
 *   - Tag every hit with datasetId, layerTitle, sourcePortal, and timestamp
 *   - Fail honestly when a layer has no intersection or is unavailable (never
 *     fabricate encumbrances)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ValuationAppealsPage and ValuationAppealStudioDrawer when the
 *   user runs an encumbrance scan for ADVERSE_ENCUMBRANCE objection grounds.
 * ============================================================
 */

import { getOpenDatasetById } from '@/services/openDataCatalogService';
import type {
  GisEncumbranceHit,
  GisEncumbranceLayerStatus,
  GisEncumbranceScanResult,
} from '@/types/valuationAppeal';

export interface EncumbranceOverlayLayerSpec {
  category: 'HPOZ' | 'WETLAND' | 'FLOODLINE' | 'SERVITUDE';
  datasetId: string;
  layerTitle: string;
  sourcePortal: string;
  queryEndpoint: string;
  bufferDegrees: number;
}

const HPOZ_QUERY_ENDPOINT =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query';
const FLOODLINES_QUERY_ENDPOINT =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/11/query';
const SERVITUDES_QUERY_ENDPOINT =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/12/query';

function buildEncumbranceLayerSpecs(): EncumbranceOverlayLayerSpec[] {
  const wetlandsDataset = getOpenDatasetById('cct-wetlands');
  const wetlandsEndpoint = wetlandsDataset
    ? `${wetlandsDataset.serviceUrl}/${wetlandsDataset.layerId}/query`
    : 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Wetlands/FeatureServer/0/query';

  return [
    {
      category: 'HPOZ',
      datasetId: 'cct-odp-hpoz-split3',
      layerTitle: 'Heritage Protection Overlay Zones (HPOZ)',
      sourcePortal: 'City of Cape Town Open Data Portal (ODP_SPLIT_3)',
      queryEndpoint: HPOZ_QUERY_ENDPOINT,
      bufferDegrees: 0.00025,
    },
    {
      category: 'WETLAND',
      datasetId: wetlandsDataset?.id ?? 'cct-wetlands',
      layerTitle: wetlandsDataset?.title ?? 'Wetlands and Aquatic Biodiversity',
      sourcePortal: wetlandsDataset?.sourcePortal ?? 'City of Cape Town ODP',
      queryEndpoint: wetlandsEndpoint,
      bufferDegrees: 0.00045,
    },
    {
      category: 'FLOODLINE',
      datasetId: 'cct-odp-floodlines',
      layerTitle: 'Riverine Floodlines & Floodplain Overlays',
      sourcePortal: 'City of Cape Town Open Data Portal (ODP_SPLIT_2)',
      queryEndpoint: FLOODLINES_QUERY_ENDPOINT,
      bufferDegrees: 0.00035,
    },
    {
      category: 'SERVITUDE',
      datasetId: 'cct-odp-servitudes',
      layerTitle: 'Municipal Servitudes & Stormwater Corridors',
      sourcePortal: 'City of Cape Town Open Data Portal (ODP_SPLIT_1)',
      queryEndpoint: SERVITUDES_QUERY_ENDPOINT,
      bufferDegrees: 0.0002,
    },
  ];
}

function summarizeFeatureAttributes(
  category: EncumbranceOverlayLayerSpec['category'],
  props: Record<string, unknown>
): { summary: string; attributes: Record<string, string | number | boolean | null> } {
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(props)) {
    if (v === null) {
      clean[k] = null;
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = v;
    }
  }

  const pickFirst = (keys: string[]): string | null => {
    for (const k of keys) {
      const val = clean[k];
      if (typeof val === 'string' && val.trim().length > 0) return val.trim();
      if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    }
    return null;
  };

  if (category === 'HPOZ') {
    const name = pickFirst(['HPO_NAME', 'NAME', 'ZONE_NAME', 'SITE_NAME', 'DESIGNATION']);
    const grade = pickFirst(['GRADE', 'NHRA_GRADE', 'STATUS']);
    const summary = name
      ? `Heritage Protection Overlay Zone: ${name}${grade ? ` (${grade})` : ''}`
      : 'Intersects mapped City of Cape Town Heritage Protection Overlay Zone.';
    return { summary, attributes: clean };
  }

  if (category === 'WETLAND') {
    const wType = pickFirst(['WETLAND_TYPE', 'TYPE', 'SYSTEM', 'NAME']);
    const cond = pickFirst(['ECOLOGICAL_CONDITION', 'PES', 'CATCHMENT']);
    const summary = wType
      ? `Mapped Wetland / Aquatic Buffer: ${wType}${cond ? ` (${cond})` : ''}`
      : 'Intersects mapped City of Cape Town wetland or aquatic biodiversity buffer.';
    return { summary, attributes: clean };
  }

  if (category === 'FLOODLINE') {
    const floodType = pickFirst(['FLOOD_TYPE', 'RECURRENCE', 'NAME', 'DESCRIPTION', 'RIVER']);
    const summary = floodType
      ? `Floodline Overlay: ${floodType}`
      : 'Intersects mapped City of Cape Town floodplain or riverine floodline layer.';
    return { summary, attributes: clean };
  }

  const servType = pickFirst(['SERVITUDE_TYPE', 'TYPE', 'DESCRIPTION', 'NAME', 'PURP']);
  const summary = servType
    ? `Municipal Servitude Overlay: ${servType}`
    : 'Intersects mapped City of Cape Town municipal servitude corridor.';
  return { summary, attributes: clean };
}

export interface ScanEncumbrancesOptions {
  fetchImpl?: typeof fetch;
  proxyBasePath?: string;
}

/**
 * Queries live City of Cape Town open-data overlay layers via `/api/proxy`
 * around EPSG:4326 `[longitude, latitude]` coordinates.
 * Rejects Null Island `[0, 0]` explicitly.
 */
export async function scanParcelEncumbrances(
  coordinates: [number, number],
  options: ScanEncumbrancesOptions = {}
): Promise<GisEncumbranceScanResult> {
  if (!Array.isArray(coordinates) || coordinates.length !== 2) {
    const err = new Error('Valid EPSG:4326 [longitude, latitude] coordinates are required.');
    (err as Error & { code?: string }).code = 'INVALID_COORDINATES';
    throw err;
  }

  const [lng, lat] = coordinates;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    const err = new Error('Parcel coordinates must be finite numeric values.');
    (err as Error & { code?: string }).code = 'INVALID_COORDINATES';
    throw err;
  }

  if (Math.abs(lng) < 1e-6 && Math.abs(lat) < 1e-6) {
    const err = new Error('Spatial operations cannot be anchored on Null Island [0,0]');
    (err as Error & { code?: string }).code = 'NULL_ISLAND';
    throw err;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const proxyBasePath = options.proxyBasePath ?? '/api/proxy';
  const scannedAt = new Date().toISOString();
  const specs = buildEncumbranceLayerSpecs();

  const layersChecked: GisEncumbranceLayerStatus[] = [];
  const hits: GisEncumbranceHit[] = [];
  const notices: string[] = [];

  await Promise.all(
    specs.map(async (spec) => {
      const minLng = (lng - spec.bufferDegrees).toFixed(6);
      const minLat = (lat - spec.bufferDegrees).toFixed(6);
      const maxLng = (lng + spec.bufferDegrees).toFixed(6);
      const maxLat = (lat + spec.bufferDegrees).toFixed(6);

      const params = new URLSearchParams({
        where: '1=1',
        geometry: `${minLng},${minLat},${maxLng},${maxLat}`,
        geometryType: 'esriGeometryEnvelope',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
        outFields: '*',
        returnGeometry: 'false',
        outSR: '4326',
        resultRecordCount: '10',
        f: 'json',
      });

      const targetUrl = `${spec.queryEndpoint}?${params.toString()}`;
      const proxyUrl = `${proxyBasePath}?url=${encodeURIComponent(targetUrl)}`;

      try {
        const res = await fetchImpl(proxyUrl);
        if (!res.ok) {
          layersChecked.push({
            category: spec.category,
            layerTitle: spec.layerTitle,
            datasetId: spec.datasetId,
            status: 'UNAVAILABLE',
            hitCount: 0,
            detail: `Overlay endpoint returned HTTP ${res.status}.`,
          });
          notices.push(`${spec.layerTitle} (${spec.datasetId}) could not be verified (HTTP ${res.status}).`);
          return;
        }

        const data = (await res.json()) as {
          error?: { message?: string };
          features?: Array<{ attributes?: Record<string, unknown>; properties?: Record<string, unknown> }>;
        };

        if (data?.error) {
          layersChecked.push({
            category: spec.category,
            layerTitle: spec.layerTitle,
            datasetId: spec.datasetId,
            status: 'UNAVAILABLE',
            hitCount: 0,
            detail: data.error.message || 'Upstream ArcGIS layer returned an error.',
          });
          notices.push(`${spec.layerTitle} (${spec.datasetId}) is currently unavailable from the municipal portal.`);
          return;
        }

        const features = Array.isArray(data?.features) ? data.features : [];
        if (features.length === 0) {
          layersChecked.push({
            category: spec.category,
            layerTitle: spec.layerTitle,
            datasetId: spec.datasetId,
            status: 'NO_INTERSECTION',
            hitCount: 0,
            detail: 'No mapped feature intersects the parcel coordinate envelope.',
          });
          return;
        }

        features.slice(0, 5).forEach((feature, idx) => {
          const props = feature.attributes ?? feature.properties ?? {};
          const { summary, attributes } = summarizeFeatureAttributes(spec.category, props);
          hits.push({
            id: `${spec.datasetId}-${idx + 1}`,
            category: spec.category,
            layerTitle: spec.layerTitle,
            datasetId: spec.datasetId,
            sourcePortal: spec.sourcePortal,
            summary,
            attributes,
            retrievedAt: scannedAt,
          });
        });

        layersChecked.push({
          category: spec.category,
          layerTitle: spec.layerTitle,
          datasetId: spec.datasetId,
          status: 'HIT',
          hitCount: Math.min(features.length, 5),
          detail: `${features.length} mapped overlay feature(s) intersected.`,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Network error';
        layersChecked.push({
          category: spec.category,
          layerTitle: spec.layerTitle,
          datasetId: spec.datasetId,
          status: 'UNAVAILABLE',
          hitCount: 0,
          detail: `Overlay query failed: ${message}`,
        });
        notices.push(`${spec.layerTitle} (${spec.datasetId}) query failed; verify manually against title deed and CoCT GIS.`);
      }
    })
  );

  return {
    coordinates: [lng, lat],
    scannedAt,
    layersChecked,
    hits,
    notices,
  };
}
