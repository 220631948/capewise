/**
 * ============================================================
 * FILE: src/components/map/intersection/IntersectionResultsPanel.tsx
 * PURPOSE:
 *   Presents spatial intersection results for CapeWise — features
 *   intersecting or contained by the drawn buffer / lasso geometry.
 *   Handles point vs polygon vs line via true Turf predicates
 *   (booleanIntersects / booleanPointInPolygon with centroid fallback),
 *   lists grouped results, and surfaces empty/error states with
 *   attribute-table handoff.
 *
 * RESPONSIBILITIES:
 *   - List intersecting features grouped by category/layer with counts
 *   - Show total intersecting count and geometry-type breakdown
 *   - Support row click → flyTo / highlight selection
 *   - Surface empty state (no intersections), error state (invalid buffer
 *     / self-intersecting polygon), and no-results hint
 *   - Provide "Show in table" affordance that opens CadastreDataTableModal
 *   - Respect EPSG:4326 storage, 3857 viewport rendering
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage after buffer or lasso selection. Receives
 *   `results` from useParametricBuffer.intersectingGrouped or
 *   useSpatialSelection + queryIntersectingFeatures. Rendered below the
 *   buffer panel or as a standalone floating card; state reflected in
 *   table via selectedIds / filtered parcels.
 *
 * KEY ELEMENTS:
 *   - IntersectionResultsPanel component
 *   - Props: groupedResults, flatFeatures, bufferPresent, error, overlapPercent/Area/Label
 *   - Helpers: onRowClick, onShowInTable, onClear
 *
 * DEPENDENCIES:
 *   - lucide-react (Layers, MapPin, Search, AlertTriangle, TableIcon, X)
 *   - @/lib/utils cn
 *
 * DATA FLOW:
 *   Input:
 *     groupedResults: SpatialQueryResult[], flatFeatures: unknown[],
 *     bufferFeature present flag, error string.
 *   Output:
 *     UI with counts + breakdown; callbacks to MapPage for selection
 *     flyTo/table handoff.
 *
 * CHANGE NOTES:
 *   - True intersects preferred; centroid fallback only for edge-case
 *     geometries (MultiPolygon with degenerate rings, etc.)
 *   - Point vs polygon vs line noted in row subtitle for analyst clarity
 *   - 2026-09-22 (CW-SPA-004): optional overlap % badge (role=status, aria-live
 *     polite); 0% renders "No overlap", never as 0% risk.
 *
 * AI AGENT NOTES:
 *   - Keep design tokens surface-*, primary-*, state-* only; shades 50-950
 *   - Empty state must be distinct from error state per spec
 *   - Rows are keyboard-focusable: Enter/Space triggers onRowClick
 * ============================================================
 */

import React from 'react';
import { Layers, MapPin, Search, AlertTriangle, Table as TableIcon, X, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface IntersectionRow {
  id: string;
  erfNo?: string;
  suburb?: string;
  zoning?: string;
  geometryType?: string;
  category?: string;
  feature: unknown;
}

interface IntersectionResultsPanelProps {
  grouped: Array<{ category: string; count: number; features: unknown[] }>;
  flat: unknown[];
  bufferPresent: boolean;
  error?: string | null;
  isAnalyzing?: boolean;
  overlapPercent?: number | null;
  overlapAreaSqm?: number | null;
  overlapLabel?: string | null;
  onRowClick?: (feature: unknown) => void;
  onShowInTable?: () => void;
  onClear?: () => void;
  className?: string;
}

function toRow(feature: unknown): IntersectionRow {
  const f = feature as GeoJSON.Feature & { properties?: Record<string, unknown> };
  const props = (f.properties ?? {}) as Record<string, unknown>;
  const geomType = (f.geometry as GeoJSON.Geometry)?.type ?? 'Unknown';
  const id = String(
    (f.id as string) ??
      props.OBJECTID ??
      props.ERF_NO ??
      props.erfNumber ??
      Math.random().toString(36).slice(2, 8)
  );
  return {
    id,
    erfNo: String(props.ERF_NO ?? props.erfNumber ?? props.TAG_VALUE ?? id),
    suburb: String(props.SUBURB ?? props.suburb ?? props.ALLOTMENT_AREA ?? ''),
    zoning: String(props.ZONING ?? props.zoning ?? props.ZONING_CODE ?? ''),
    geometryType: geomType,
    category: String(props.category ?? (f as { layer?: { id: string } }).layer?.id ?? 'General'),
    feature,
  };
}

function GeometryBadge({ type }: { type?: string }) {
  const label =
    type === 'Point'
      ? 'Point'
      : type === 'LineString' || type === 'MultiLineString'
        ? 'Line'
        : type === 'Polygon' || type === 'MultiPolygon'
          ? 'Polygon'
          : (type ?? 'Feature');
  return (
    <span className="inline-flex items-center rounded-full border border-surface-200 bg-surface-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-surface-600 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-300">
      {label}
    </span>
  );
}

export const IntersectionResultsPanel: React.FC<IntersectionResultsPanelProps> = ({
  grouped,
  flat,
  bufferPresent,
  error,
  isAnalyzing,
  overlapPercent,
  overlapAreaSqm,
  overlapLabel,
  onRowClick,
  onShowInTable,
  onClear,
  className,
}) => {
  const total = flat.length;
  const hasResults = total > 0;
  const rows: IntersectionRow[] = flat.map(toRow);

  const typeCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    rows.forEach((r) => {
      const key =
        r.geometryType === 'Point'
          ? 'points'
          : r.geometryType === 'LineString' || r.geometryType === 'MultiLineString'
            ? 'lines'
            : 'polygons';
      counts[key] = (counts[key] ?? 0) + 1;
    });
    return counts;
  }, [rows]);

  return (
    <div
      role="region"
      aria-label="Spatial intersection results"
      className={cn(
        'flex w-[380px] max-w-[92vw] flex-col rounded-2xl border border-surface-200 bg-surface-50 shadow-xl dark:border-surface-800 dark:bg-surface-900',
        className
      )}
    >
      <div className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-800">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Layers className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h3 className="text-sm font-bold leading-none text-surface-900 dark:text-surface-50">
              Intersection Results
            </h3>
            <p className="mt-0.5 text-[11px] font-medium text-surface-500">
              Turf booleanIntersects • centroid fallback
            </p>
            {typeof overlapPercent === 'number' && Number.isFinite(overlapPercent) && (
              <p
                role="status"
                aria-live="polite"
                className="mt-1 inline-flex items-center gap-1 rounded-full border border-primary-500/20 bg-primary-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-primary-700 dark:text-primary-300"
              >
                {overlapPercent <= 0
                  ? `No overlap${overlapLabel ? ` • ${overlapLabel}` : ''}`
                  : `${overlapPercent.toFixed(1)}% overlap${typeof overlapAreaSqm === 'number' ? ` • ${Math.round(overlapAreaSqm).toLocaleString()} m²` : ''}${overlapLabel ? ` • ${overlapLabel}` : ''}`}
              </p>
            )}
          </div>
        </div>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear intersection results"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-surface-400 hover:bg-surface-100 hover:text-surface-700 dark:hover:bg-surface-800"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="max-h-[50vh] flex-1 overflow-y-auto p-4">
        {isAnalyzing && (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <span
              className="h-8 w-8 animate-spin rounded-full border-2 border-surface-200 border-t-primary-500"
              aria-hidden
            />
            <p className="text-sm font-medium text-surface-700 dark:text-surface-200">
              Analyzing spatial intersection…
            </p>
            <p className="max-w-[260px] text-xs leading-relaxed text-surface-500">
              Checking point vs polygon vs line geometries with true predicates.
            </p>
          </div>
        )}

        {!isAnalyzing && error && (
          <div
            role="alert"
            className="flex gap-3 rounded-xl border border-state-error/20 bg-state-error/5 px-3.5 py-3"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 text-state-error" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-tight text-state-error">
                Intersection failed
              </p>
              <p className="mt-1 text-xs leading-relaxed text-surface-700 dark:text-surface-300">
                {error}
              </p>
              {!bufferPresent && (
                <p className="mt-1 text-xs text-surface-500">
                  Generate a buffer or draw a lasso polygon first.
                </p>
              )}
            </div>
          </div>
        )}

        {!isAnalyzing && !error && !bufferPresent && total === 0 && (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-dashed border-surface-300 bg-surface-100 dark:border-surface-700 dark:bg-surface-800">
              <Search className="h-6 w-6 text-surface-400" aria-hidden />
            </div>
            <p className="text-sm font-semibold text-surface-900 dark:text-surface-100">
              No geometry to intersect
            </p>
            <p className="max-w-[280px] text-xs leading-relaxed text-surface-500">
              Generate a parametric buffer or draw a lasso/box selection. Intersecting parcels,
              points, and lines will appear here and in the attribute table.
            </p>
          </div>
        )}

        {!isAnalyzing && !error && bufferPresent && total === 0 && (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-100 dark:bg-surface-800">
              <Info className="h-6 w-6 text-surface-400" aria-hidden />
            </div>
            <p className="text-sm font-semibold text-surface-900 dark:text-surface-100">
              No intersecting features
            </p>
            <p className="max-w-[280px] text-xs leading-relaxed text-surface-500">
              No parcels or infrastructure intersect the current buffer/geometry. Try a larger
              radius or a different location. Handling covers Point, LineString, and Polygon —
              centroid fallback applied where needed.
            </p>
          </div>
        )}

        {!isAnalyzing && !error && hasResults && (
          <>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-primary-500/20 bg-primary-500/5 px-3 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-widest text-primary-600 dark:text-primary-400">
                  Total
                </p>
                <p className="mt-0.5 font-mono text-xl font-bold leading-none text-primary-700 dark:text-primary-300">
                  {total}
                </p>
              </div>
              <div className="rounded-xl border border-surface-200 bg-surface-50 px-3 py-2.5 dark:border-surface-800 dark:bg-surface-800/50">
                <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">
                  Categories
                </p>
                <p className="mt-0.5 font-mono text-xl font-bold leading-none text-surface-700 dark:text-surface-200">
                  {grouped.length}
                </p>
              </div>
              <div className="rounded-xl border border-surface-200 bg-surface-50 px-3 py-2.5 dark:border-surface-800 dark:bg-surface-800/50">
                <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">
                  Types
                </p>
                <p className="mt-0.5 font-mono text-xs font-bold leading-tight text-surface-700 dark:text-surface-200">
                  {typeCounts.polygons ? `${typeCounts.polygons} poly` : ''}
                  {typeCounts.polygons && (typeCounts.points || typeCounts.lines) ? ' · ' : ''}
                  {typeCounts.points ? `${typeCounts.points} pt` : ''}
                  {typeCounts.points && typeCounts.lines ? ' · ' : ''}
                  {typeCounts.lines ? `${typeCounts.lines} line` : ''}
                  {!typeCounts.polygons && !typeCounts.points && !typeCounts.lines ? '—' : ''}
                </p>
              </div>
            </div>

            {grouped.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {grouped.map((g) => (
                  <span
                    key={g.category}
                    className="inline-flex items-center gap-1.5 rounded-full border border-surface-200 bg-surface-100 px-2.5 py-1 text-xs font-semibold text-surface-600 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-primary-500" aria-hidden />
                    {g.category.replace(/layer-|wcgp-|-vector/g, '').replace(/-/g, ' ')} • {g.count}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-4 space-y-2">
              <p className="px-1 text-[11px] font-bold uppercase tracking-widest text-surface-500">
                Features
              </p>
              <div className="space-y-1.5">
                {rows.slice(0, 50).map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => onRowClick?.(row.feature)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onRowClick?.(row.feature);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-surface-200 bg-surface-50 px-3 py-2.5 text-left transition-colors hover:border-primary-500/30 hover:bg-primary-500/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:border-surface-800 dark:bg-surface-800/60 dark:hover:border-primary-500/30"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-surface-400" aria-hidden />
                        <span className="truncate font-mono text-xs font-bold text-surface-900 dark:text-surface-100">
                          ERF {row.erfNo}
                        </span>
                        <GeometryBadge type={row.geometryType} />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-surface-600 dark:text-surface-400">
                        {[row.suburb, row.zoning].filter(Boolean).join(' • ') || row.category}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] font-semibold text-primary-600 dark:text-primary-400">
                      Locate →
                    </span>
                  </button>
                ))}
                {rows.length > 50 && (
                  <p className="px-1 pt-1 text-center font-mono text-[11px] text-surface-500">
                    Showing 50 of {rows.length} — use table for full list.
                  </p>
                )}
              </div>
            </div>

            {onShowInTable && (
              <button
                type="button"
                onClick={onShowInTable}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-white shadow-md hover:bg-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1"
              >
                <TableIcon className="h-4 w-4" aria-hidden />
                Show in attribute table
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};
