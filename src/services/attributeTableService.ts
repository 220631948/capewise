/**
 * ============================================================
 * FILE: src/services/attributeTableService.ts
 * PURPOSE:
 *   Pure data operations for the generic feature attribute table:
 *   column derivation, search filtering, geographic-scope filtering,
 *   sorting, and CSV serialisation. Kept free of React and I/O so the
 *   behaviour is testable without a DOM.
 *
 * RESPONSIBILITIES:
 *   - Build display columns from feature properties
 *   - Filter by free-text search and by active suburb scope
 *   - Sort by a property with numeric/string typing and nulls last
 *   - Serialise rows to RFC 4180 CSV (quotes, commas, newlines escaped)
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by FeatureAttributeTable. Uses the shared
 *   feature-id helper so table rows and map selection agree on identity.
 *
 * CHANGE NOTES:
 *   - 2026-11-13: Created for Phase 4 (Part C.5 attribute table).
 * ============================================================
 */

import type { FieldType } from '@/services/attributeQueryService';
import { inferFieldType } from '@/services/attributeQueryService';

export interface AttributeColumn {
  name: string;
  type: FieldType;
}

export type SortDirection = 'asc' | 'desc';

export interface AttributeFilterOptions {
  /** Case-insensitive text match across all property values. */
  search?: string;
  /** Active suburb scope; empty/undefined = citywide. */
  scopeSuburbs?: ReadonlySet<string>;
}

/** Suburb property names seen across parcel, address, and imported layers. */
const SUBURB_FIELDS = ['SUBURB', 'suburb', 'Suburb', 'SUBURB_NAME'] as const;

export function getFeatureSuburb(feature: GeoJSON.Feature): string | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  for (const field of SUBURB_FIELDS) {
    const value = props[field];
    if (value !== undefined && value !== null && String(value).trim().length > 0) {
      return String(value).trim();
    }
  }
  return null;
}

/**
 * Columns from property keys, capped so a wide imported layer cannot build
 * thousands of DOM cells. Geometry is never a column.
 */
export function buildAttributeColumns(
  features: GeoJSON.Feature[],
  maxColumns = 40
): AttributeColumn[] {
  const names = new Set<string>();
  for (const feature of features) {
    for (const key of Object.keys((feature.properties ?? {}) as Record<string, unknown>)) {
      if (key.startsWith('__')) continue;
      names.add(key);
      if (names.size >= maxColumns) break;
    }
    if (names.size >= maxColumns) break;
  }
  return Array.from(names).map((name) => ({
    name,
    type: inferFieldType(features, name),
  }));
}

function matchesSearch(feature: GeoJSON.Feature, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (needle.length === 0) return true;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return Object.values(props).some((value) => {
    if (value === null || value === undefined) return false;
    return String(value).toLowerCase().includes(needle);
  });
}

export function filterFeatures(
  features: GeoJSON.Feature[],
  options: AttributeFilterOptions = {}
): GeoJSON.Feature[] {
  const scope = options.scopeSuburbs;
  const hasScope = !!scope && scope.size > 0;
  const scopeNames = hasScope
    ? new Set(Array.from(scope as ReadonlySet<string>).map((name) => name.trim().toLowerCase()))
    : null;

  return features.filter((feature) => {
    if (options.search && !matchesSearch(feature, options.search)) return false;
    if (scopeNames) {
      const suburb = getFeatureSuburb(feature);
      if (!suburb || !scopeNames.has(suburb.toLowerCase())) return false;
    }
    return true;
  });
}

function sortValue(feature: GeoJSON.Feature, field: string): unknown {
  return ((feature.properties ?? {}) as Record<string, unknown>)[field];
}

/**
 * Stable sort by one property. Numbers compare numerically, strings with
 * localeCompare, booleans false<true; null/undefined always sort last.
 */
export function sortFeatures(
  features: GeoJSON.Feature[],
  field: string,
  direction: SortDirection,
  fieldType: FieldType = 'string'
): GeoJSON.Feature[] {
  const sign = direction === 'asc' ? 1 : -1;
  return features
    .map((feature, index) => ({ feature, index }))
    .sort((a, b) => {
      const left = sortValue(a.feature, field);
      const right = sortValue(b.feature, field);
      const leftNull = left === null || left === undefined || left === '';
      const rightNull = right === null || right === undefined || right === '';
      if (leftNull && rightNull) return a.index - b.index;
      if (leftNull) return 1;
      if (rightNull) return -1;

      let result: number;
      if (fieldType === 'number') {
        result = Number(left) - Number(right);
      } else if (fieldType === 'boolean') {
        result = Number(Boolean(left)) - Number(Boolean(right));
      } else {
        result = String(left).localeCompare(String(right), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      }
      if (result === 0) return a.index - b.index;
      return result * sign;
    })
    .map((entry) => entry.feature);
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function featuresToCsv(features: GeoJSON.Feature[], columns: AttributeColumn[]): string {
  const header = columns.map((column) => csvCell(column.name)).join(',');
  const rows = features.map((feature) => {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    return columns.map((column) => csvCell(props[column.name])).join(',');
  });
  return [header, ...rows].join('\n');
}
