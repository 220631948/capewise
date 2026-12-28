/**
 * ============================================================
 * FILE: src/utils/suburbAnalyticsExport.ts
 * PURPOSE:
 *   Pure serialization utilities for live Cape Town GV2025 suburb
 *   analytics exports (CSV, JSON, GeoJSON) and BigQuery result CSV
 *   downloads. Embeds City of Cape Town Open Data Portal attribution
 *   and per-record provenanceBadge on every exported item.
 *
 * RESPONSIBILITIES:
 *   - Format SuburbListItem arrays into escaped CSV with per-row provenanceBadge
 *   - Format SuburbListItem arrays + SuburbSummaryResponse into structured JSON
 *   - Format choropleth GeoJSON features into attributed GeoJSON FeatureCollection
 *   - Format BigQuery spatial query rows into downloadable CSV
 *
 * ARCHITECTURE ROLE:
 *   Pure leaf utility consumed by AnalyticsPage.tsx and unit-tested
 *   independently without DOM dependencies.
 *
 * KEY ELEMENTS:
 *   - COCT_DEFAULT_ATTRIBUTION, COCT_DEFAULT_PROVENANCE_BADGE, COCT_DEFAULT_TERMS_URL
 *   - buildSuburbAnalyticsCsv()
 *   - buildSuburbAnalyticsJson()
 *   - buildSuburbAnalyticsGeoJson()
 *   - buildBigQueryResultsCsv()
 *
 * DEPENDENCIES:
 *   - @/types/suburb (SuburbListItem, SuburbSummaryResponse, SuburbChoroplethResponse)
 *
 * DATA FLOW:
 *   Input:  Live GV2025 suburb rows, summary response, or choropleth FeatureCollection
 *   Output: UTF-8 CSV / JSON / GeoJSON strings ready for downloadBlob()
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation replacing static seed CSV export in AnalyticsPage.tsx.
 *
 * AI AGENT NOTES:
 *   - Always preserve provenanceBadge and CoCT attribution on every exported row/feature.
 *   - Keep this file free of DOM or heavy GIS dependencies.
 * ============================================================
 */

import type {
  SuburbChoroplethMetric,
  SuburbChoroplethResponse,
  SuburbListItem,
  SuburbSummaryResponse,
} from '@/types/suburb';

export const COCT_DEFAULT_ATTRIBUTION =
  'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025), provided as-is';

export const COCT_DEFAULT_PROVENANCE_BADGE =
  'CCT Open Data Portal — municipal valuation roll GV2025';

export const COCT_DEFAULT_TERMS_URL =
  'https://www.capetown.gov.za/General/Terms-of-use-open-data';

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  const str = String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildSuburbAnalyticsCsv(
  suburbs: readonly SuburbListItem[],
  sourceAttribution: string = COCT_DEFAULT_ATTRIBUTION,
): string {
  const headers = [
    'suburb',
    'medianValueZar',
    'zarPerSqm',
    'propertyCount',
    'valueChangePct',
    'provenanceBadge',
    'sourceAttribution',
    'termsUrl',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const row of suburbs) {
    lines.push(
      [
        row.suburb,
        row.medianValueZar ?? '',
        row.zarPerSqm ?? '',
        row.propertyCount,
        row.valueChangePct ?? '',
        row.provenanceBadge || COCT_DEFAULT_PROVENANCE_BADGE,
        sourceAttribution,
        COCT_DEFAULT_TERMS_URL,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return lines.join('\n');
}

export interface SuburbAnalyticsJsonExport {
  exportedAt: string;
  attribution: {
    source: string;
    provenanceBadge: string;
    termsUrl: string;
    disclaimer: string;
    commercialClearanceApproved: boolean;
  };
  summary: SuburbSummaryResponse | null;
  suburbCount: number;
  suburbs: Array<
    SuburbListItem & {
      sourceAttribution: string;
    }
  >;
}

export function buildSuburbAnalyticsJson(
  suburbs: readonly SuburbListItem[],
  summary: SuburbSummaryResponse | null,
  sourceAttribution: string = COCT_DEFAULT_ATTRIBUTION,
): string {
  const payload: SuburbAnalyticsJsonExport = {
    exportedAt: new Date().toISOString(),
    attribution: {
      source: summary?.provenance.source ?? sourceAttribution,
      provenanceBadge: summary?.provenance.badge ?? COCT_DEFAULT_PROVENANCE_BADGE,
      termsUrl: summary?.provenance.termsUrl ?? COCT_DEFAULT_TERMS_URL,
      disclaimer:
        'Provided as-is from the published City of Cape Town GV2025 municipal valuation roll.',
      commercialClearanceApproved: summary?.provenance.commercialClearanceApproved ?? false,
    },
    summary,
    suburbCount: suburbs.length,
    suburbs: suburbs.map((row) => ({
      ...row,
      provenanceBadge: row.provenanceBadge || COCT_DEFAULT_PROVENANCE_BADGE,
      sourceAttribution: summary?.provenance.source ?? sourceAttribution,
    })),
  };

  return JSON.stringify(payload, null, 2);
}

export function buildSuburbAnalyticsGeoJson(
  choropleth: SuburbChoroplethResponse,
  filterSuburbNames?: ReadonlySet<string>,
): string {
  const sourceAttribution = choropleth.source || COCT_DEFAULT_ATTRIBUTION;
  const selectedFeatures =
    filterSuburbNames && filterSuburbNames.size > 0
      ? choropleth.features.filter((f) => filterSuburbNames.has(f.properties.suburb))
      : choropleth.features;

  const featureCollection = {
    type: 'FeatureCollection' as const,
    metadata: {
      exportedAt: new Date().toISOString(),
      metric: choropleth.metric as SuburbChoroplethMetric,
      matched: choropleth.matched,
      unmatched: choropleth.unmatched,
      sourceAttribution,
      provenanceBadge: COCT_DEFAULT_PROVENANCE_BADGE,
      termsUrl: COCT_DEFAULT_TERMS_URL,
      commercialClearanceApproved: false,
    },
    features: selectedFeatures.map((feature) => ({
      type: 'Feature' as const,
      properties: {
        ...feature.properties,
        provenanceBadge: feature.properties.provenanceBadge || COCT_DEFAULT_PROVENANCE_BADGE,
        sourceAttribution,
        termsUrl: COCT_DEFAULT_TERMS_URL,
      },
      geometry: feature.geometry,
    })),
  };

  return JSON.stringify(featureCollection, null, 2);
}

export function buildBigQueryResultsCsv(
  rows: readonly Record<string, unknown>[],
  templateId: string,
  simulated: boolean,
): string {
  if (rows.length === 0) {
    return [
      ['templateId', 'mode', 'osm_id', 'name', 'feature_class', 'geom']
        .map(escapeCsvCell)
        .join(','),
    ].join('\n');
  }

  const keySet = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      keySet.add(key);
    }
  }
  const dynamicKeys = [...keySet];
  const headers = ['templateId', 'dataMode', ...dynamicKeys];
  const modeLabel = simulated ? 'sample_preview' : 'live_bigquery';

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(
      [templateId, modeLabel, ...dynamicKeys.map((k) => row[k] ?? '')]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}
