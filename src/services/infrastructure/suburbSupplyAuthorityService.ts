/**
 * ============================================================
 * FILE: src/services/infrastructure/suburbSupplyAuthorityService.ts
 * PURPOSE:
 *   Browser helper resolving a Cape Town suburb's dominant electricity supply
 *   authority ('CCT' | 'ESKOM' | 'MIXED' | 'UNKNOWN') from CoCT Open Data
 *   Portal layer ODP_SPLIT_1/FeatureServer/3 and serving substations from
 *   ODP_SPLIT_12/FeatureServer/37 and ODP_SPLIT_12/FeatureServer/36 via /api/proxy.
 *
 * RESPONSIBILITIES:
 *   - Look up the suburb geometry envelope from Valuations_Suburbs.
 *   - Query ODP_SPLIT_1/FeatureServer/3 with returnGeometry=false to aggregate
 *     intersecting SUPPLY_AUTHORITY polygons into CCT, ESKOM, MIXED, or UNKNOWN.
 *   - Query ODP_SPLIT_12/FeatureServer/37 (distribution) and
 *     ODP_SPLIT_12/FeatureServer/36 (transmission) to list serving substations
 *     intersecting the suburb envelope.
 *   - Fail closed to authority: 'UNKNOWN' on any upstream error or timeout.
 *
 * ARCHITECTURE ROLE:
 *   Client service consumed by BillingExplorerPage Geographic Scope section.
 *
 * KEY ELEMENTS:
 *   - SuburbSupplyAuthoritySummary
 *   - querySuburbSupplyAuthority()
 *
 * DEPENDENCIES:
 *   - ../../config/cctOpenDataConfig
 *   - ../../registry/gisEndpoints
 *   - ../../types/gridCapacity
 *   - ./wheelingEligibilityService
 *
 * DATA FLOW:
 *   Input: suburb name string
 *   Output: SuburbSupplyAuthoritySummary (authority + mapped substation names)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for suburb billing supply-authority context.
 *
 * AI AGENT NOTES:
 *   - All browser requests to ArcGIS endpoints route through /api/proxy.
 *   - Never throw on upstream outage; always fail closed to UNKNOWN.
 * ============================================================
 */

import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';
import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';
import type { SuburbSupplyAuthority } from '@/types/gridCapacity';
import { summarizeSuburbSupplyAuthorities } from './wheelingEligibilityService';

export interface SuburbSubstationSummary {
  name: string;
  voltageLabel: string | null;
}

export interface SuburbSupplyAuthoritySummary {
  suburb: string;
  authority: SuburbSupplyAuthority;
  substations: SuburbSubstationSummary[];
  verified: boolean;
}

interface EsriEnvelope {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function extractEnvelopeFromGeoJsonGeometry(geometry: unknown): EsriEnvelope | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const g = geometry as { type?: string; coordinates?: unknown; rings?: unknown };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visit = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (
      node.length >= 2 &&
      typeof node[0] === 'number' &&
      typeof node[1] === 'number' &&
      Number.isFinite(node[0]) &&
      Number.isFinite(node[1])
    ) {
      const [lng, lat] = node;
      if (lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90) {
        if (lng < minX) minX = lng;
        if (lng > maxX) maxX = lng;
        if (lat < minY) minY = lat;
        if (lat > maxY) maxY = lat;
      }
      return;
    }
    for (const child of node) {
      visit(child);
    }
  };

  if (g.coordinates) visit(g.coordinates);
  if (g.rings) visit(g.rings);

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { xmin: minX, ymin: minY, xmax: maxX, ymax: maxY };
}

async function fetchProxiedJson(
  upstreamUrl: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const proxyUrl = `/api/proxy?url=${encodeURIComponent(upstreamUrl)}`;
  const res = await fetchImpl(proxyUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) return null;
  const json = (await res.json()) as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || 'error' in json) return null;
  return json;
}

function extractSubstationNames(features: unknown[]): SuburbSubstationSummary[] {
  const seen = new Set<string>();
  const out: SuburbSubstationSummary[] = [];

  for (const item of features) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as { attributes?: Record<string, unknown>; properties?: Record<string, unknown> };
    const attrs = raw.attributes ?? raw.properties ?? {};
    const nameCandidate =
      attrs.SUBSTATION_NAME ??
      attrs.SUB_NAME ??
      attrs.NAME ??
      attrs.Substation ??
      attrs.MAINSUBSTATION ??
      attrs.LABEL;
    if (typeof nameCandidate !== 'string' || !nameCandidate.trim()) continue;
    const name = nameCandidate.trim();
    const key = name.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const rawVoltage = attrs.VOLTAGE ?? attrs.Voltage_kV ?? attrs.VOLTAGE_KV;
    const voltageLabel =
      typeof rawVoltage === 'number' && Number.isFinite(rawVoltage)
        ? `${rawVoltage} kV`
        : typeof rawVoltage === 'string' && rawVoltage.trim()
          ? rawVoltage.trim()
          : null;

    out.push({ name, voltageLabel });
    if (out.length >= 5) break;
  }

  return out;
}

/**
 * Resolves a Cape Town suburb's electricity supply authority ('CCT' | 'ESKOM' |
 * 'MIXED' | 'UNKNOWN') and mapped substations. Fails closed to 'UNKNOWN' when
 * upstream layers are unreachable or return no intersecting polygons.
 */
export async function querySuburbSupplyAuthority(
  suburb: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<SuburbSupplyAuthoritySummary> {
  const trimmed = suburb.trim();
  const fallback: SuburbSupplyAuthoritySummary = {
    suburb: trimmed,
    authority: 'UNKNOWN',
    substations: [],
    verified: false,
  };
  if (!trimmed) return fallback;

  const fetchImpl = options?.fetchImpl ?? fetch;

  try {
    const whereClause = `UPPER(OFFICIAL_SUBURB)='${escapeSqlLiteral(trimmed.toUpperCase())}'`;
    const suburbGeomParams = new URLSearchParams({
      where: whereClause,
      outFields: 'OFFICIAL_SUBURB',
      returnGeometry: 'true',
      outSR: '4326',
      f: 'geojson',
    });
    const suburbUrl = `${CCT_OPEN_DATA_CONFIG.valuationSuburbsEndpoint}/query?${suburbGeomParams.toString()}`;
    const suburbJson = await fetchProxiedJson(suburbUrl, fetchImpl, options?.signal);
    const suburbFeatures = Array.isArray(suburbJson?.features) ? suburbJson.features : [];
    const firstFeature = suburbFeatures[0] as { geometry?: unknown } | undefined;
    const envelope = extractEnvelopeFromGeoJsonGeometry(firstFeature?.geometry);
    if (!envelope) return fallback;

    const envelopeStr = `${envelope.xmin},${envelope.ymin},${envelope.xmax},${envelope.ymax}`;

    const saParams = new URLSearchParams({
      where: '1=1',
      geometry: envelopeStr,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      returnGeometry: 'false',
      outFields: 'OBJECTID,SUPPLY_AUTHORITY',
      f: 'json',
    });
    const saUrl = `${COCT_ODP_LAYERS.electricitySupplyAuthority.url}/query?${saParams.toString()}`;

    const dxParams = new URLSearchParams({
      where: '1=1',
      geometry: envelopeStr,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      returnGeometry: 'false',
      outFields: 'OBJECTID,MAINSUBSTATION,VOLTAGE',
      resultRecordCount: '15',
      f: 'json',
    });
    const dxUrl = `${COCT_ODP_LAYERS.electricityDistributionCapacity.url}/query?${dxParams.toString()}`;

    const txParams = new URLSearchParams({
      where: '1=1',
      geometry: envelopeStr,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      returnGeometry: 'false',
      outFields: 'OBJECTID,Substation,Voltage_kV',
      resultRecordCount: '15',
      f: 'json',
    });
    const txUrl = `${COCT_ODP_LAYERS.electricityTransmissionCapacity.url}/query?${txParams.toString()}`;

    const [saJson, dxJson, txJson] = await Promise.all([
      fetchProxiedJson(saUrl, fetchImpl, options?.signal),
      fetchProxiedJson(dxUrl, fetchImpl, options?.signal),
      fetchProxiedJson(txUrl, fetchImpl, options?.signal),
    ]);

    const saFeatures = Array.isArray(saJson?.features) ? saJson.features : [];
    const rawAuthorities = saFeatures.map((f) => {
      const rec = f as { attributes?: Record<string, unknown>; properties?: Record<string, unknown> };
      const attrs = rec?.attributes ?? rec?.properties ?? {};
      return attrs.SUPPLY_AUTHORITY ?? attrs.Supply_Authority ?? attrs.AUTHORITY ?? null;
    });
    const authority = summarizeSuburbSupplyAuthorities(rawAuthorities);

    const dxFeatures = Array.isArray(dxJson?.features) ? dxJson.features : [];
    const txFeatures = Array.isArray(txJson?.features) ? txJson.features : [];
    const substations = extractSubstationNames([...dxFeatures, ...txFeatures]);

    return {
      suburb: trimmed,
      authority,
      substations,
      verified: authority !== 'UNKNOWN',
    };
  } catch {
    return fallback;
  }
}
