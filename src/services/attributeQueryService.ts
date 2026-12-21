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
  AttributePredicate | AttributeAnd | AttributeOr | AttributeNot | AttributeConstant;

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
  return ((feature.properties ?? {}) as Record<string, unknown>)[field];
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
    if (typeof value === 'number') return 'number';
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'string') return 'string';
  }
  return 'unknown';
}

export function describeFields(features: GeoJSON.Feature[]): FieldDescriptor[] {
  const names = new Set<string>();
  for (const feature of features) {
    for (const key of Object.keys((feature.properties ?? {}) as Record<string, unknown>)) {
      names.add(key);
    }
  }

  return Array.from(names)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      let nonNullCount = 0;
      const distinct = new Set<string>();
      for (const feature of features) {
        const value = propertyValue(feature, name);
        if (value === null || value === undefined) continue;
        nonNullCount += 1;
        if (distinct.size < 25) distinct.add(String(value));
      }
      return {
        name,
        type: inferFieldType(features, name),
        nonNullCount,
        distinctSampledCount: distinct.size,
        sampleValues: Array.from(distinct),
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
  return String(value).toLowerCase();
}

function equalsValue(actual: unknown, expected: unknown, type: FieldType): boolean {
  if (type === 'number') return asNumber(actual) === asNumber(expected);
  if (type === 'boolean') {
    const toBool = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1';
    return toBool(actual) === toBool(expected);
  }
  return asText(actual) === asText(expected);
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

function matchesPredicate(
  feature: GeoJSON.Feature,
  predicate: AttributePredicate,
  fieldTypes: Map<string, FieldType>
): boolean {
  const value = propertyValue(feature, predicate.field);
  const isNull = value === null || value === undefined;

  if (predicate.operator === 'isNull') return isNull;
  if (predicate.operator === 'isNotNull') return !isNull;
  if (isNull) return false;

  const type = fieldTypes.get(predicate.field) ?? 'unknown';

  switch (predicate.operator) {
    case 'equals':
      return equalsValue(value, predicate.value, type);
    case 'notEquals':
      return !equalsValue(value, predicate.value, type);
    case 'greaterThan':
      return asNumber(value) > asNumber(predicate.value);
    case 'lessThan':
      return asNumber(value) < asNumber(predicate.value);
    case 'greaterThanOrEqual':
      return asNumber(value) >= asNumber(predicate.value);
    case 'lessThanOrEqual':
      return asNumber(value) <= asNumber(predicate.value);
    case 'contains':
      return asText(value).includes(asText(predicate.value));
    case 'doesNotContain':
      return !asText(value).includes(asText(predicate.value));
    case 'startsWith':
      return asText(value).startsWith(asText(predicate.value));
    case 'endsWith':
      return asText(value).endsWith(asText(predicate.value));
    case 'between':
      return (
        asNumber(value) >= asNumber(predicate.low) && asNumber(value) <= asNumber(predicate.high)
      );
    case 'inList':
      return (predicate.list ?? []).some((candidate) => equalsValue(value, candidate, type));
    default:
      return false;
  }
}

function matchesFilter(
  feature: GeoJSON.Feature,
  filter: AttributeFilter,
  fieldTypes: Map<string, FieldType>
): boolean {
  switch (filter.type) {
    case 'constant':
      return filter.value;
    case 'predicate':
      return matchesPredicate(feature, filter, fieldTypes);
    case 'and':
      return (
        matchesFilter(feature, filter.left, fieldTypes) &&
        matchesFilter(feature, filter.right, fieldTypes)
      );
    case 'or':
      return (
        matchesFilter(feature, filter.left, fieldTypes) ||
        matchesFilter(feature, filter.right, fieldTypes)
      );
    case 'not':
      return !matchesFilter(feature, filter.operand, fieldTypes);
    default:
      return false;
  }
}

/**
 * Resolve every field type touched by the filter once, before evaluation.
 */
function collectFieldTypes(
  filter: AttributeFilter,
  features: GeoJSON.Feature[]
): Map<string, FieldType> {
  const names = new Set<string>();
  const walk = (node: AttributeFilter): void => {
    if (node.type === 'predicate') names.add(node.field);
    else if (node.type === 'and' || node.type === 'or') {
      walk(node.left);
      walk(node.right);
    } else if (node.type === 'not') walk(node.operand);
  };
  walk(filter);
  const types = new Map<string, FieldType>();
  names.forEach((name) => types.set(name, inferFieldType(features, name)));
  return types;
}

export function evaluateFilterAgainstFeatures(
  filter: AttributeFilter,
  features: GeoJSON.Feature[]
): AttributeQueryResult {
  const fieldTypes = collectFieldTypes(filter, features);
  const matched = features.filter((feature) => matchesFilter(feature, filter, fieldTypes));
  return { features: matched, count: matched.length, totalCount: features.length };
}

/** Evaluate against one feature (convenience; prefers the array form). */
export function evaluateFilter(filter: AttributeFilter, feature: GeoJSON.Feature): boolean {
  return matchesFilter(feature, filter, collectFieldTypes(filter, [feature]));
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
