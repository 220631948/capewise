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
 *   - 2026-12-24: Cached Intl.Collator, pre-extracted sort keys, collapsed
 *     buildAttributeColumns to a single pass, and avoided per-row search
 *     normalization and Object.values allocations.
 * ============================================================
 */

import type { FieldType } from '@/services/attributeQueryService';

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

/** Shared numeric-aware, case-insensitive collator reused across sorts. */
const SORT_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function inferValueType(value: unknown): FieldType {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'string';
  return 'unknown';
}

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
 * thousands of DOM cells. Geometry is never a column. Discovers keys and
 * infers each column's first non-null FieldType in a single pass.
 */
export function buildAttributeColumns(
  features: GeoJSON.Feature[],
  maxColumns = 40
): AttributeColumn[] {
  if (maxColumns <= 0) return [];
  const columnTypes = new Map<string, FieldType>();
  const unresolved = new Set<string>();

  for (const feature of features) {
    const props = feature.properties as Record<string, unknown> | null | undefined;
    if (!props) continue;

    if (columnTypes.size < maxColumns) {
      for (const key in props) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
        if (key.startsWith('__')) continue;

        const existing = columnTypes.get(key);
        if (existing === undefined) {
          if (columnTypes.size >= maxColumns) continue;
          const inferred = inferValueType(props[key]);
          columnTypes.set(key, inferred);
          if (inferred === 'unknown') unresolved.add(key);
        } else if (existing === 'unknown') {
          const inferred = inferValueType(props[key]);
          if (inferred !== 'unknown') {
            columnTypes.set(key, inferred);
            unresolved.delete(key);
          }
        }
      }
      if (columnTypes.size >= maxColumns && unresolved.size === 0) break;
    } else {
      if (unresolved.size === 0) break;
      for (const key of unresolved) {
        const inferred = inferValueType(props[key]);
        if (inferred !== 'unknown') {
          columnTypes.set(key, inferred);
          unresolved.delete(key);
        }
      }
      if (unresolved.size === 0) break;
    }
  }

  const columns: AttributeColumn[] = [];
  for (const [name, type] of columnTypes) {
    columns.push({ name, type });
  }
  return columns;
}

function matchesSearchNeedle(feature: GeoJSON.Feature, needle: string): boolean {
  const props = feature.properties as Record<string, unknown> | null | undefined;
  if (!props) return false;
  for (const key in props) {
    if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
    const value = props[key];
    if (value === null || value === undefined) continue;
    if (typeof value === 'string') {
      if (value.toLowerCase().includes(needle)) return true;
    } else if (String(value).toLowerCase().includes(needle)) {
      return true;
    }
  }
  return false;
}

export function filterFeatures(
  features: GeoJSON.Feature[],
  options: AttributeFilterOptions = {}
): GeoJSON.Feature[] {
  const needle = options.search ? options.search.trim().toLowerCase() : '';
  const hasSearch = needle.length > 0;
  const scope = options.scopeSuburbs;
  const hasScope = !!scope && scope.size > 0;
  const scopeNames = hasScope
    ? new Set(Array.from(scope as ReadonlySet<string>).map((name) => name.trim().toLowerCase()))
    : null;

  if (!hasSearch && !scopeNames) return features.slice();

  return features.filter((feature) => {
    if (scopeNames) {
      const suburb = getFeatureSuburb(feature);
      if (!suburb || !scopeNames.has(suburb.toLowerCase())) return false;
    }
    if (hasSearch && !matchesSearchNeedle(feature, needle)) return false;
    return true;
  });
}

function sortValue(feature: GeoJSON.Feature, field: string): unknown {
  const props = feature.properties as Record<string, unknown> | null | undefined;
  return props ? props[field] : undefined;
}

/**
 * Stable sort by one property. Numbers compare numerically, strings with
 * a shared numeric-aware Intl.Collator, booleans false<true; null/undefined
 * and empty strings always sort last.
 */
export function sortFeatures(
  features: GeoJSON.Feature[],
  field: string,
  direction: SortDirection,
  fieldType: FieldType = 'string'
): GeoJSON.Feature[] {
  if (features.length <= 1) return features.slice();

  const sign = direction === 'asc' ? 1 : -1;

  if (fieldType === 'number' || fieldType === 'boolean') {
    const isNumber = fieldType === 'number';
    const entries = features.map((feature, index) => {
      const raw = sortValue(feature, field);
      const isNull = raw === null || raw === undefined || raw === '';
      const key = isNull ? 0 : isNumber ? Number(raw) : raw ? 1 : 0;
      return { feature, index, isNull, key };
    });

    entries.sort((a, b) => {
      if (a.isNull) return b.isNull ? a.index - b.index : 1;
      if (b.isNull) return -1;
      const result = a.key - b.key;
      if (result === 0) return a.index - b.index;
      return result * sign;
    });

    return entries.map((entry) => entry.feature);
  }

  const entries = features.map((feature, index) => {
    const raw = sortValue(feature, field);
    const isNull = raw === null || raw === undefined || raw === '';
    const key = isNull ? '' : typeof raw === 'string' ? raw : String(raw);
    return { feature, index, isNull, key };
  });

  entries.sort((a, b) => {
    if (a.isNull) return b.isNull ? a.index - b.index : 1;
    if (b.isNull) return -1;
    const result = SORT_COLLATOR.compare(a.key, b.key);
    if (result === 0) return a.index - b.index;
    return result * sign;
  });

  return entries.map((entry) => entry.feature);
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
