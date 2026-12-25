/**
 * ============================================================
 * FILE: src/backend/algolia.ts
 * PURPOSE:
 *   Server-side Algolia integration: client factory, index
 *   configuration (properties + autocomplete), and search-prefix
 *   generation for the property index.
 *
 * RESPONSIBILITIES:
 *   - Create the Algolia client from env credentials (getAlgoliaClient)
 *   - Initialize property indices with settings (initializeAlgoliaIndices)
 *   - Generate prefix variants for autocomplete matching (generateSearchPrefixes)
 *   - Validate, escape, and compose tenant-scoped Algolia search and autocomplete
 *     filters (escapeAlgoliaFilterValue, validateAlgoliaTenantId,
 *     buildAlgoliaSearchFilters, buildAlgoliaAutocompleteFilter)
 *
 * ARCHITECTURE ROLE:
 *   Backend service layer used by search handlers and the indexing
 *   Firestore trigger.
 *
 * KEY ELEMENTS:
 *   - getAlgoliaClient
 *   - initializeAlgoliaIndices
 *   - PROPERTIES_INDEX, PROPERTIES_AUTOCOMPLETE
 *   - generateSearchPrefixes
 *   - escapeAlgoliaFilterValue, validateAlgoliaTenantId
 *   - buildAlgoliaSearchFilters, buildAlgoliaAutocompleteFilter
 *
 * DEPENDENCIES:
 *   - algoliasearch
 *   - env: ALGOLIA_APP_ID, ALGOLIA_ADMIN_KEY
 *
 * DATA FLOW:
 *   Input:
 *     Env credentials, property records to index
 *   Output:
 *     Configured indices, search prefixes for autocomplete
 *
 * CHANGE NOTES:
 *   - Requires valid Algolia app credentials at runtime
 *
 * AI AGENT NOTES:
 *   - Keep index names env-driven; callers should not hardcode them
 * ============================================================
 */
import { algoliasearch } from 'algoliasearch';

let algoliaClient: ReturnType<typeof algoliasearch> | null = null;

export function getAlgoliaClient() {
  if (!algoliaClient) {
    const appId = process.env.ALGOLIA_APP_ID || process.env.VITE_ALGOLIA_APP_ID;
    const apiKey = process.env.ALGOLIA_ADMIN_KEY || process.env.ALGOLIA_API_KEY;
    
    if (!appId || !apiKey) {
      console.warn('Algolia credentials not found in environment variables. Indexing functions will be skipped or mocked.');
      return null;
    }
    
    // Pass appId and apiKey directly
    algoliaClient = algoliasearch(appId, apiKey);
  }
  return algoliaClient;
}

let isInitialized = false;

export async function initializeAlgoliaIndices() {
  const client = getAlgoliaClient();
  if (!client || isInitialized) return;
  
  try {
     // If the client supports setSettings, configure attributesForFaceting
     if (typeof client.setSettings === 'function') {
         await client.setSettings({
            indexName: PROPERTIES_INDEX,
            indexSettings: {
               attributesForFaceting: [
                  'filterOnly(tenantId)',
                  'propertyType',
                  'status',
                  'bedrooms',
                  'bathrooms'
               ]
            }
         });
         
         await client.setSettings({
            indexName: PROPERTIES_AUTOCOMPLETE,
            indexSettings: {
               attributesForFaceting: [
                  'filterOnly(tenantId)',
                  'filterOnly(searchPrefix)'
               ]
            }
         });
     }
     isInitialized = true;
  } catch (err) {
     console.error('Failed to configure Algolia settings:', err);
  }
}

export const PROPERTIES_INDEX = process.env.ALGOLIA_INDEX_NAME || 'properties_index';
export const PROPERTIES_AUTOCOMPLETE = (process.env.ALGOLIA_INDEX_NAME || 'properties_index') + '_autocomplete';

export const SEARCH_PREFIX_LIMIT = 20;

export function generateSearchPrefixes(text: string): string[] {
  const normalized = text.toLowerCase().trim().replace(/[^a-z0-9 ]/g, '');
  const tokens = normalized.split(/\s+/).filter(t => t.length >= 2);
  const prefixes: string[] = [];
  
  for (const token of tokens) {
    for (let i = 2; i <= token.length && i <= SEARCH_PREFIX_LIMIT; i++) {
        prefixes.push(token.substring(0, i));
    }
  }
  return Array.from(new Set(prefixes));
}

const TENANT_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;
const NUMERIC_FILTER_PATTERN = /^\d+(\.\d+)?$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const MAX_FACET_VALUE_LENGTH = 256;

export interface AlgoliaSearchFilterInput {
  tenantId?: unknown;
  priceMin?: unknown;
  priceMax?: unknown;
  bedrooms?: unknown;
  propertyType?: unknown;
  status?: unknown;
}

export interface BuiltAlgoliaFilters {
  ok: boolean;
  tenantId?: string;
  filters?: string;
  numericFilters?: string[];
  error?: string;
}

/**
 * Quote and escape a string facet value using Algolia's double-quoted string
 * syntax (`\` -> `\\`, `"` -> `\"`) so embedded operators (`OR`, `AND`, `:`,
 * parentheses, spaces) are treated as literal facet values.
 */
export function escapeAlgoliaFilterValue(value: string): string {
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

export function validateAlgoliaTenantId(raw: unknown): { ok: boolean; value?: string; error?: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'tenantId must be a valid string identifier' };
  }
  const trimmed = raw.trim();
  if (!trimmed || !TENANT_ID_PATTERN.test(trimmed)) {
    return { ok: false, error: 'Invalid tenantId filter format' };
  }
  return { ok: true, value: trimmed };
}

export function validateAlgoliaFacetValue(
  raw: unknown,
  fieldName: string,
): { ok: boolean; value?: string; error?: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: `Invalid ${fieldName} filter value` };
  }
  if (CONTROL_CHAR_PATTERN.test(raw)) {
    return { ok: false, error: `Invalid control characters in ${fieldName} filter` };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true };
  }
  if (trimmed.length > MAX_FACET_VALUE_LENGTH) {
    return { ok: false, error: `${fieldName} filter exceeds maximum length` };
  }
  return { ok: true, value: trimmed };
}

export function validateAlgoliaNumericValue(
  raw: unknown,
  fieldName: string,
): { ok: boolean; value?: number; error?: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      return { ok: false, error: `Invalid numeric value for ${fieldName}` };
    }
    return { ok: true, value: raw };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: `Invalid numeric value for ${fieldName}` };
  }
  const trimmed = raw.trim();
  if (!trimmed || !NUMERIC_FILTER_PATTERN.test(trimmed)) {
    return { ok: false, error: `Invalid numeric value for ${fieldName}` };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { ok: false, error: `Invalid numeric value for ${fieldName}` };
  }
  return { ok: true, value: parsed };
}

/**
 * Validate and compose Algolia search `filters` (with double-quoted facet
 * values) and structured `numericFilters` arrays.
 */
export function buildAlgoliaSearchFilters(input: AlgoliaSearchFilterInput): BuiltAlgoliaFilters {
  const filterClauses: string[] = [];
  const numericFilters: string[] = [];
  let validatedTenantId: string | undefined;

  if (input.tenantId !== undefined && input.tenantId !== null && input.tenantId !== '') {
    const tenantResult = validateAlgoliaTenantId(input.tenantId);
    if (!tenantResult.ok || !tenantResult.value) {
      return { ok: false, error: tenantResult.error || 'Invalid tenantId filter format' };
    }
    validatedTenantId = tenantResult.value;
    filterClauses.push(`tenantId:${escapeAlgoliaFilterValue(validatedTenantId)}`);
  }

  const propertyTypeResult = validateAlgoliaFacetValue(input.propertyType, 'propertyType');
  if (!propertyTypeResult.ok) {
    return { ok: false, error: propertyTypeResult.error };
  }
  if (propertyTypeResult.value) {
    filterClauses.push(`propertyType:${escapeAlgoliaFilterValue(propertyTypeResult.value)}`);
  }

  const statusResult = validateAlgoliaFacetValue(input.status, 'status');
  if (!statusResult.ok) {
    return { ok: false, error: statusResult.error };
  }
  if (statusResult.value) {
    filterClauses.push(`status:${escapeAlgoliaFilterValue(statusResult.value)}`);
  }

  const priceMinResult = validateAlgoliaNumericValue(input.priceMin, 'priceMin');
  if (!priceMinResult.ok) {
    return { ok: false, error: priceMinResult.error };
  }
  if (priceMinResult.value !== undefined) {
    numericFilters.push(`price>=${priceMinResult.value}`);
  }

  const priceMaxResult = validateAlgoliaNumericValue(input.priceMax, 'priceMax');
  if (!priceMaxResult.ok) {
    return { ok: false, error: priceMaxResult.error };
  }
  if (priceMaxResult.value !== undefined) {
    numericFilters.push(`price<=${priceMaxResult.value}`);
  }

  const bedroomsResult = validateAlgoliaNumericValue(input.bedrooms, 'bedrooms');
  if (!bedroomsResult.ok) {
    return { ok: false, error: bedroomsResult.error };
  }
  if (bedroomsResult.value !== undefined) {
    numericFilters.push(`bedrooms>=${bedroomsResult.value}`);
  }

  return {
    ok: true,
    tenantId: validatedTenantId,
    filters: filterClauses.length > 0 ? filterClauses.join(' AND ') : undefined,
    numericFilters: numericFilters.length > 0 ? numericFilters : undefined,
  };
}

export function buildAlgoliaAutocompleteFilter(
  tenantId: unknown,
  prefix: unknown,
): { ok: boolean; tenantId?: string; filters?: string; error?: string } {
  const tenantResult = validateAlgoliaTenantId(tenantId);
  if (!tenantResult.ok || !tenantResult.value) {
    return { ok: false, error: tenantResult.error || 'Invalid tenantId filter format' };
  }

  const prefixResult = validateAlgoliaFacetValue(prefix, 'searchPrefix');
  if (!prefixResult.ok || !prefixResult.value) {
    return { ok: false, error: prefixResult.error || 'Invalid searchPrefix filter value' };
  }

  return {
    ok: true,
    tenantId: tenantResult.value,
    filters: `tenantId:${escapeAlgoliaFilterValue(tenantResult.value)} AND searchPrefix:${escapeAlgoliaFilterValue(prefixResult.value)}`,
  };
}
