/**
 * ============================================================
 * FILE: src/services/attributeQueryService.ts
 * PURPOSE:
 *   Attribute query engine for CapeWise feature selection. Builds and
 *   evaluates attribute filters over GeoJSON features with field-aware
 *   operators and AND/OR/NOT composition.
 *
 *   Evaluation is pure in-memory comparison over JavaScript values: no
 *   eval(), no string concatenation into code, no query language parsing
 *   of user input. Every operator is an explicit branch, so an untrusted
 *   attribute value can never become executable code.
 *
 * RESPONSIBILITIES:
 *   - Describe available fields (name, inferred type, distinct values)
 *   - Validate a filter tree before evaluation
 *   - Evaluate a filter tree against a feature array
 *   - Provide builder helpers (predicate, and, or, not, andAll, orAll)
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service. Consumed by SelectionWorkbench (attribute tab) and
 *   by any caller that needs attribute-driven selection. No React, no I/O.
 *
 * KEY ELEMENTS:
 *   - AttributeFilter AST: predicate | and | or | not | constant
 *   - AttributeOperator union
 *   - describeFields(features) -> FieldDescriptor[]
 *   - validateFilter(filter) -> ValidationResult
 *   - evaluateFilterAgainstFeatures(filter, features) -> AttributeQueryResult
 *
 * DATA FLOW:
 *   Input:  filter AST + GeoJSON features
 *   Output: matched features + counts (total / matched)
 *
 * CHANGE NOTES:
 *   - 2026-11-13: Created for Phase 4 Selection & Feature Inspection.
 *     Field types are resolved once per evaluation so a mixed-type field
 *     cannot change comparison semantics feature-by-feature.
 *   - 2026-12-24: Collapsed describeFields to a single pass over features
 *     and pre-compiled AttributeFilter ASTs so inList uses typed Set lookups
 *     and comparison predicates reuse pre-normalized values.
 * ============================================================
 */

export type AttributeOperator =
  | 'equals'
  | 'notEquals'
  | 'greaterThan'
  | 'lessThan'
  | 'greaterThanOrEqual'
  | 'lessThanOrEqual'
  | 'contains'
  | 'doesNotContain'
  | 'startsWith'
  | 'endsWith'
  | 'isNull'
  | 'isNotNull'
  | 'between'
  | 'inList';

export type FieldType = 'string' | 'number' | 'boolean' | 'unknown';

export interface AttributePredicate {
  type: 'predicate';
  field: string;
  operator: AttributeOperator;
  value?: unknown;
  /** Lower bound for `between`. */
  low?: unknown;
  /** Upper bound for `between`. */
  high?: unknown;
  /** Allowed values for `inList`. */
  list?: unknown[];
}

export interface AttributeAnd {
  type: 'and';
  left: AttributeFilter;
  right: AttributeFilter;
}

export interface AttributeOr {
  type: 'or';
  left: AttributeFilter;
  right: AttributeFilter;
}

export interface AttributeNot {
  type: 'not';
  operand: AttributeFilter;
}

/** Constant node: used by andAll([]) / orAll([]) instead of a sentinel predicate. */
export interface AttributeConstant {
  type: 'constant';
  value: boolean;
}

export type AttributeFilter =
  | AttributePredicate
  | AttributeAnd
  | AttributeOr
  | AttributeNot
  | AttributeConstant;

export interface AttributeQueryResult {
  features: GeoJSON.Feature[];
  count: number;
  totalCount: number;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface FieldDescriptor {
  name: string;
  type: FieldType;
  nonNullCount: number;
  /** Number of distinct values sampled (capped at 25 for memory safety). */
  distinctSampledCount: number;
  /** Up to 25 distinct values, stringified, for equals/inList pickers. */
  sampleValues: string[];
}

export const ATTRIBUTE_OPERATORS: AttributeOperator[] = [
  'equals',
  'notEquals',
  'greaterThan',
  'lessThan',
  'greaterThanOrEqual',
  'lessThanOrEqual',
  'contains',
  'doesNotContain',
  'startsWith',
  'endsWith',
  'isNull',
  'isNotNull',
  'between',
  'inList',
];

/** Operators that make sense for a field type; drives the query builder UI. */
export function operatorsForFieldType(type: FieldType): AttributeOperator[] {
  if (type === 'number') {
    return [
      'equals',
      'notEquals',
      'greaterThan',
      'greaterThanOrEqual',
      'lessThan',
      'lessThanOrEqual',
      'between',
      'isNull',
      'isNotNull',
    ];
  }
  if (type === 'boolean') {
    return ['equals', 'notEquals', 'isNull', 'isNotNull'];
  }
  return [
    'equals',
    'notEquals',
    'contains',
    'doesNotContain',
    'startsWith',
    'endsWith',
    'inList',
    'isNull',
    'isNotNull',
  ];
}

function propertyValue(feature: GeoJSON.Feature, field: string): unknown {
  const props = feature.properties as Record<string, unknown> | null | undefined;
  return props ? props[field] : undefined;
}

function inferValueType(value: unknown): FieldType {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'string';
  return 'unknown';
}

/**
 * Field type from the first non-null value in the dataset. Numbers stored as
 * numeric strings stay 'string' — the attribute table shows what the source
 * actually contains.
 */
export function inferFieldType(features: GeoJSON.Feature[], field: string): FieldType {
  for (const feature of features) {
    const value = propertyValue(feature, field);
    if (value === null || value === undefined) continue;
    const inferred = inferValueType(value);
    if (inferred !== 'unknown') return inferred;
  }
  return 'unknown';
}

interface FieldAccumulator {
  type: FieldType;
  nonNullCount: number;
  distinct: Set<string>;
}

export function describeFields(features: GeoJSON.Feature[]): FieldDescriptor[] {
  const accumulators: Record<string, FieldAccumulator> = Object.create(null);

  for (let i = 0; i < features.length; i += 1) {
    const props = features[i].properties as Record<string, unknown> | null | undefined;
    if (!props) continue;

    const keys = Object.keys(props);
    for (let j = 0; j < keys.length; j += 1) {
      const key = keys[j];
      let acc = accumulators[key];
      if (acc === undefined) {
        acc = { type: 'unknown', nonNullCount: 0, distinct: new Set<string>() };
        accumulators[key] = acc;
      }
      const value = props[key];
      if (value === null || value === undefined) continue;
      acc.nonNullCount += 1;
      if (acc.type === 'unknown') {
        acc.type = inferValueType(value);
      }
      if (acc.distinct.size < 25) {
        acc.distinct.add(typeof value === 'string' ? value : String(value));
      }
    }
  }

  return Object.keys(accumulators)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const acc = accumulators[name];
      return {
        name,
        type: acc.type,
        nonNullCount: acc.nonNullCount,
        distinctSampledCount: acc.distinct.size,
        sampleValues: Array.from(acc.distinct),
      };
    });
}

/** Number coercion for comparisons; non-numeric strings fall back to 0 so filters stay total. */
function asNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return (typeof value === 'string' ? value : String(value)).toLowerCase();
}

function toBool(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

export function validateFilter(filter: AttributeFilter): ValidationResult {
  try {
    validateNode(filter);
    return { valid: true };
  } catch (error) {
    return { valid: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function validateNode(node: AttributeFilter): void {
  switch (node.type) {
    case 'constant':
      return;
    case 'predicate':
      validatePredicate(node);
      return;
    case 'and':
    case 'or':
      validateNode(node.left);
      validateNode(node.right);
      return;
    case 'not':
      validateNode(node.operand);
      return;
    default:
      throw new Error('Unknown filter node');
  }
}

function validatePredicate(node: AttributePredicate): void {
  if (typeof node.field !== 'string' || node.field.length === 0) {
    throw new Error('A filter condition is missing a field');
  }
  if (!ATTRIBUTE_OPERATORS.includes(node.operator)) {
    throw new Error(`Unsupported operator for field "${node.field}"`);
  }
  if (node.operator === 'isNull' || node.operator === 'isNotNull') return;

  if (node.operator === 'between') {
    if (node.low === undefined || node.low === null) {
      throw new Error(`"between" on "${node.field}" needs a lower bound`);
    }
    if (node.high === undefined || node.high === null) {
      throw new Error(`"between" on "${node.field}" needs an upper bound`);
    }
    return;
  }
  if (node.operator === 'inList') {
    if (!Array.isArray(node.list) || node.list.length === 0) {
      throw new Error(`"in list" on "${node.field}" needs at least one value`);
    }
    return;
  }
  if (node.value === undefined || node.value === null) {
    throw new Error(`"${node.operator}" on "${node.field}" needs a value`);
  }
}

type CompiledFilter = (feature: GeoJSON.Feature) => boolean;

function compilePredicate(
  predicate: AttributePredicate,
  fieldTypes: Map<string, FieldType>
): CompiledFilter {
  const field = predicate.field;

  if (predicate.operator === 'isNull') {
    return (feature) => {
      const value = propertyValue(feature, field);
      return value === null || value === undefined;
    };
  }
  if (predicate.operator === 'isNotNull') {
    return (feature) => {
      const value = propertyValue(feature, field);
      return value !== null && value !== undefined;
    };
  }

  const type = fieldTypes.get(field) ?? 'unknown';

  switch (predicate.operator) {
    case 'equals':
    case 'notEquals': {
      const negate = predicate.operator === 'notEquals';
      if (type === 'number') {
        const expected = asNumber(predicate.value);
        return (feature) => {
          const value = propertyValue(feature, field);
          if (value === null || value === undefined) return false;
          const matched = asNumber(value) === expected;
          return negate ? !matched : matched;
        };
      }
      if (type === 'boolean') {
        const expected = toBool(predicate.value);
        return (feature) => {
          const value = propertyValue(feature, field);
          if (value === null || value === undefined) return false;
          const matched = toBool(value) === expected;
          return negate ? !matched : matched;
        };
      }
      const expected = asText(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        if (value === null || value === undefined) return false;
        const matched = asText(value) === expected;
        return negate ? !matched : matched;
      };
    }
    case 'greaterThan': {
      const threshold = asNumber(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && asNumber(value) > threshold;
      };
    }
    case 'lessThan': {
      const threshold = asNumber(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && asNumber(value) < threshold;
      };
    }
    case 'greaterThanOrEqual': {
      const threshold = asNumber(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && asNumber(value) >= threshold;
      };
    }
    case 'lessThanOrEqual': {
      const threshold = asNumber(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && asNumber(value) <= threshold;
      };
    }
    case 'contains': {
      const needle = asText(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && asText(value).includes(needle);
      };
    }
    case 'doesNotContain': {
      const needle = asText(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && !asText(value).includes(needle);
      };
    }
    case 'startsWith': {
      const prefix = asText(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && asText(value).startsWith(prefix);
      };
    }
    case 'endsWith': {
      const suffix = asText(predicate.value);
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && asText(value).endsWith(suffix);
      };
    }
    case 'between': {
      const low = asNumber(predicate.low);
      const high = asNumber(predicate.high);
      return (feature) => {
        const value = propertyValue(feature, field);
        if (value === null || value === undefined) return false;
        const numeric = asNumber(value);
        return numeric >= low && numeric <= high;
      };
    }
    case 'inList': {
      const list = predicate.list ?? [];
      if (list.length === 0) return () => false;
      if (type === 'number') {
        const allowed = new Set<number>(list.map(asNumber));
        return (feature) => {
          const value = propertyValue(feature, field);
          return value !== null && value !== undefined && allowed.has(asNumber(value));
        };
      }
      if (type === 'boolean') {
        const allowed = new Set<boolean>(list.map(toBool));
        return (feature) => {
          const value = propertyValue(feature, field);
          return value !== null && value !== undefined && allowed.has(toBool(value));
        };
      }
      const allowed = new Set<string>(list.map(asText));
      return (feature) => {
        const value = propertyValue(feature, field);
        return value !== null && value !== undefined && allowed.has(asText(value));
      };
    }
    default:
      return () => false;
  }
}

function compileFilter(
  filter: AttributeFilter,
  fieldTypes: Map<string, FieldType>
): CompiledFilter {
  switch (filter.type) {
    case 'constant': {
      const constantValue = filter.value;
      return () => constantValue;
    }
    case 'predicate':
      return compilePredicate(filter, fieldTypes);
    case 'and': {
      const left = compileFilter(filter.left, fieldTypes);
      const right = compileFilter(filter.right, fieldTypes);
      return (feature) => left(feature) && right(feature);
    }
    case 'or': {
      const left = compileFilter(filter.left, fieldTypes);
      const right = compileFilter(filter.right, fieldTypes);
      return (feature) => left(feature) || right(feature);
    }
    case 'not': {
      const operand = compileFilter(filter.operand, fieldTypes);
      return (feature) => !operand(feature);
    }
    default:
      return () => false;
  }
}

/**
 * Resolve every field type touched by the filter once, before evaluation,
 * in a single pass over features with early exit once all fields resolve.
 */
function collectFieldTypes(filter: AttributeFilter, features: GeoJSON.Feature[]): Map<string, FieldType> {
  const unresolved = new Set<string>();
  const walk = (node: AttributeFilter): void => {
    if (node.type === 'predicate') unresolved.add(node.field);
    else if (node.type === 'and' || node.type === 'or') {
      walk(node.left);
      walk(node.right);
    } else if (node.type === 'not') walk(node.operand);
  };
  walk(filter);

  const types = new Map<string, FieldType>();
  for (const name of unresolved) {
    types.set(name, 'unknown');
  }
  if (unresolved.size === 0) return types;

  for (const feature of features) {
    const props = feature.properties as Record<string, unknown> | null | undefined;
    if (!props) continue;
    for (const name of unresolved) {
      const inferred = inferValueType(props[name]);
      if (inferred !== 'unknown') {
        types.set(name, inferred);
        unresolved.delete(name);
      }
    }
    if (unresolved.size === 0) break;
  }
  return types;
}

export function evaluateFilterAgainstFeatures(
  filter: AttributeFilter,
  features: GeoJSON.Feature[]
): AttributeQueryResult {
  const fieldTypes = collectFieldTypes(filter, features);
  const compiled = compileFilter(filter, fieldTypes);
  const matched = features.filter(compiled);
  return { features: matched, count: matched.length, totalCount: features.length };
}

/** Evaluate against one feature (convenience; prefers the array form). */
export function evaluateFilter(filter: AttributeFilter, feature: GeoJSON.Feature): boolean {
  const fieldTypes = collectFieldTypes(filter, [feature]);
  return compileFilter(filter, fieldTypes)(feature);
}

export function predicate(
  field: string,
  operator: AttributeOperator,
  value?: unknown,
  options?: { low?: unknown; high?: unknown; list?: unknown[] }
): AttributePredicate {
  return {
    type: 'predicate',
    field,
    operator,
    ...(value !== undefined ? { value } : {}),
    ...(options?.low !== undefined ? { low: options.low } : {}),
    ...(options?.high !== undefined ? { high: options.high } : {}),
    ...(options?.list !== undefined ? { list: options.list } : {}),
  };
}

export const and = (left: AttributeFilter, right: AttributeFilter): AttributeAnd => ({
  type: 'and',
  left,
  right,
});

export const or = (left: AttributeFilter, right: AttributeFilter): AttributeOr => ({
  type: 'or',
  left,
  right,
});

export const not = (operand: AttributeFilter): AttributeNot => ({ type: 'not', operand });

/** Empty list => constant true (matches everything). */
export function andAll(filters: AttributeFilter[]): AttributeFilter {
  if (filters.length === 0) return { type: 'constant', value: true };
  return filters.reduce((acc, next) => and(acc, next));
}

/** Empty list => constant false (matches nothing). */
export function orAll(filters: AttributeFilter[]): AttributeFilter {
  if (filters.length === 0) return { type: 'constant', value: false };
  return filters.reduce((acc, next) => or(acc, next));
}
