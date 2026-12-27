/**
 * ============================================================
 * FILE: src/components/map/selection/SelectionWorkbench.tsx
 * PURPOSE:
 *   ArcGIS Pro-inspired select-by-attributes and select-by-location panel
 *   for the CapeWise map workbench. Builds attribute conditions (field,
 *   operator, value, AND/OR) or tests spatial relations against the current
 *   selection, previews the match count, then applies the result with a
 *   New / Add / Remove / Intersect selection action.
 *
 * RESPONSIBILITIES:
 *   - Snapshot selectable features on open (with an explicit Refresh action)
 *   - Build and validate attribute filter trees
 *   - Run select-by-location using selected features as source geometry
 *   - Show live match counts, empty state, and explicit query errors
 *   - Render a virtualized result inspector with click-to-select rows
 *   - Emit Apply(action, features) and Clear callbacks to the map page
 *
 * ARCHITECTURE ROLE:
 *   Self-contained contextual panel owned by MapToolsZone. All selection
 *   state stays in useSpatialSelection; this component only computes match
 *   sets and asks the page to apply them.
 *
 * KEY ELEMENTS:
 *   - SelectionWorkbench (exported component)
 *   - SelectionWorkbenchProps
 *   - ConditionRow internal editor
 *   - ResultList virtualized inspector
 *
 * DEPENDENCIES:
 *   - react, @tanstack/react-virtual, lucide-react
 *   - @/services/attributeQueryService
 *   - @/services/locationQueryService
 *   - @/hooks/useSpatialSelection (SelectionAction type)
 *
 * DATA FLOW:
 *   Input:  getFeatures() snapshot fn, current source features, callbacks
 *   Output: onApply(action, matched features), onClear(), onClose()
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Switched multi-source location queries to selectByLocationMultiSource
 *     (pre-filters excluded sources once and skips already-matched candidates across
 *     sources) and added input-keyed preview QueryOutcome caching so Apply reuses
 *     unchanged previews with zero extra spatial evaluations.
 *   - 2026-11-13: Created for Phase 4 Selection & Feature Inspection.
 *   - Query evaluation is explicit (Preview/Apply), never in render, because
 *     the feature snapshot can hold thousands of geometries.
 *   - 2026-12-26: Offloaded select-by-location queries to a dedicated Web Worker
 *     via LocationQueryWorkerClient with snapshot-level spatial index caching,
 *     request-ID cancellation, cached preview reuse on Apply, and unmount cleanup.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Check, Filter, Loader2, MapPin, Plus, RefreshCw, Table2, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import type { SelectionAction } from '@/hooks/useSpatialSelection';
import {
  andAll,
  describeFields,
  evaluateFilterAgainstFeatures,
  operatorsForFieldType,
  orAll,
  predicate,
  validateFilter,
  type AttributeFilter,
  type AttributeOperator,
  type FieldDescriptor,
} from '@/services/attributeQueryService';
import type { SpatialRelation } from '@/services/locationQueryService';
import {
  createLocationQueryWorkerClient,
  type LocationQueryClient,
} from '@/services/locationQueryWorkerClient';
import { useGeographicScope } from '@/hooks/useGeographicScope';
import { filterFeatures } from '@/services/attributeTableService';

export interface SelectionWorkbenchProps {
  /** Returns the current vector feature snapshot (seam-collected). */
  getFeatures: () => GeoJSON.Feature[];
  /** Geometries already selected — source for select-by-location. */
  sourceFeatures: GeoJSON.Feature[];
  selectedCount: number;
  onApply: (action: SelectionAction, features: GeoJSON.Feature[]) => void;
  onClear: () => void;
  onClose: () => void;
  /** Opens the generic attribute table; omitted when the host has no table. */
  onOpenTable?: () => void;
  /** Optional custom location query client factory (primarily for unit tests). */
  createLocationClient?: () => LocationQueryClient;
  className?: string;
}

interface Condition {
  id: string;
  field: string;
  operator: AttributeOperator;
  value: string;
  high: string;
}

interface QueryOutcome {
  features: GeoJSON.Feature[];
  error: string | null;
  total: number;
}

interface CachedLocationPreview {
  snapshotId: number;
  relation: SpatialRelation;
  distanceMeters: number;
  bufferMeters: number;
  sources: GeoJSON.Feature[];
  outcome: QueryOutcome;
}

export interface SelectionPreviewCacheKey {
  tab: 'attributes' | 'location';
  scopedFeatures: GeoJSON.Feature[] | null;
  sourceFeatures: GeoJSON.Feature[];
  relation: SpatialRelation;
  distanceMeters: string;
  bufferMeters: string;
  conditions: Condition[];
  conjunction: 'and' | 'or';
}

function sameFeatureList(a: GeoJSON.Feature[], b: GeoJSON.Feature[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameConditionList(a: Condition[], b: Condition[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left.id !== right.id ||
      left.field !== right.field ||
      left.operator !== right.operator ||
      left.value !== right.value ||
      left.high !== right.high
    ) {
      return false;
    }
  }
  return true;
}

export function isSamePreviewCacheKey(
  a: SelectionPreviewCacheKey,
  b: SelectionPreviewCacheKey
): boolean {
  return (
    a.tab === b.tab &&
    a.scopedFeatures === b.scopedFeatures &&
    sameFeatureList(a.sourceFeatures, b.sourceFeatures) &&
    a.relation === b.relation &&
    a.distanceMeters === b.distanceMeters &&
    a.bufferMeters === b.bufferMeters &&
    a.conjunction === b.conjunction &&
    sameConditionList(a.conditions, b.conditions)
  );
}
const ACTION_OPTIONS: Array<{ value: SelectionAction; label: string }> = [
  { value: 'new', label: 'New' },
  { value: 'add', label: 'Add' },
  { value: 'remove', label: 'Remove' },
  { value: 'intersect', label: 'Intersect' },
];

const RELATION_OPTIONS: Array<{ value: SpatialRelation; label: string }> = [
  { value: 'intersects', label: 'Intersect' },
  { value: 'within', label: 'Are within' },
  { value: 'contains', label: 'Contain' },
  { value: 'overlaps', label: 'Overlap' },
  { value: 'touches', label: 'Touch boundary' },
  { value: 'crosses', label: 'Cross' },
  { value: 'withinDistance', label: 'Are within distance of' },
];

const OPERATOR_LABELS: Record<AttributeOperator, string> = {
  equals: 'equals',
  notEquals: 'does not equal',
  greaterThan: 'is greater than',
  lessThan: 'is less than',
  greaterThanOrEqual: 'is at least',
  lessThanOrEqual: 'is at most',
  contains: 'contains',
  doesNotContain: 'does not contain',
  startsWith: 'starts with',
  endsWith: 'ends with',
  isNull: 'is empty',
  isNotNull: 'is not empty',
  between: 'is between',
  inList: 'is one of',
};

function newCondition(field: string, operator: AttributeOperator): Condition {
  return { id: crypto.randomUUID(), field, operator, value: '', high: '' };
}

function buildFilter(conditions: Condition[], conjunction: 'and' | 'or'): AttributeFilter | null {
  const usable = conditions.filter((condition) => condition.field && condition.operator);
  if (usable.length === 0) return null;

  const predicates = usable.map((condition) => {
    if (condition.operator === 'between') {
      return predicate(condition.field, 'between', undefined, {
        low: condition.value,
        high: condition.high,
      });
    }
    if (condition.operator === 'inList') {
      const list = condition.value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      return predicate(condition.field, 'inList', undefined, { list });
    }
    if (condition.operator === 'isNull' || condition.operator === 'isNotNull') {
      return predicate(condition.field, condition.operator);
    }
    return predicate(condition.field, condition.operator, condition.value);
  });

  return conjunction === 'and' ? andAll(predicates) : orAll(predicates);
}

/** Short human label for a matched feature. */
function featureLabel(feature: GeoJSON.Feature, index: number): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const candidate =
    props.ERF_NO ?? props.erfNumber ?? props.name ?? props.NAME ?? props.OBJECTID ?? props.id;
  return candidate === undefined || candidate === null || candidate === ''
    ? `Feature ${index + 1}`
    : String(candidate);
}

/** First two non-empty properties, for the result inspector. */
function featureSummary(feature: GeoJSON.Feature): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const entries = Object.entries(props)
    .filter(([, value]) => value !== null && value !== undefined && String(value).length > 0)
    .slice(0, 2)
    .map(([key, value]) => `${key}: ${String(value).slice(0, 24)}`);
  return entries.join(' · ');
}

const ResultList: React.FC<{
  features: GeoJSON.Feature[];
  onInspect: (feature: GeoJSON.Feature) => void;
}> = ({ features, onInspect }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: features.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 38,
    overscan: 6,
  });

  if (features.length === 0) return null;

  return (
    <div
      ref={scrollRef}
      className="max-h-44 overflow-auto rounded-lg border border-surface-200 dark:border-surface-700"
      role="group"
      aria-label="Query results"
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((row) => {
          const feature = features[row.index];
          return (
            <button
              key={row.key}
              type="button"
              onClick={() => onInspect(feature)}
              className="absolute left-0 top-0 flex w-full flex-col items-start gap-0.5 border-b border-surface-100 px-2 py-1 text-left hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:border-surface-800 dark:hover:bg-surface-800"
              style={{ transform: `translateY(${row.start}px)`, height: `${row.size}px` }}
            >
              <span className="truncate text-xs font-semibold text-surface-900 dark:text-surface-100">
                {featureLabel(feature, row.index)}
              </span>
              <span className="truncate text-[11px] text-surface-500 dark:text-surface-400">
                {featureSummary(feature)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const SelectionWorkbench: React.FC<SelectionWorkbenchProps> = ({
  getFeatures,
  sourceFeatures,
  selectedCount,
  onApply,
  onClear,
  onClose,
  onOpenTable,
  createLocationClient,
  className,
}) => {
  const [tab, setTab] = useState<'attributes' | 'location'>('attributes');
  const [features, setFeatures] = useState<GeoJSON.Feature[] | null>(null);
  const { activeSuburbs, isCitywide, scopeSuburbs } = useGeographicScope();
  const scopedFeatures = useMemo(() => {
    if (!features) return null;
    return isCitywide ? features : filterFeatures(features, { scopeSuburbs: activeSuburbs });
  }, [features, activeSuburbs, isCitywide]);
  const [fields, setFields] = useState<FieldDescriptor[]>([]);
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [conjunction, setConjunction] = useState<'and' | 'or'>('and');
  const [relation, setRelation] = useState<SpatialRelation>('intersects');
  const [distanceMeters, setDistanceMeters] = useState('500');
  const [bufferMeters, setBufferMeters] = useState('');
  const [action, setAction] = useState<SelectionAction>('new');
  const [outcome, setOutcome] = useState<QueryOutcome | null>(null);
  const [isLocationQueryRunning, setIsLocationQueryRunning] = useState(false);

  const locationClientRef = useRef<LocationQueryClient | null>(null);
  const snapshotIdRef = useRef<number>(0);
  const requestSeqRef = useRef<number>(0);
  const cachedLocationPreviewRef = useRef<CachedLocationPreview | null>(null);
  const previewCacheRef = useRef<{ key: SelectionPreviewCacheKey; outcome: QueryOutcome } | null>(null);

  const clearOutcome = useCallback(() => {
    previewCacheRef.current = null;
    setOutcome(null);
  }, []);

  const getLocationClient = useCallback((): LocationQueryClient => {
    if (!locationClientRef.current) {
      locationClientRef.current = (createLocationClient ?? createLocationQueryWorkerClient)();
    }
    return locationClientRef.current;
  }, [createLocationClient]);

  const invalidateLocationQuery = useCallback(() => {
    requestSeqRef.current += 1;
    cachedLocationPreviewRef.current = null;
    setIsLocationQueryRunning(false);
  }, []);

  // Terminate the dedicated location query worker cleanly on unmount.
  useEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      cachedLocationPreviewRef.current = null;
      locationClientRef.current?.terminate();
      locationClientRef.current = null;
    };
  }, []);

  // Sync the scoped feature snapshot to the worker once per refresh or scope change.
  useEffect(() => {
    invalidateLocationQuery();
    if (!scopedFeatures) return;
    snapshotIdRef.current = getLocationClient().setSnapshot(scopedFeatures);
  }, [getLocationClient, invalidateLocationQuery, scopedFeatures]);

  // Invalidate cached preview / in-flight query when selected source features change.
  useEffect(() => {
    invalidateLocationQuery();
  }, [invalidateLocationQuery, sourceFeatures]);

  const refresh = useCallback(() => {
    invalidateLocationQuery();
    const snapshot = getFeatures().filter((feature) => Boolean(feature?.geometry));
    const descriptors = describeFields(snapshot);
    setFeatures(snapshot);
    setFields(descriptors);
    setConditions((prev) => {
      if (prev.length > 0) return prev;
      const firstField = descriptors[0];
      if (!firstField) return prev;
      const firstOperator = operatorsForFieldType(firstField.type)[0] ?? 'equals';
      return [newCondition(firstField.name, firstOperator)];
    });
    clearOutcome();
  }, [clearOutcome, getFeatures, invalidateLocationQuery]);

  useEffect(() => {
    refresh();
    // Snapshot once per open; the Refresh action re-collects deliberately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateCondition = (id: string, patch: Partial<Condition>) => {
    setConditions((prev) => prev.map((condition) => (condition.id === id ? { ...condition, ...patch } : condition)));
    clearOutcome();
  };

  const addCondition = () => {
    const firstField = fields[0];
    if (!firstField) return;
    setConditions((prev) => [
      ...prev,
      newCondition(firstField.name, operatorsForFieldType(firstField.type)[0] ?? 'equals'),
    ]);
    clearOutcome();
  };

  const removeCondition = (id: string) => {
    setConditions((prev) => prev.filter((condition) => condition.id !== id));
    clearOutcome();
  };

  const runAttributeQuery = useCallback((): QueryOutcome => {
    if (!scopedFeatures) return { features: [], error: 'No features loaded yet.', total: 0 };
    const filter = buildFilter(conditions, conjunction);
    if (!filter) {
      return { features: [], error: 'Add at least one complete condition.', total: scopedFeatures.length };
    }
    const validation = validateFilter(filter);
    if (!validation.valid) {
      return { features: [], error: validation.error ?? 'Invalid query.', total: scopedFeatures.length };
    }
    const result = evaluateFilterAgainstFeatures(filter, scopedFeatures);
    return { features: result.features, error: null, total: result.totalCount };
  }, [conditions, conjunction, scopedFeatures]);

  const runLocationQueryAsync = useCallback(
    async (shouldApply: boolean, applyAction: SelectionAction): Promise<void> => {
      if (!scopedFeatures) {
        invalidateLocationQuery();
        setOutcome({ features: [], error: 'No features loaded yet.', total: 0 });
        return;
      }

      const sources = sourceFeatures.filter((feature) => Boolean(feature.geometry));
      if (sources.length === 0) {
        invalidateLocationQuery();
        setOutcome({
          features: [],
          error: 'Select one or more features on the map to use as the source geometry.',
          total: scopedFeatures.length,
        });
        return;
      }

      const numericDistance = Number(distanceMeters);
      const numericBuffer = Number(bufferMeters);
      const normalizedDistance = Number.isFinite(numericDistance) ? numericDistance : 0;
      const normalizedBuffer = Number.isFinite(numericBuffer) && numericBuffer > 0 ? numericBuffer : 0;
      const snapshotId = snapshotIdRef.current;

      // Reuse a verified preview outcome on Apply when snapshot, sources, and parameters are unchanged.
      const cached = cachedLocationPreviewRef.current;
      if (
        cached &&
        cached.snapshotId === snapshotId &&
        cached.relation === relation &&
        cached.distanceMeters === normalizedDistance &&
        cached.bufferMeters === normalizedBuffer &&
        sameFeatureList(cached.sources, sources)
      ) {
        setOutcome(cached.outcome);
        if (shouldApply && !cached.outcome.error) {
          onApply(applyAction, cached.outcome.features);
        }
        return;
      }

      const excludedSet = new Set(sources);
      const excludedIndices: number[] = [];
      for (let i = 0; i < scopedFeatures.length; i += 1) {
        if (excludedSet.has(scopedFeatures[i])) {
          excludedIndices.push(i);
        }
      }

      const requestId = requestSeqRef.current + 1;
      requestSeqRef.current = requestId;
      setIsLocationQueryRunning(true);

      try {
        const result = await getLocationClient().query({
          snapshotId,
          sources: sources.map((source) => source.geometry),
          relation,
          distanceMeters: normalizedDistance,
          bufferMeters: normalizedBuffer,
          excludedIndices,
        });

        // Discard superseded or canceled responses cleanly.
        if (requestSeqRef.current !== requestId) return;

        const nextOutcome: QueryOutcome = {
          features: result.features,
          error: result.error,
          total: result.totalCount,
        };
        cachedLocationPreviewRef.current = {
          snapshotId,
          relation,
          distanceMeters: normalizedDistance,
          bufferMeters: normalizedBuffer,
          sources,
          outcome: nextOutcome,
        };
        setIsLocationQueryRunning(false);
        setOutcome(nextOutcome);
        if (shouldApply && !nextOutcome.error) {
          onApply(applyAction, nextOutcome.features);
        }
      } catch (error: unknown) {
        if (requestSeqRef.current !== requestId) return;
        setIsLocationQueryRunning(false);
        setOutcome({
          features: [],
          error: error instanceof Error ? error.message : 'Unable to complete spatial query.',
          total: scopedFeatures.length,
        });
      }
    },
    [
      bufferMeters,
      distanceMeters,
      getLocationClient,
      invalidateLocationQuery,
      onApply,
      relation,
      scopedFeatures,
      sourceFeatures,
    ]
  );

  const currentPreviewKey = useMemo<SelectionPreviewCacheKey>(
    () => ({
      tab,
      scopedFeatures,
      sourceFeatures,
      relation,
      distanceMeters,
      bufferMeters,
      conditions,
      conjunction,
    }),
    [tab, scopedFeatures, sourceFeatures, relation, distanceMeters, bufferMeters, conditions, conjunction]
  );

  const preview = () => {
    if (tab === 'attributes') {
      const result = runAttributeQuery();
      previewCacheRef.current = { key: currentPreviewKey, outcome: result };
      setOutcome(result);
      return;
    }
    void runLocationQueryAsync(false, action);
  };

  const apply = () => {
    if (tab === 'attributes') {
      const cached = previewCacheRef.current;
      const result =
        cached && isSamePreviewCacheKey(cached.key, currentPreviewKey)
          ? cached.outcome
          : runAttributeQuery();
      previewCacheRef.current = { key: currentPreviewKey, outcome: result };
      setOutcome(result);
      if (!result.error) onApply(action, result.features);
      return;
    }
    void runLocationQueryAsync(true, action);
  };

  const previewLabel = outcome
    ? outcome.error
      ? 'Query needs attention'
      : `${outcome.features.length} of ${outcome.total} features match`
    : null;

  const visibleFields = useMemo(() => fields.slice(0, 200), [fields]);

  return (
    <section
      data-testid="selection-workbench"
      aria-label="Selection workbench"
      className={cn(
        'pointer-events-auto w-[min(24rem,calc(100vw-1rem))] rounded-xl border border-surface-200/80 bg-surface-50/95 p-3 shadow-xl backdrop-blur-md dark:border-surface-700/70 dark:bg-surface-900/95',
        className
      )}
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Filter className="h-4 w-4 text-primary-500" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-surface-900 dark:text-surface-100">
            Select features
          </h2>
          {selectedCount > 0 && (
            <span className="rounded-full bg-primary-500/15 px-2 py-0.5 text-[11px] font-semibold text-primary-700 dark:text-primary-300">
              {selectedCount} selected
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {onOpenTable && (
            <button
              type="button"
              onClick={onOpenTable}
              aria-label="Open attribute table"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-surface-500 hover:bg-surface-100 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:hover:bg-surface-800 dark:hover:text-surface-100"
            >
              <Table2 className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={refresh}
            aria-label="Reload features"
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-surface-500 hover:bg-surface-100 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:hover:bg-surface-800 dark:hover:text-surface-100"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close selection workbench"
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-surface-500 hover:bg-surface-100 hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:hover:bg-surface-800 dark:hover:text-surface-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          invalidateLocationQuery();
          setTab(value as 'attributes' | 'location');
          clearOutcome();
        }}
      >
        <TabsList variant="segmented" aria-label="Selection method" className="mb-2 grid grid-cols-2 w-full">
          {(['attributes', 'location'] as const).map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              variant="segmented"
              className="gap-1 px-2 text-xs font-semibold"
            >
              {value === 'attributes' ? <Filter aria-hidden="true" className="h-3.5 w-3.5" /> : <MapPin aria-hidden="true" className="h-3.5 w-3.5" />}
              {value === 'attributes' ? 'By attribute' : 'By location'}
            </TabsTrigger>
          ))}
        </TabsList>

        <p className="mb-2 text-[11px] text-surface-500 dark:text-surface-400" aria-live="polite">
          {scopedFeatures === null
            ? 'Loading features…'
            : scopedFeatures.length === 0
              ? isCitywide
                ? 'No selectable features are currently loaded. Enable a vector layer.'
                : 'No selectable features in the active suburb scope.'
              : `${scopedFeatures.length} selectable features${isCitywide ? '' : ` in ${scopeSuburbs.length} suburb${scopeSuburbs.length === 1 ? '' : 's'}`}.`}
        </p>

        <TabsContent value="attributes" className="mt-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">Match</span>
            <select
              aria-label="Combine conditions"
              value={conjunction}
              onChange={(event) => {
                setConjunction(event.target.value as 'and' | 'or');
                clearOutcome();
              }}
              className="min-h-[32px] rounded-md border border-surface-200 bg-surface-50 px-2 text-xs text-surface-900 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
            >
              <option value="and">all conditions (AND)</option>
              <option value="or">any condition (OR)</option>
            </select>
          </div>

          {conditions.map((condition, index) => {
            const descriptor = fields.find((field) => field.name === condition.field);
            const operators = operatorsForFieldType(descriptor?.type ?? 'unknown');
            const needsValue = condition.operator !== 'isNull' && condition.operator !== 'isNotNull';
            const isBetween = condition.operator === 'between';
            const isList = condition.operator === 'inList';
            const inputId = `condition-${condition.id}`;

            return (
              <div key={condition.id} className="rounded-lg border border-surface-200 p-2 dark:border-surface-700">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-fg-secondary">Condition {index + 1}</span>
                  {conditions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeCondition(condition.id)}
                      aria-label={`Remove condition ${index + 1}`}
                      className="inline-flex min-h-[28px] min-w-[28px] items-center justify-center rounded text-fg-secondary hover:bg-surface-100 hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:hover:bg-surface-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="mt-1 grid grid-cols-2 gap-1.5">
                  <label className="sr-only" htmlFor={`${inputId}-field`}>Field</label>
                  <select
                    id={`${inputId}-field`}
                    value={condition.field}
                    onChange={(event) => {
                      const nextField = fields.find((field) => field.name === event.target.value);
                      const nextOperator = operatorsForFieldType(nextField?.type ?? 'unknown')[0] ?? 'equals';
                      updateCondition(condition.id, { field: event.target.value, operator: nextOperator });
                    }}
                    className="min-h-[34px] min-w-0 rounded-md border border-surface-200 bg-surface-50 px-1.5 text-xs text-surface-900 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
                  >
                    {visibleFields.map((field) => (
                      <option key={field.name} value={field.name}>{field.name}</option>
                    ))}
                  </select>
                  <label className="sr-only" htmlFor={`${inputId}-operator`}>Operator</label>
                  <select
                    id={`${inputId}-operator`}
                    value={condition.operator}
                    onChange={(event) => updateCondition(condition.id, { operator: event.target.value as AttributeOperator })}
                    className="min-h-[34px] min-w-0 rounded-md border border-surface-200 bg-surface-50 px-1.5 text-xs text-surface-900 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
                  >
                    {operators.map((operator) => (
                      <option key={operator} value={operator}>{OPERATOR_LABELS[operator]}</option>
                    ))}
                  </select>
                </div>

                {needsValue && (
                  <div className={cn('mt-1.5 gap-1.5', isBetween ? 'grid grid-cols-2' : 'flex')}>
                    <label className="sr-only" htmlFor={`${inputId}-value`}>
                      {isBetween ? 'Lower bound' : 'Value'}
                    </label>
                    <input
                      id={`${inputId}-value`}
                      type={descriptor?.type === 'number' && !isList ? 'number' : 'text'}
                      value={condition.value}
                      onChange={(event) => updateCondition(condition.id, { value: event.target.value })}
                      placeholder={isList ? 'value1, value2' : isBetween ? 'min' : 'value'}
                      list={isList || descriptor?.type === 'string' ? `${inputId}-options` : undefined}
                      className="min-h-[34px] min-w-0 flex-1 rounded-md border border-surface-200 bg-surface-50 px-2 text-xs text-surface-900 placeholder:text-fg-secondary dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
                    />
                    {isBetween && (
                      <>
                        <label className="sr-only" htmlFor={`${inputId}-high`}>Upper bound</label>
                        <input
                          id={`${inputId}-high`}
                          type="number"
                          value={condition.high}
                          onChange={(event) => updateCondition(condition.id, { high: event.target.value })}
                          placeholder="max"
                          className="min-h-[34px] min-w-0 flex-1 rounded-md border border-surface-200 bg-surface-50 px-2 text-xs text-surface-900 placeholder:text-fg-secondary dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
                        />
                      </>
                    )}
                    {descriptor && descriptor.sampleValues.length > 0 && (
                      <datalist id={`${inputId}-options`}>
                        {descriptor.sampleValues.map((value) => (
                          <option key={value} value={value} />
                        ))}
                      </datalist>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={addCondition}
            disabled={fields.length === 0}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-dashed border-surface-300 px-2 text-xs font-medium text-surface-600 hover:border-primary-400 hover:text-primary-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:border-surface-600 dark:text-surface-300 dark:hover:text-primary-300"
          >
            <Plus className="h-3.5 w-3.5" /> Add condition
          </button>
        </TabsContent>

        <TabsContent value="location" className="mt-0 space-y-2">
          <div>
            <label htmlFor="location-relation" className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
              Feature relation
            </label>
            <select
              id="location-relation"
              value={relation}
              onChange={(event) => {
                invalidateLocationQuery();
                setRelation(event.target.value as SpatialRelation);
                clearOutcome();
              }}
              className="min-h-[34px] w-full rounded-md border border-surface-200 bg-surface-50 px-2 text-xs text-surface-900 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
            >
              {RELATION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>

          {relation === 'withinDistance' && (
            <div>
              <label htmlFor="location-distance" className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
                Distance (metres)
              </label>
              <input
                id="location-distance"
                type="number"
                min={1}
                value={distanceMeters}
                onChange={(event) => {
                  invalidateLocationQuery();
                  setDistanceMeters(event.target.value);
                  clearOutcome();
                }}
                className="min-h-[34px] w-full rounded-md border border-surface-200 bg-surface-50 px-2 text-xs text-surface-900 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
              />
            </div>
          )}

          <div>
            <label htmlFor="location-buffer" className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
              Buffer source geometry (metres, optional)
            </label>
            <input
              id="location-buffer"
              type="number"
              min={0}
              value={bufferMeters}
              onChange={(event) => {
                invalidateLocationQuery();
                setBufferMeters(event.target.value);
                clearOutcome();
              }}
              placeholder="0"
              className="min-h-[34px] w-full rounded-md border border-surface-200 bg-surface-50 px-2 text-xs text-surface-900 placeholder:text-fg-secondary dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
            />
          </div>

          <p className="rounded-md bg-surface-100 px-2 py-1.5 text-[11px] text-surface-600 dark:bg-surface-800 dark:text-surface-300">
            {sourceFeatures.length === 0
              ? 'Select features on the map first — their geometry is the source for this query.'
              : `Using ${sourceFeatures.length} selected feature${sourceFeatures.length === 1 ? '' : 's'} as source geometry.`}
          </p>
        </TabsContent>
      </Tabs>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-surface-200 pt-2 dark:border-surface-700">
        <label htmlFor="selection-action" className="sr-only">Selection action</label>
        <select
          id="selection-action"
          value={action}
          onChange={(event) => setAction(event.target.value as SelectionAction)}
          className="min-h-[36px] rounded-md border border-surface-200 bg-surface-50 px-2 text-xs text-surface-900 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-100"
        >
          {ACTION_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>

        <button
          type="button"
          onClick={preview}
          className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-surface-200 px-2.5 text-xs font-semibold text-surface-700 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:border-surface-700 dark:text-surface-200 dark:hover:bg-surface-800"
        >
          Preview
        </button>

        <button
          type="button"
          onClick={apply}
          className="inline-flex min-h-[36px] items-center gap-1 rounded-md bg-primary-500 px-2.5 text-xs font-semibold text-fg-inverse hover:bg-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Check className="h-3.5 w-3.5" /> Apply
        </button>

        <button
          type="button"
          onClick={() => {
            invalidateLocationQuery();
            onClear();
            clearOutcome();
          }}
          className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-2 text-xs font-semibold text-surface-600 hover:bg-surface-100 hover:text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:text-surface-300 dark:hover:bg-surface-800"
        >
          <Trash2 className="h-3.5 w-3.5" /> Clear
        </button>
      </div>

      {isLocationQueryRunning && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2 flex items-center justify-between gap-2 rounded-md border border-surface-200 bg-surface-100 px-2 py-1.5 text-[11px] font-medium text-surface-700 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200"
        >
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-500" aria-hidden="true" />
            Running location query…
          </span>
          <button
            type="button"
            onClick={invalidateLocationQuery}
            className="inline-flex min-h-[28px] items-center rounded px-2 text-[11px] font-semibold text-surface-700 hover:bg-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring dark:text-surface-200 dark:hover:bg-surface-700"
          >
            Cancel
          </button>
        </div>
      )}

      {!isLocationQueryRunning && previewLabel && (
        <p
          role="status"
          aria-live="polite"
          className={cn(
            'mt-2 text-[11px] font-medium',
            outcome?.error ? 'text-state-error' : 'text-surface-600 dark:text-surface-300'
          )}
        >
          {outcome?.error ? `Query needs attention: ${outcome.error}` : previewLabel}
        </p>
      )}

      {outcome && !outcome.error && (
        <div className="mt-2">
          <ResultList features={outcome.features} onInspect={(feature) => onApply('new', [feature])} />
        </div>
      )}
    </section>
  );
};

export default SelectionWorkbench;
